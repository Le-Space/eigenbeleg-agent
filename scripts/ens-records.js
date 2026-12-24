// SPDX-License-Identifier: AGPL-3.0-or-later
// The text records the agent's ENS name should carry, from this instance's settings, and what the
// name carries now. Reads only: the records are set by the name's owner, from a wallet, in the ENS
// app. Run by a person:
//
//   node scripts/ens-records.js              the records to set, and which are already right
//   node scripts/ens-records.js --json       the same as JSON
//
// Reads ENS_NAME, ENS_NETWORK (sepolia, the default, or mainnet), ENS_RPC_URL (else a public RPC),
// PUBLIC_URL and the settings of the route the name states from the environment or .env: on mainnet
// the main route (PAY_NETWORKS, PAY_TO, PAY_TO_EVM, HEDERA_PAY_TO), on Sepolia the test route
// (TESTNET_HEDERA_PAY_TO, TESTNET_HEDERA_HBAR_PER_USD, TESTNET_PAY_TO). On mainnet also the profile (avatar,
// header) and, with ERC8004_REGISTRATIONS, one ENSIP-25 record per ERC-8004 entry of the agent.

import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';

import { compareRecords, ensAppUrl, ensName, readAgent } from '@eigenbeleg/ens';

import { parseRegistrations } from '../apps/api/src/agent-registration.js';
import { ensRoute, expectedRecords } from '../apps/api/src/ens-card.js';

try {
	for (const line of readFileSync(new URL('../.env', import.meta.url), 'utf8').split('\n')) {
		const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
		if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^"(.*)"$/, '$1');
	}
} catch {
	// no .env
}

const { values: v } = parseArgs({ options: { json: { type: 'boolean', default: false }, help: { type: 'boolean', short: 'h', default: false } } });
const env = process.env;
const fail = (/** @type {string} */ m) => {
	console.error(m);
	process.exit(1);
};
if (v.help) {
	console.log('node scripts/ens-records.js [--json]   (ENS_NAME, PUBLIC_URL, TESTNET_HEDERA_PAY_TO in .env; ENS_NETWORK, ENS_RPC_URL optional)');
	process.exit(0);
}
if (!env.ENS_NAME) fail('ENS_NAME: the agent\'s ENS name, in .env or the environment');
if (!env.PUBLIC_URL) fail('PUBLIC_URL: this instance\'s public address (the records name it), e.g. https://eigenbeleg.le-space.de');
const network = /** @type {'mainnet' | 'sepolia'} */ (env.ENS_NETWORK || 'sepolia');
if (network !== 'mainnet' && network !== 'sepolia') fail(`ENS_NETWORK ${network}: mainnet or sepolia`);

// The offers of the route the name states, as the paywalls make them from the same settings: a name on
// mainnet states the main route (USDC on each network of PAY_NETWORKS), one on Sepolia the test route.
const route = ensRoute(network);
const FAMILY_ORDER = ['hedera:', 'near:', 'eip155:'];
/** @param {string} n */
const mainPayTo = (n) => (n.startsWith('near:') ? env.PAY_TO : n.startsWith('eip155:') ? env.PAY_TO_EVM : n.startsWith('hedera:') ? env.HEDERA_PAY_TO : undefined);
const offers =
	route === 'main'
		? (env.PAY_NETWORKS ?? '')
				.split(',')
				.map((n) => n.trim())
				.filter(Boolean)
				// In the order the main paywall offers them (paywall.js): Hedera, then NEAR, then the EVM networks.
				.sort((x, y) => FAMILY_ORDER.findIndex((f) => x.startsWith(f)) - FAMILY_ORDER.findIndex((f) => y.startsWith(f)))
				.map((n) => ({ network: n, asset: n === 'eip155:314' ? 'USDFC' : 'USDC', payTo: mainPayTo(n) ?? '' }))
		: [
				...(env.TESTNET_PAY_TO ? [{ network: 'near:testnet', asset: 'USDC', payTo: env.TESTNET_PAY_TO }] : []),
				...(env.TESTNET_HEDERA_PAY_TO ? [{ network: 'hedera:testnet', asset: 'USDC', payTo: env.TESTNET_HEDERA_PAY_TO }] : []),
				...(env.TESTNET_HEDERA_PAY_TO && env.TESTNET_HEDERA_HBAR_PER_USD ? [{ network: 'hedera:testnet', asset: 'HBAR', payTo: env.TESTNET_HEDERA_PAY_TO }] : [])
			];
if (!offers.length) fail(route === 'main' ? 'PAY_NETWORKS is empty: a name on mainnet states the main route, which would offer nothing to pay' : 'the test route is off (TESTNET_HEDERA_PAY_TO or TESTNET_PAY_TO): the name would state nothing to pay');
const unpaid = offers.find((o) => !o.payTo);
if (unpaid) fail(`${unpaid.network} in PAY_NETWORKS has no recipient set (PAY_TO, PAY_TO_EVM or HEDERA_PAY_TO)`);

// The agent's ERC-8004 entries: a name on mainnet confirms each (ENSIP-25).
let registrations = /** @type {{ agentId: number, agentRegistry: string }[]} */ ([]);
try {
	registrations = parseRegistrations(env.ERC8004_REGISTRATIONS);
} catch (e) {
	fail(/** @type {Error} */ (e).message);
}
let name = '';
try {
	name = ensName(/** @type {string} */ (env.ENS_NAME));
} catch (e) {
	fail(`ENS_NAME: ${/** @type {Error} */ (e).message}`);
}
const expected = expectedRecords({ publicUrl: /** @type {string} */ (env.PUBLIC_URL), offers, ledger: Boolean(env.HEDERA_AGENT_ACCOUNT_ID && env.HEDERA_LEDGER_TOPIC_ID), route, registrations });
const published = await readAgent(name, { network, rpcUrl: env.ENS_RPC_URL || undefined, extra: Object.keys(expected) }).catch((/** @type {Error} */ e) => fail(e.message));
const check = compareRecords(expected, published.records);

if (v.json) {
	console.log(JSON.stringify({ name, network, app: ensAppUrl(name, network), ok: check.ok, records: check.rows }, null, 2));
} else {
	console.log(`${name} on ${network === 'mainnet' ? 'Ethereum mainnet' : 'Sepolia'} – set these text records in the ENS app (${ensAppUrl(name, network)}, "Edit profile": description and url under General, the other keys as custom text records under Advanced; one transaction for all):\n`);
	for (const r of check.rows) console.log(`${r.ok ? '[set]    ' : r.published === null ? '[missing]' : '[differs]'} ${r.key}\n          ${r.expected}${!r.ok && r.published !== null ? `\n          now: ${r.published}` : ''}\n`);
	console.log(check.ok ? 'Every record is set: a buyer can start from the name alone.' : 'Not every record is set yet. Run this again after the transaction is confirmed.');
}
process.exitCode = check.ok ? 0 : 2;
