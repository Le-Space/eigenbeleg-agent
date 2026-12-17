// SPDX-License-Identifier: AGPL-3.0-or-later
// The agent's wallet for x402: a NEAR account that signs one NEP-366
// delegate action per payment (one USDC ft_transfer); the API's relayer
// submits it, so the agent needs USDC but no NEAR. And, when it has one, an
// EVM key that signs one EIP-3009 transferWithAuthorization of USDC on Base
// or Ethereum, likewise gasless. And, when it has one, a Hedera account that
// signs one TransferTransaction per payment (USDC, or HBAR when told so) whose
// fee the API's facilitator pays. Of the networks a 402 offers, it takes the
// first it can pay on; PAY_PREFER puts one first.
//
// What it can't do without the person who runs it: spend above the budget
// per payment (spend controls of the x402 client), pay anything but the
// assets and networks it was set up for, or move funds otherwise – it only
// signs the exact transfer a challenge asks for.

import { x402Client, wrapFetchWithPayment } from '@x402/fetch';
import { createClientNearSigner } from '@x402/near';
import { ExactNearScheme } from '@x402/near/exact/client';
import { toClientEvmSigner } from '@x402/evm';
import { ExactEvmScheme } from '@x402/evm/exact/client';

import { nearSecretKey } from './keys.js';

/** HBAR in an x402 offer on Hedera: asset 0.0.0, the amount in tinybars (1 HBAR = 10^8). */
export const HBAR = '0.0.0';
const HEDERA = /^hedera:(testnet|mainnet)$/;

/**
 * A Hedera private key from its text: DER (as the Hedera portal shows it), or 64 hex digits
 * (with or without 0x), read as ECDSA unless `type` says ed25519. The key goes to the signer
 * and is never printed; no error quotes it.
 *
 * @param {any} PrivateKey the SDK's class (from @x402/hedera, so there is one SDK instance)
 * @param {string} text
 * @param {string} [type] 'ecdsa' (default) or 'ed25519', for a raw hex key
 */
export function hederaKey(PrivateKey, text, type = 'ecdsa') {
	const t = text.trim();
	try {
		if (/^(0x)?[0-9a-fA-F]{64}$/.test(t)) return type === 'ed25519' ? PrivateKey.fromStringED25519(t.replace(/^0x/, '')) : PrivateKey.fromStringECDSA(t);
		return PrivateKey.fromStringDer(t.replace(/^0x/, ''));
	} catch {
		throw new Error('AGENT_HEDERA_KEY: not a Hedera private key (DER, or 64 hex digits)');
	}
}

/**
 * An amount of HBAR in tinybars: "5" → "500000000".
 * @param {string} hbar a decimal with at most eight places
 */
export function tinybars(hbar) {
	const m = /^(\d{1,10})(?:\.(\d{1,8}))?$/.exec(hbar);
	if (!m) throw new Error(`AGENT_BUDGET_HBAR ${hbar}: a decimal of HBAR, e.g. 5`);
	return BigInt(m[1] + (m[2] ?? '').padEnd(8, '0')).toString();
}

/** The EVM networks the agent can pay on with one key. */
export const EVM_NETWORKS = ['eip155:8453', 'eip155:1', 'eip155:314'];

/**
 * @param {object} o
 * @param {string} [o.accountId] the NEAR account; none: no NEAR payments
 * @param {string} [o.secretKey] else from the near-cli keychain
 * @param {'near:testnet' | 'near:mainnet'} [o.network]
 * @param {string} [o.evmKey] 0x private key for USDC on Base and Ethereum; none: no EVM payments
 * @param {object} [o.hedera] a Hedera account; none: no Hedera payments
 * @param {string} o.hedera.accountId 0.0.x
 * @param {string} o.hedera.key its private key (hederaKey)
 * @param {string} [o.hedera.keyType] 'ecdsa' or 'ed25519', for a raw hex key
 * @param {'hedera:testnet' | 'hedera:mainnet'} [o.hedera.network]
 * @param {'usdc' | 'hbar'} [o.hedera.asset] what to pay in where a 402 offers both; USDC when not said
 * @param {string} [o.hedera.budgetHbar] max HBAR per payment, e.g. "5"; needed to pay in HBAR
 * @param {string} [o.prefer] the network to pay on when the 402 offers several, e.g. "eip155:8453"
 * @param {string} o.budget max per payment, e.g. "$0.25"
 * @param {Record<string, string>} [o.payOnly] per network, the one account that may be paid (the seller's
 *   ENS name states it): an offer to another account, or on a network the name does not state, is never paid
 * @param {(line: string) => void} [o.say]
 */
export async function createPayer({ accountId, secretKey, network = 'near:testnet', evmKey, hedera, prefer, budget, payOnly, say = console.log }) {
	/** @type {{ payment?: any, settlement?: any }} */
	const last = {};
	// Of the accepts the agent has a scheme for, the preferred network first, else the API's order.
	const client = new x402Client((/** @type {number} */ version, /** @type {any[]} */ accepts) => {
		// On Hedera a 402 may offer USDC and HBAR: only the one this agent was told to pay in.
		const mine = accepts.filter((a) => a.scheme === 'exact' && networks.includes(a.network) && (!HEDERA.test(a.network) || (a.asset === HBAR) === payHbar));
		// The seller's name says where it is paid: a 402 that asks for another account is not this seller's.
		const payable = payOnly ? mine.filter((a) => payOnly[a.network] !== undefined && payOnly[a.network] === a.payTo) : mine;
		if (payOnly && mine.length && !payable.length) throw new Error(`not paying: the 402 asks for ${mine.map((a) => `${a.payTo} on ${a.network}`).join(', ')}; the seller's name states ${Object.entries(payOnly).map(([n, to]) => `${to} on ${n}`).join(', ') || 'no account'}`);
		const pick = payable.find((a) => a.network === prefer) ?? payable[0];
		if (!pick) throw new Error(`the API takes ${accepts.map((a) => a.network).join(', ')}; this agent pays on ${networks.join(', ')} (x402 v${version})`);
		return pick;
	});
	/** @type {string[]} */
	const networks = [];
	const payHbar = hedera?.asset === 'hbar';
	/** @type {{ network: any, asset: string, maxAmountPerPayment: string }[]} */
	const allowed = [];
	if (accountId) {
		const key = await nearSecretKey(accountId, /** @type {any} */ (network.split(':')[1]), secretKey);
		client.register(network, new ExactNearScheme(createClientNearSigner({ accountId, secretKey: key })));
		networks.push(network);
	}
	if (evmKey) {
		const [{ privateKeyToAccount }, { createPublicClient, http }, chains] = await Promise.all([import('viem/accounts'), import('viem'), import('viem/chains')]);
		const account = privateKeyToAccount(/** @type {`0x${string}`} */ (evmKey));
		for (const [n, chain] of [['eip155:8453', chains.base], ['eip155:1', chains.mainnet], ['eip155:314', chains.filecoin]]) {
			// The signer is the account (it signs the EIP-3009 authorization); a wallet client has no
			// `address` of its own, so x402 would sign for "undefined". The public client reads the token.
			const reader = createPublicClient({ chain: /** @type {any} */ (chain), transport: http() });
			client.register(/** @type {any} */ (n), new ExactEvmScheme(toClientEvmSigner(/** @type {any} */ (account), /** @type {any} */ (reader))));
			networks.push(/** @type {string} */ (n));
		}
	}
	if (hedera) {
		const hederaNetwork = hedera.network ?? 'hedera:testnet';
		if (!HEDERA.test(hederaNetwork)) throw new Error(`AGENT_HEDERA_NETWORK ${hederaNetwork}: hedera:testnet or hedera:mainnet`);
		if (!/^0\.0\.[1-9]\d*$/.test(hedera.accountId)) throw new Error('AGENT_HEDERA_ACCOUNT_ID: a Hedera account id (0.0.x)');
		if (payHbar && !hedera.budgetHbar) throw new Error('paying in HBAR needs AGENT_BUDGET_HBAR (max HBAR per payment)');
		// The SDK's classes come from @x402/hedera, so there is one SDK instance (its README says why).
		const [{ createClientHederaSigner, PrivateKey }, { ExactHederaScheme }] = await Promise.all([import('@x402/hedera'), import('@x402/hedera/exact/client')]);
		const signer = createClientHederaSigner(hedera.accountId, hederaKey(PrivateKey, hedera.key, hedera.keyType), { network: hederaNetwork });
		client.register(hederaNetwork, new ExactHederaScheme(signer));
		networks.push(hederaNetwork);
		// HBAR is no USD asset, so the client's spend controls refuse it unless it is allowed, with its own cap.
		if (payHbar) allowed.push({ network: hederaNetwork, asset: HBAR, maxAmountPerPayment: tinybars(/** @type {string} */ (hedera.budgetHbar)) });
	}
	if (!networks.length) throw new Error('the agent needs AGENT_ACCOUNT_ID (NEAR), AGENT_EVM_KEY (Base, Ethereum) or AGENT_HEDERA_ACCOUNT_ID (Hedera) to pay');
	client
		.setSpendControls({ maxAmountPerPayment: budget, ...(allowed.length ? { allowedAssets: allowed } : {}) })
		.onBeforePaymentCreation(async (ctx) => {
			const r = /** @type {any} */ (ctx).selectedRequirements ?? /** @type {any} */ (ctx).requirements;
			if (r) {
				last.payment = { amount: r.amount, asset: r.asset, network: r.network, payTo: r.payTo };
				const hbar = HEDERA.test(r.network) && r.asset === HBAR;
				say(`402: the API asks ${hbar ? `${Number(r.amount) / 1e8} HBAR` : `${Number(r.amount) / 1e6} USDC`} to ${r.payTo} on ${r.network}; budget per payment ${hbar ? `${hedera?.budgetHbar} HBAR` : budget}. Signing the transfer (gasless) …`);
			}
		});
	return { paidFetch: wrapFetchWithPayment(fetch, client), last: () => last };
}
