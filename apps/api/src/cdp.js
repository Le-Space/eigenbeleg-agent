// SPDX-License-Identifier: AGPL-3.0-or-later
// Coinbase's hosted x402 facilitator (CDP) for the payments on Base, and with it the x402 Bazaar.
//
// Shipped, and off until configured: only with CDP_API_KEY_ID and CDP_API_KEY_SECRET (paywall.js). Then a
// payment on Base (eip155:8453) is verified and settled by Coinbase instead of this server's own relayer,
// and nothing else changes: every other network keeps its facilitator.
//
// Why: Coinbase's catalogue (the x402 Bazaar, shown at agentic.market) lists a route after the first payment
// its facilitator settles for it, when the 402 carries discovery metadata (describe.js). There is no form.
// (https://docs.cdp.coinbase.com/x402/seller/get-discovered, read on 28 December 2026.)
//
// What Coinbase gets, per payment on Base: the payer's signed EIP-3009 authorization (paying address,
// recipient, amount, validity), the route's URL and description, and the discovery metadata of the 402. It
// screens payer and recipient (sanctions lists, KYT) and may decline a payment; nothing moves on chain then.
// It never gets the request's body: no addresses the documents are about, no name, no postal address.
//
// The request is authenticated with a short-lived JWT signed with the API key, as @coinbase/cdp-sdk does it
// (auth/utils/jwt.js, 1.65.0): made here with node:crypto, so the server takes on no further dependency.
// The key signs; it is never sent, logged or put into an error (keepSecret in paywall.js, guardFacilitator).

import { createPrivateKey, randomBytes, sign } from 'node:crypto';

import { HTTPFacilitatorClient } from '@x402/core/server';

import { redactError } from './redact.js';

/** Coinbase's facilitator: POST /verify, POST /settle, GET /supported below it. */
export const CDP_FACILITATOR_URL = 'https://api.cdp.coinbase.com/platform/v2/x402';
/** The one network of ours it settles: Base. (It knows no NEAR, Hedera, Filecoin or Ethereum mainnet.) */
export const CDP_NETWORK = 'eip155:8453';
/** How long a request's token holds, in seconds. */
const TOKEN_SECONDS = 120;

const b64url = (/** @type {Buffer | string} */ b) => Buffer.from(b).toString('base64url');

/**
 * The API key's secret as a signer. The portal hands out an Ed25519 key (base64 of 64 bytes: seed, then
 * public key) or an ECDSA key (PEM, P-256); a PEM may stand in .env on one line with \n. An error names
 * the variable, never the value.
 * @param {string} secret CDP_API_KEY_SECRET
 * @returns {{ alg: 'EdDSA' | 'ES256', sign: (data: Buffer) => Buffer }}
 */
export function cdpSigner(secret) {
	const text = String(secret ?? '').trim().replace(/\\n/g, '\n');
	try {
		if (text.includes('-----BEGIN')) {
			const key = createPrivateKey(text);
			if (key.asymmetricKeyType === 'ed25519') return { alg: 'EdDSA', sign: (data) => sign(null, data, key) };
			if (key.asymmetricKeyType === 'ec' && key.asymmetricKeyDetails?.namedCurve === 'prime256v1') return { alg: 'ES256', sign: (data) => sign('sha256', data, { key, dsaEncoding: 'ieee-p1363' }) };
		} else if (/^[A-Za-z0-9+/]+={0,2}$/.test(text)) {
			const raw = Buffer.from(text, 'base64');
			if (raw.length === 64) {
				const key = createPrivateKey({ key: { kty: 'OKP', crv: 'Ed25519', d: b64url(raw.subarray(0, 32)), x: b64url(raw.subarray(32)) }, format: 'jwk' });
				return { alg: 'EdDSA', sign: (data) => sign(null, data, key) };
			}
		}
	} catch {
		// node's error may quote the key's text: say the fixed sentence below instead.
	}
	throw new Error('CDP_API_KEY_SECRET is neither an Ed25519 key (base64, as the CDP portal shows it) nor an ECDSA P-256 key (PEM)');
}

/**
 * The bearer token of one request: bound to its method, host and path, valid for two minutes.
 * @param {object} o
 * @param {string} o.keyId CDP_API_KEY_ID
 * @param {ReturnType<typeof cdpSigner>} o.signer
 * @param {'GET' | 'POST'} o.method
 * @param {string} o.host e.g. api.cdp.coinbase.com
 * @param {string} o.path e.g. /platform/v2/x402/settle
 * @param {number} [o.now] seconds since the epoch
 */
export function cdpJwt({ keyId, signer, method, host, path, now = Math.floor(Date.now() / 1000) }) {
	const header = { alg: signer.alg, kid: keyId, typ: 'JWT', nonce: randomBytes(16).toString('hex') };
	const claims = { sub: keyId, iss: 'cdp', uris: [`${method} ${host}${path}`], iat: now, nbf: now, exp: now + TOKEN_SECONDS };
	const signed = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(claims))}`;
	return `${signed}.${b64url(signer.sign(Buffer.from(signed)))}`;
}

/**
 * The HTTP client of Coinbase's facilitator, authenticated with the API key.
 * @param {object} o
 * @param {string} o.keyId CDP_API_KEY_ID
 * @param {string} o.keySecret CDP_API_KEY_SECRET
 * @param {string} [o.url]
 */
export function createCdpFacilitator({ keyId, keySecret, url = CDP_FACILITATOR_URL }) {
	const signer = cdpSigner(keySecret);
	const { host, pathname } = new URL(url);
	const base = pathname.replace(/\/$/, '');
	const bearer = (/** @type {'GET' | 'POST'} */ method, /** @type {string} */ op) => ({ Authorization: `Bearer ${cdpJwt({ keyId, signer, method, host, path: `${base}/${op}` })}` });
	return new HTTPFacilitatorClient({ url, createAuthHeaders: async () => ({ verify: bearer('POST', 'verify'), settle: bearer('POST', 'settle'), supported: bearer('GET', 'supported') }) });
}

/**
 * Coinbase's facilitator, for Base and nothing else: of all it supports (Polygon, Arbitrum, Solana, …) the
 * resource server learns only x402 v2 `exact` on Base, so no other network can end up there.
 *
 * It is the only facilitator for Base while it is on. When it does not answer at the start, Base still
 * stands in the 402 and a payment there fails, charging nothing, until it answers: who settles a payment
 * does not depend on whether Coinbase was reachable when the server started.
 *
 * A refusal Coinbase gives a reason code for (`kyt_risk_detected`, `insufficient_funds`, …) is handed on as
 * that code, so a payer learns that trying again does not help; its texts stay in the log (guardFacilitator).
 *
 * @param {any} client a facilitator client: verify, settle, getSupported
 * @param {(line: string) => void} log
 */
export function cdpForBase(client, log) {
	const stamp = () => new Date().toISOString();
	return {
		verify: async (/** @type {any} */ payload, /** @type {any} */ req) => {
			try {
				return await client.verify(payload, req);
			} catch (e) {
				const ex = /** @type {any} */ (e);
				if (typeof ex?.invalidReason !== 'string') throw e;
				log(`${stamp()} x402 verify refused by the CDP facilitator on ${req?.network}: ${redactError(e, 300)}`);
				return { isValid: false, invalidReason: ex.invalidReason, ...(typeof ex.payer === 'string' ? { payer: ex.payer } : {}) };
			}
		},
		settle: (/** @type {any} */ payload, /** @type {any} */ req) => client.settle(payload, req),
		getSupported: async () => {
			try {
				const supported = await client.getSupported();
				const kinds = (supported?.kinds ?? []).filter((/** @type {any} */ k) => k.x402Version === 2 && k.scheme === 'exact' && k.network === CDP_NETWORK);
				if (kinds.length) return { ...supported, kinds };
				log(`${stamp()} the CDP facilitator does not list x402 v2 exact on ${CDP_NETWORK}; payments on Base fail until it does`);
			} catch (e) {
				log(`${stamp()} the CDP facilitator did not answer at the start (${redactError(e, 300)}); payments on Base fail until it does`);
			}
			return { kinds: [{ x402Version: 2, scheme: 'exact', network: CDP_NETWORK }], extensions: [], signers: {} };
		}
	};
}
