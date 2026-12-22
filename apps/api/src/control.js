// SPDX-License-Identifier: AGPL-3.0-or-later
// Proof that the requester controls an account (#145), for the Kontoauszug.
// Chain data is public: anyone can order a statement for any account and name
// any holder on it. With a proof, the statement says that control of the
// account was shown, when and how; without one, it says plainly that it was not.
//
//   POST /eigenbeleg/challenge   the body of the request to be paid; per address a challenge
//   POST /eigenbeleg             with "control": { "<address>": { message, signature, publicKey? } }
//
// The challenge names the account, chain, network, period and holder, and holds
// ten minutes. Its nonce carries an HMAC under this instance's secret
// (@le-space/control), so nothing is stored: not the challenge, not the
// signature. The check runs before anything is paid; a proof that fails is a
// 400 and costs nothing. What was shown goes onto the statement, the QR code
// included, and is gone with the response.

import { CHAIN_FAMILIES, ControlError, FAMILIES, challengeHash, checkChallenge, issueChallenge, newSecret, toAscii, verifyControl } from '@le-space/control';
import { bitcoinAddress } from '@le-space/control/bitcoin';
import { RequestError } from '@eigenbeleg/pipeline';

/** What a challenge is for, as the wallet shows it. */
export const CONTROL_PURPOSE = 'Kontoauszug (account statement)';
/** The standards as the statement names them. */
const STANDARDS = Object.freeze({ eip191: 'EIP-191', nep413: 'NEP-413', hedera: 'hedera_signMessage', bip322: 'BIP-322', bip137: 'BIP-137' });
/** How each family's wallet is asked, for the challenge's answer. */
const HOW = Object.freeze({
	evm: 'personal_sign (EIP-191) with the account: send the 0x signature',
	near: 'signMessage (NEP-413) with message, recipient and the nonce as its 32 bytes: send the signature (base64) and the publicKey (ed25519:…) the wallet returns; the key must be a full-access key',
	hedera: 'hedera_signMessage with the account: send the signatureMap the wallet returns (or the 64-byte signature as hex)',
	bitcoin: 'sign the message with the address (BIP-322 simple, or the Bitcoin Core / Electrum "signmessage", BIP-137): send the base64 signature'
});

/** A refused proof: 400, with a code. One the chain's public data could not check: 502. */
export class ControlRefused extends RequestError {
	/** @param {ControlError} e @param {string} address */
	constructor(e, address) {
		super(`control: ${address.slice(0, 70)}: ${e.message}`);
		this.code = `control-${e.code}`;
		this.status = e.code === 'lookup-failed' ? 502 : 400;
	}
}

/**
 * @param {{ secret?: Uint8Array, fetch?: typeof fetch, endpoints?: Record<string, Record<string, string>>, now?: () => Date }} [o]
 *   secret: CONTROL_SECRET, so that several instances (or a restart) accept each other's challenges; a fresh one otherwise;
 *   endpoints: per chain, like generate's (`near.rpc`, `hedera.mirror`)
 */
export function createControl({ secret = newSecret(), fetch: f = globalThis.fetch, endpoints = {}, now = () => new Date() } = {}) {
	/**
	 * What a challenge binds, from a checked request: the same lines for the challenge and for its check.
	 * @param {ReturnType<typeof import('@eigenbeleg/pipeline').parseRequest>} job @param {string} address
	 * @returns {[string, string][]}
	 */
	const fieldsOf = (job, address) => [
		['Account', address],
		['Chain', `${job.chain} (${job.network})`],
		['Period', `${job.period.from} to ${job.period.to}`],
		['Account holder', toAscii(job.payer.name.trim())]
	];
	/** @param {string} chain */
	const familyOf = (chain) => (Object.hasOwn(CHAIN_FAMILIES, chain) ? CHAIN_FAMILIES[/** @type {keyof typeof CHAIN_FAMILIES} */ (chain)] : null);

	return {
		/** The chains a proof is checked for. */
		chains: Object.keys(CHAIN_FAMILIES),

		/**
		 * Per address of a checked request, a challenge to sign.
		 * @param {ReturnType<typeof import('@eigenbeleg/pipeline').parseRequest>} job @param {string} domain this instance's host, as the wallet shows it
		 */
		challenges(job, domain) {
			const family = familyOf(job.chain);
			if (!family) throw new RequestError(`control: no proof of control for ${job.chain} yet; it is offered for ${Object.keys(CHAIN_FAMILIES).join(', ')}`);
			if (job.document === 'eigenbelege') throw new RequestError('control: the proof is printed on the Kontoauszug; ask for "document": "kontoauszug" or "beide"');
			return job.addresses.map((address) => {
				if (family === 'bitcoin')
					try {
						bitcoinAddress(address, job.network);
					} catch (e) {
						throw new RequestError(`control: ${address.slice(0, 70)}: ${/** @type {Error} */ (e).message}`);
					}
				const c = issueChallenge({ secret, domain, purpose: CONTROL_PURPOSE, fields: fieldsOf(job, address), now: now() });
				return {
					account: address,
					standard: FAMILIES[family].standard,
					message: c.text,
					expiresAt: c.expiresAt,
					how: HOW[family],
					...(family === 'near' ? { nep413: { recipient: domain, nonce: c.nonce, nonceBase64: btoa(String.fromCharCode(...c.nonce.match(/../g).map((h) => parseInt(h, 16)))) } } : {})
				};
			});
		},

		/**
		 * Checks a request's proofs: each challenge is one this instance gave out for exactly this
		 * account, chain, period and holder, not expired, and signed by the key that controls the
		 * account. What the statement prints, per address.
		 *
		 * @param {ReturnType<typeof import('@eigenbeleg/pipeline').parseRequest>} job @param {string} domain
		 * @returns {Promise<Record<string, import('@le-space/eigenbeleg').StatementControl>>}
		 * @throws {RequestError | ControlRefused}
		 */
		async verify(job, domain) {
			/** @type {Record<string, import('@le-space/eigenbeleg').StatementControl>} */
			const out = {};
			if (!job.proofs) return out;
			const family = familyOf(job.chain);
			if (!family) throw new RequestError(`control: no proof of control for ${job.chain} yet; it is offered for ${Object.keys(CHAIN_FAMILIES).join(', ')}`);
			for (const [address, proof] of Object.entries(job.proofs)) {
				try {
					const c = checkChallenge({ secret, domain, text: proof.message, now: now() });
					const want = Object.fromEntries(fieldsOf(job, address));
					if (c.purpose !== CONTROL_PURPOSE || JSON.stringify(c.fields) !== JSON.stringify(want))
						throw new ControlError('challenge-invalid', 'the challenge was issued for another account, chain, period or holder; ask for one with this request\'s body');
					const shown = await verifyControl({
						chain: job.chain,
						network: job.network,
						account: address,
						message: proof.message,
						signature: proof.signature,
						publicKey: proof.publicKey,
						nonce: c.nonce,
						recipient: domain,
						fetch: f,
						endpoints: endpoints[job.chain] ?? {}
					});
					const standard = STANDARDS[shown.method];
					out[address] = {
						shown: true,
						standard,
						publicKey: shown.publicKey,
						at: now().toISOString(),
						challengeHash: challengeHash(proof.message),
						verifiedBy: domain,
						// The QR code: everything to check it again, with any tool for the standard.
						proof: [proof.message, '', `Signature (${standard}): ${proof.signature}`, `Public key: ${shown.publicKey}`, ...(family === 'near' ? [`Recipient (NEP-413): ${domain}`] : [])].join('\n')
					};
				} catch (e) {
					if (e instanceof ControlError) throw new ControlRefused(e, address);
					throw e;
				}
			}
			return out;
		}
	};
}

/**
 * The secret from CONTROL_SECRET: 64 or more hex digits. Unset: null (a fresh one per start).
 * @param {string | undefined} value
 */
export function controlSecret(value) {
	if (value === undefined || value === '') return null;
	if (!/^([0-9a-fA-F]{2}){32,}$/.test(value)) throw new Error('CONTROL_SECRET: at least 64 hex digits (32 bytes), e.g. from `openssl rand -hex 32`');
	return Uint8Array.from(value.match(/../g) ?? [], (h) => parseInt(h, 16));
}
