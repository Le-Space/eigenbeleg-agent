// SPDX-License-Identifier: AGPL-3.0-or-later
// The selling agent's ENS name (@eigenbeleg/ens): what this instance says its name should state,
// from its own settings, and what the name states right now, read live from ENS. GET /ens.json
// shows both, so a buyer (or the operator) sees at once whether the name still describes this
// instance. Nothing here writes to ENS: the records are set by the name's owner, from a wallet.

import { ensip25Key } from './agent-registration.js';
import { agentRecords, compareRecords, ensAppUrl, ensName, readAgent, verifiedName } from '@eigenbeleg/ens';

export const ENS_DESCRIPTION = 'Bookkeeping for agents: account statements and self-issued receipts for blockchain accounts, from public chain data, as PDF/A and CSV. Paid per request with x402.';

/**
 * The records this instance's name should carry. A name on Ethereum mainnet states the main route
 * (POST /eigenbeleg, real USDC); a name on Sepolia the test route (POST /testnet/eigenbeleg). So a buyer
 * that starts from a mainnet name never pays testnet money, and one from a test name never real money.
 *
 * @param {object} o
 * @param {string} o.publicUrl this instance's public origin
 * @param {{ network: string, asset: string, payTo: string }[]} o.offers that route's offers (paywall.js, info.accepts)
 * @param {boolean} [o.ledger] whether the instance keeps its books on Hedera
 * @param {'main' | 'testnet'} [o.route] which route the name states: main for a name on mainnet
 * @param {{ agentId: number, agentRegistry: string }[]} [o.registrations] the agent's ERC-8004 entries: a name on mainnet
 *   confirms each with its ENSIP-25 record (agent-registration.js), so a registry entry that names it is verified
 */
export function expectedRecords({ publicUrl, offers, ledger = false, route = 'testnet', registrations = [] }) {
	const base = publicUrl.replace(/\/+$/, '');
	const endpoint = route === 'main' ? base : `${base}/testnet`;
	// What the name says it takes, HBAR first: a buyer on Hedera needs no token association for it.
	// The main route takes dollars only, in the order the instance offers its networks: USDC, on
	// Filecoin USDFC (paywall.js), named as the 402 asks for them.
	const accepts = offers
		.map((o) => ({ network: o.network, asset: /^HBAR\b/.test(o.asset) ? 'HBAR' : /^USDFC\b/.test(o.asset) ? 'USDFC' : 'USDC', payTo: o.payTo }))
		.sort((a, b) => Number(b.asset === 'HBAR') - Number(a.asset === 'HBAR'));
	const records = agentRecords({
		description: ENS_DESCRIPTION,
		url: base,
		endpoint,
		context: `Read ${base}/llms.txt first. POST ${endpoint}/eigenbeleg answers 402 with the price; pay with x402 (scheme exact) to the account this name states and nowhere else.${ledger ? ` This agent's own books, checkable before you deal with it: ${base}/ledger.json` : ''}`,
		accepts
	});
	if (route !== 'main') return records;
	// The mainnet name is also the agent's profile (ENSIP-12, ENSIP-18: the page's icon and a 1500×500 banner, both
	// served by this instance), and the ENS side of each ERC-8004 entry (ENSIP-25).
	return {
		...records,
		avatar: `${base}/ui/icons/icon-512.png`,
		header: `${base}/ui/social/ens-header.png`,
		...Object.fromEntries(registrations.map((r) => [ensip25Key(r), '1']))
	};
}

/** Which route a name on this ENS network states (expectedRecords). @param {string} network */
export const ensRoute = (network) => (network === 'mainnet' ? 'main' : 'testnet');

/**
 * @param {object} o
 * @param {string} o.name the ENS name
 * @param {'mainnet' | 'sepolia'} [o.network]
 * @param {string} [o.rpcUrl]
 * @param {Record<string, string>} o.expected expectedRecords()
 * @param {typeof readAgent} [o.read]
 * @param {number} [o.cacheMs] how long a reading is served
 * @param {number} [o.failMs] how long a failed reading is served, so that an RPC that does not answer is
 *   not asked again by every request
 */
export function createEnsCard({ name, network = 'sepolia', rpcUrl, expected, read = readAgent, cacheMs = 60_000, failMs = 15_000 }) {
	const n = ensName(name);
	if (network !== 'mainnet' && network !== 'sepolia') throw new Error(`ENS_NETWORK ${network}: mainnet or sepolia`);
	const info = { name: n, resolvedOn: network === 'mainnet' ? 'Ethereum mainnet' : 'Sepolia', app: ensAppUrl(n, network) };
	/** @type {{ at: number, value: Promise<any>, failed?: boolean } | null} */
	let cached = null;
	return {
		info,
		expected,
		/** What the name states now, and whether it is what this instance expects. */
		read() {
			if (!cached || Date.now() - cached.at >= (cached.failed ? Math.min(failMs, cacheMs) : cacheMs)) {
				const value = read(n, { network, rpcUrl, extra: Object.keys(expected) }).then((a) => {
					const check = compareRecords(expected, a.records);
					return { ...info, address: a.address, endpoint: a.endpoint, accepts: a.accepts, payTo: a.payTo, records: check.rows, matchesThisInstance: check.ok, readAt: a.readAt };
				});
				const entry = (cached = { at: Date.now(), value, failed: false });
				// A failed read is kept only briefly, counted from the failure.
				value.catch(() => {
					entry.failed = true;
					entry.at = Date.now();
				});
			}
			return cached.value;
		}
	};
}

/**
 * The verified ENS name of a Hedera account, for the ledger's counterparties: an account made from
 * an ECDSA key has that key's EVM address (the Mirror Node names it), and where that address has a
 * primary ENS name that resolves back to it, that is the payer's name. An account without such an
 * address (the Mirror Node then gives the account number as "long-zero" address) has none.
 *
 * @param {object} o
 * @param {string} o.mirrorUrl e.g. https://testnet.mirrornode.hedera.com
 * @param {'mainnet' | 'sepolia'} [o.network] where ENS is read
 * @param {string} [o.rpcUrl]
 * @param {typeof fetch} [o.fetch]
 * @param {typeof verifiedName} [o.verify]
 * @returns {(account: string) => Promise<string | null>}
 */
export function hederaEnsNames({ mirrorUrl, network = 'sepolia', rpcUrl, fetch: f = fetch, verify = verifiedName }) {
	return async (account) => {
		if (!/^0\.0\.[1-9]\d{0,17}$/.test(account)) return null;
		const res = await f(`${mirrorUrl.replace(/\/$/, '')}/api/v1/accounts/${account}?transactions=false`);
		if (!res.ok) return null;
		const address = String((await res.json()).evm_address ?? '');
		if (!/^0x[0-9a-fA-F]{40}$/.test(address) || /^0x0{24}/.test(address)) return null;
		return verify(address, { network, rpcUrl });
	};
}
