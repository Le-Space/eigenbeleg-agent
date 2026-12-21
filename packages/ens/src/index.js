// SPDX-License-Identifier: AGPL-3.0-or-later
// An agent's ENS name as its business card.
//
// A selling agent publishes, as text records of its name (ENSIP-5):
//   description            what it sells
//   url                    its website
//   agent-context          what another agent should read first (ENSIP-26)
//   agent-endpoint[x402]   the base URL of its x402 API (ENSIP-26, protocol "x402")
//   x402-accepts           what it takes, best first: "<network>/<asset>" separated by spaces,
//                          e.g. "hedera:testnet/HBAR hedera:testnet/USDC"
//   x402-pay-to[<network>] the account it is paid on, per network of x402-accepts
//
// A buying agent starts from the name alone (readAgent): it takes the endpoint from the name and
// pays only the account the name states, so a 402 that asks for another account is refused. The
// name is the root of trust, not the URL.
//
// Resolution goes through viem's Universal Resolver (ENSv2-ready from viem 2.35; CCIP-Read
// included) and always starts on Ethereum: mainnet, or Sepolia for names registered there.
// No resolver address is configured here.

import { createPublicClient, http } from 'viem';
import { mainnet, sepolia } from 'viem/chains';
import { normalize } from 'viem/ens';

/** The text record keys. */
export const KEYS = Object.freeze({
	description: 'description',
	url: 'url',
	context: 'agent-context',
	endpoint: 'agent-endpoint[x402]',
	accepts: 'x402-accepts',
	payTo: (/** @type {string} */ network) => `x402-pay-to[${network}]`
});

const CHAINS = { mainnet, sepolia };
const ACCEPT = /^([a-z0-9-]{3,8}:[A-Za-z0-9_-]{1,32})\/([A-Za-z0-9.]{1,12})$/;

/**
 * A viem client for ENS reads. The RPC URL may carry a key: it is never part of an error here.
 *
 * @param {object} [o]
 * @param {'mainnet' | 'sepolia'} [o.network]
 * @param {string} [o.rpcUrl] else the chain's public default
 */
export function ensClient({ network = 'sepolia', rpcUrl } = {}) {
	const chain = CHAINS[network];
	if (!chain) throw new Error(`ENS network ${network}: mainnet or sepolia`);
	// One retry and a short timeout: a public RPC that rate-limits (HTTP 429) is otherwise asked again
	// and again with growing pauses, and the caller waits for minutes.
	return createPublicClient({ chain, transport: http(rpcUrl || undefined, { timeout: 8_000, retryCount: 1 }), batch: { multicall: true } });
}

/**
 * The name in ENS's normal form; any dot-separated name, not only .eth.
 * @param {string} name
 */
export function ensName(name) {
	let n;
	try {
		n = normalize(String(name).trim());
	} catch {
		throw new Error(`${String(name).slice(0, 80)}: not an ENS name`);
	}
	if (!n.includes('.')) throw new Error(`${n.slice(0, 80)}: not an ENS name (it has no dot)`);
	return n;
}

/**
 * "hedera:testnet/HBAR hedera:testnet/USDC" → [{ network, asset }], in order; anything else is left out.
 * @param {string | null | undefined} text
 */
export function parseAccepts(text) {
	return String(text ?? '')
		.split(/[\s,]+/)
		.map((s) => ACCEPT.exec(s))
		.filter((m) => m !== null)
		.map((m) => ({ network: m[1], asset: m[2].toUpperCase() }));
}

/**
 * The records a selling agent should publish, from its own settings.
 *
 * @param {object} o
 * @param {string} o.description
 * @param {string} o.url the website
 * @param {string} o.endpoint base URL of the x402 API
 * @param {string} o.context
 * @param {{ network: string, asset: string, payTo: string }[]} o.accepts best first
 * @returns {Record<string, string>}
 */
export function agentRecords({ description, url, endpoint, context, accepts }) {
	/** @type {Record<string, string>} */
	const r = { [KEYS.description]: description, [KEYS.url]: url, [KEYS.context]: context, [KEYS.endpoint]: endpoint, [KEYS.accepts]: accepts.map((a) => `${a.network}/${a.asset}`).join(' ') };
	for (const a of accepts) r[KEYS.payTo(a.network)] = a.payTo;
	return r;
}

/**
 * What a name says about its agent, read live.
 *
 * @param {string} name
 * @param {object} [o]
 * @param {'mainnet' | 'sepolia'} [o.network]
 * @param {string} [o.rpcUrl]
 * @param {{ getEnsText: (a: { name: string, key: string }) => Promise<string | null>, getEnsAddress: (a: { name: string }) => Promise<string | null> }} [o.client] for tests
 * @param {number} [o.timeoutMs] the whole read fails after this long, whatever the RPC does
 * @param {string[]} [o.extra] further text records to read into `records` (an expected profile: avatar, ENSIP-25, …)
 * @returns {Promise<{ name: string, network: string, address: string | null, records: Record<string, string>, endpoint: string | null, accepts: { network: string, asset: string }[], payTo: Record<string, string>, readAt: string }>}
 */
export async function readAgent(name, { network = 'sepolia', rpcUrl, client, timeoutMs = 12_000, extra = [] } = {}) {
	const n = ensName(name);
	/** @type {ReturnType<typeof setTimeout> | undefined} */
	let timer;
	const late = new Promise((_, reject) => {
		timer = setTimeout(() => reject(new Error(`ENS: ${n} could not be read on ${network} (no answer from the RPC within ${Math.round(timeoutMs / 1000)} s)`)), timeoutMs);
	});
	try {
		return await Promise.race([readRecords(n, { network, rpcUrl, client, extra }), late]);
	} finally {
		clearTimeout(timer);
	}
}

/**
 * @param {string} n a normalised name
 * @param {{ network: 'mainnet' | 'sepolia', rpcUrl?: string, client?: any, extra?: string[] }} o
 * @returns {Promise<any>}
 */
async function readRecords(n, { network, rpcUrl, client, extra = [] }) {
	const c = client ?? ensClient({ network, rpcUrl });
	const text = (/** @type {string} */ key) => c.getEnsText({ name: n, key });
	try {
		const fixed = [KEYS.description, KEYS.url, KEYS.context, KEYS.endpoint, KEYS.accepts];
		const base = [...fixed, ...extra.filter((k) => !fixed.includes(k) && !k.startsWith('x402-pay-to['))];
		const [address, ...values] = await Promise.all([c.getEnsAddress({ name: n }), ...base.map(text)]);
		/** @type {Record<string, string>} */
		const records = {};
		base.forEach((k, i) => {
			if (values[i]) records[k] = /** @type {string} */ (values[i]);
		});
		const accepts = parseAccepts(records[KEYS.accepts]);
		const networks = [...new Set(accepts.map((a) => a.network))];
		const accounts = await Promise.all(networks.map((w) => text(KEYS.payTo(w))));
		/** @type {Record<string, string>} */
		const payTo = {};
		networks.forEach((w, i) => {
			if (accounts[i]) {
				payTo[w] = /** @type {string} */ (accounts[i]).trim();
				records[KEYS.payTo(w)] = payTo[w];
			}
		});
		const endpoint = httpUrl(records[KEYS.endpoint]);
		return { name: n, network, address: address ?? null, records, endpoint, accepts: accepts.filter((a) => payTo[a.network]), payTo, readAt: new Date().toISOString() };
	} catch (e) {
		// viem's messages quote the RPC URL, which may carry a key: only the kind of error goes on.
		throw new Error(`ENS: ${n} could not be read on ${network} (${/** @type {Error} */ (e).name ?? 'error'})`);
	}
}

/**
 * The verified ENS name of an EVM address: its reverse record, kept only when the name resolves
 * back to the same address. Anything else, and any error: null.
 *
 * @param {string} address 0x…
 * @param {object} [o]
 * @param {'mainnet' | 'sepolia'} [o.network]
 * @param {string} [o.rpcUrl]
 * @param {any} [o.client]
 * @returns {Promise<string | null>}
 */
export async function verifiedName(address, { network = 'sepolia', rpcUrl, client } = {}) {
	if (!/^0x[0-9a-fA-F]{40}$/.test(address)) return null;
	try {
		const c = client ?? ensClient({ network, rpcUrl });
		const name = await c.getEnsName({ address });
		if (!name) return null;
		const back = await c.getEnsAddress({ name: ensName(name) });
		return back && back.toLowerCase() === address.toLowerCase() ? ensName(name) : null;
	} catch {
		return null;
	}
}

/**
 * Published records against the ones expected: per key, what is there and whether it is the same.
 *
 * @param {Record<string, string>} expected
 * @param {Record<string, string>} published
 */
export function compareRecords(expected, published) {
	const rows = Object.entries(expected).map(([key, value]) => ({ key, expected: value, published: published[key] ?? null, ok: published[key] === value }));
	return { ok: rows.every((r) => r.ok), rows };
}

/** @param {string | undefined} u an http(s) URL without trailing slash, or null */
function httpUrl(u) {
	try {
		const url = new URL(String(u));
		return url.protocol === 'https:' || url.protocol === 'http:' ? url.href.replace(/\/$/, '') : null;
	} catch {
		return null;
	}
}

/** The ENS app's page of a name. @param {string} name @param {string} network */
export const ensAppUrl = (name, network) => `https://${network === 'sepolia' ? 'sepolia.' : ''}app.ens.domains/${encodeURIComponent(name)}`;
