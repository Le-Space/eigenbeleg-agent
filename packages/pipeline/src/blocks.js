// SPDX-License-Identifier: AGPL-3.0-or-later
// The building blocks this service has, by chain: what the agent checks
// before it takes a job (GET /blocks). The readers are @le-space/chains
// (Le-Space/belege, packages/chains), shared with Le Space Belege; a block
// here says what the Eigenbeleg makes of a chain: how to read a period, the
// balances for a Kontoauszug, a live check, and the address check that runs
// before anything is fetched.

import * as near from '@le-space/chains/near';
import * as akash from '@le-space/chains/akash';
import * as nyx from '@le-space/chains/nyx';
import * as filecoin from '@le-space/chains/filecoin';
import * as doichain from '@le-space/chains/doichain';
import * as bitcoin from '@le-space/chains/bitcoin-address';
import * as hedera from '@le-space/chains/hedera';
import * as solana from '@le-space/chains/solana';
import * as aleph from './readers/aleph.js';
import * as filecoinPay from './readers/filecoin-pay.js';
import * as monero from './readers/monero.js';
import { akashUsage } from './readers/akash-usage.js';

/** The version of @le-space/chains the blocks are built on (a test holds it against the installed package). */
export const CHAINS_VERSION = '0.20.0';

/**
 * @typedef {object} Block
 * @property {string} name the module the reading comes from
 * @property {string} chain the id in requests and the web UI
 * @property {string[]} networks where payments can be read
 * @property {string[]} assets what the chain's fees and deposits are paid in
 * @property {string[]} kinds the kinds of payment the chain has for an Eigenbeleg, of fee, storage, transfer, call, swap (storage deposits exist on NEAR only; swap: a swap at a DEX on NEAR, Aleph's credit purchases); empty: no Eigenbeleg
 * @property {string[]} [defaultKinds] the kinds on the Eigenbeleg unless the request says: consumption only, value used up where
 *   nobody invoices (#116). None when not given: fees, rewards, own transfers, swaps and refundable deposits are documented by
 *   the statement, and a request for Eigenbelege alone is refused before payment (request.js, NoEigenbelegNeeded)
 * @property {string} source which API
 * @property {string} version
 * @property {(p: any) => Promise<import('@le-space/ledger').LedgerEntry[]>} read a period's entries, oldest first
 * @property {(p: any) => Promise<any>} [statement] the entries and the balances before and after the period
 * @property {(o?: any) => Promise<{ sample: string, entries: number }>} probe a live check against public data
 * @property {(a: string) => boolean} isAddress before anything is fetched
 * @property {(a: string) => boolean} [isKey] an account's extended public key the block reads a whole wallet from (Bitcoin:
 *   xpub, ypub, zpub). Taken only where the key stays on the person's machine: the web UI and the CLI (`parseRequest`'s
 *   `keys`), never by the API
 * @property {(a: string) => string} [accountOf] what the documents name an account by (a wallet: its key's fingerprint, never the key)
 * @property {(endpoints: Record<string, string>) => string | undefined} [dataSource] the data source the documents name
 *   when the request's endpoints replace the block's own (an own Esplora)
 * @property {(a: string) => string} [canonical] one spelling per account, where the source has one
 * @property {string[]} [documents] the documents it gives, when not all (Filecoin Pay: the statement only)
 * @property {'month'} [period] reads whole finished months only
 * @property {string} [statementPrefix] the statement's number prefix, when not KA (VA: a Verbrauchsauszug, `isUsageStatement`)
 * @property {string[]} [referenceAssets] assets no price source quotes (DOI): valued only by a reference value the request hands in
 *   (`reference`), never by a price feed; without one, the block's `referenceDefault`, else no euro value
 * @property {Record<string, string>} [referenceDefault] EUR per unit where the request gives no reference value (DOI: 0.04),
 *   printed as the project's default, never as an exchange rate
 * @property {true} [tokens] takes a request's `tokens`: contracts of tokens not in the chain's list to put on the
 *   statement although only received (EVM, #93; Solana: mints); a token the address sent on is on it anyway
 * @property {(t: string) => boolean} [isToken] what a token in `tokens` looks like, where it is no EVM contract (0x and
 *   40 hex digits, taken in lower case): a Solana mint is base58 and kept as written
 * @property {'export'} [input] `export`: the account is read from the wallet's own export (Monero), handed in per address as
 *   the request's `histories`, not from a public source; the address only names it. Such a block is in LOCAL_BLOCKS, served
 *   by the web UI and the CLI only, where the file stays on the person's machine (#149)
 * @property {'alchemyKey'} [needs] a key only the server has (keyed.js); such a block is never in BLOCKS
 * @property {true} [heuristic] the contract heuristic decides the Eigenbelege (#116, heuristic.js, @le-space/classify):
 *   an outgoing payment that went to a contract for good and brought nothing back is a candidate for consumption and
 *   goes on one; one to an own address, a known router, wrap or bridge, one refunded, or one to an account without
 *   code does not. Every CSV line names its reason. `includeKinds` with transfer or call still puts all of that kind on
 * @property {string} [consumption] what is consumed from a prepaid balance, for the monthly consumption Eigenbeleg
 *   (#116): one per account and whole finished month of the period, its usage in sums per resource, rail or deployment,
 *   numbered after the payments' own Eigenbelege, the usage statement named. Given with `document` eigenbelege or beide
 * @property {(p: any) => Promise<import('@le-space/ledger').LedgerEntry[]>} [usage] where the usage is no movement of the
 *   account, so neither in `read` nor on its statement (Akash: lease payouts from a deployment's escrow): read apart, for
 *   the given months (`months`)
 */

/**
 * One spelling of a bech32 address (`bc1…`, `dc1…`): written in capitals (a QR code's alphanumeric mode) it is the same
 * address, but the readers compare it with the lower-case addresses their sources answer, and found no movement of
 * it (#64). Base58 addresses keep their case, which is part of them; an extended key too.
 *
 * @param {string} hrp the human-readable part: bc, dc
 */
const bech32Lower = (hrp) => (/** @type {string} */ a) => (a.toLowerCase().startsWith(`${hrp}1`) ? a.toLowerCase() : a);

/** @type {Record<string, Block>} */
export const BLOCKS = {
	near: {
		name: '@le-space/chains/near',
		chain: 'near',
		networks: ['mainnet', 'testnet'],
		assets: ['NEAR', 'NEP-141 tokens (USDC, USDT, …)'],
		// Gas, storage deposits (refundable) and swaps at a DEX are documented by the statement (#116); on an
		// Eigenbeleg only when the request names them in includeKinds.
		kinds: ['fee', 'storage', 'transfer', 'call', 'swap'],
		// A payment to a contract that brought nothing back (a name, a relayer's or an intents fee kept): the
		// contract heuristic (heuristic.js) puts it on an Eigenbeleg; the request's includeKinds still overrides.
		heuristic: true,
		source: 'NearBlocks API v3; balances from the FastNEAR archival RPC',
		version: CHAINS_VERSION,
		read: near.readNear,
		statement: near.statementNear,
		probe: near.probe,
		isAddress: near.isAccountId
	},
	akash: {
		name: '@le-space/chains/cosmos',
		chain: 'akash',
		networks: ['mainnet'],
		assets: ['AKT'],
		kinds: ['fee', 'transfer'],
		source: 'Akash RPC (PublicNode) + Akash Console indexer; the deployments and the burn-mint requests from an Akash node\'s REST API (PublicNode)',
		version: CHAINS_VERSION,
		// The escrow deposit is a prepayment (on the Kontoauszug); what the escrow paid the providers is consumed.
		consumption: 'lease payouts of the deployments (ACT at 1 USD; spread over each deployment\'s time up to its last settlement)',
		usage: akashUsage,
		read: akash.readAkash,
		statement: akash.statementAkash,
		probe: akash.probe,
		isAddress: akash.isAddress
	},
	nyx: {
		name: '@le-space/chains/nyx',
		chain: 'nyx',
		networks: ['mainnet'],
		// Nym's Nyx chain: NYM, the token Nym is paid and staked in, and NYX, its own staking token (not traded: no rate).
		assets: ['NYM', 'NYX'],
		// The fee of every transaction the address paid for, as an entry of its own; rewards and delegations as such.
		kinds: ['fee', 'transfer'],
		source: "Nym's Nyx RPC and REST (rpc.nymtech.net, api.nymtech.net); a period before Nym's pruned window from Nodes Guru (rpc.nyx.nodes.guru, api.nyx.nodes.guru), which has the whole chain. EUR at the day's NYM rate; NYX has none",
		version: CHAINS_VERSION,
		read: nyx.readNyx,
		statement: nyx.statementNyx,
		probe: nyx.probe,
		isAddress: nyx.isAddress
	},
	filecoin: {
		name: '@le-space/chains/filecoin',
		chain: 'filecoin',
		networks: ['mainnet'],
		assets: ['FIL', 'USDFC'],
		kinds: ['fee', 'transfer'],
		source: 'Filfox API',
		version: CHAINS_VERSION,
		read: filecoin.readFilecoin,
		statement: filecoin.statementFilecoin,
		probe: filecoin.probe,
		isAddress: filecoin.isFilecoinAddress
	},
	doichain: {
		name: '@le-space/chains/doichain',
		chain: 'doichain',
		networks: ['mainnet'],
		assets: ['DOI'],
		// The miner fee of an own payment and what was sent or received; a name operation is a payment with a note.
		kinds: ['fee', 'transfer'],
		// DOI is quoted nowhere that may be used: its euro value is the issuer's own reference value, or else
		// this default, named as such on the documents (never as an exchange rate).
		referenceAssets: ['DOI'],
		referenceDefault: { DOI: '0.04' },
		source: 'public ElectrumX servers of the Doichain network (doi.works), no key; only a server on the valid chain (block 431,018) is read',
		version: CHAINS_VERSION,
		read: doichain.readDoichain,
		statement: doichain.statementDoichain,
		probe: doichain.probe,
		isAddress: doichain.isDoichainAddress,
		canonical: bech32Lower('dc')
	},
	bitcoin: {
		name: '@le-space/chains/bitcoin-address',
		chain: 'bitcoin',
		networks: ['mainnet'],
		assets: ['BTC'],
		// The miner fee of an own payment and what was sent or received; only confirmed transactions.
		kinds: ['fee', 'transfer'],
		source: 'Esplora API at mempool.space, by the address (1…, 3…, bc1…); on the web UI and the CLI also a wallet by its xpub, ypub or zpub, its addresses derived there; EUR at the day\'s BTC rate',
		version: CHAINS_VERSION,
		read: bitcoin.readBitcoin,
		statement: bitcoin.statementBitcoin,
		probe: bitcoin.probe,
		isAddress: bitcoin.isBitcoinAddress,
		isKey: bitcoin.isExtendedKey,
		accountOf: bitcoin.accountOf,
		canonical: bech32Lower('bc'),
		dataSource: (endpoints) => (endpoints?.api ? `Esplora-API von ${new URL(endpoints.api).host}` : undefined)
	},
	hedera: {
		name: '@le-space/chains/hedera',
		chain: 'hedera',
		networks: ['mainnet', 'testnet'],
		assets: ['HBAR', 'HTS tokens (USDC)'],
		// The fee of every transaction the account paid for – a payment's, a topic message's, a topic's creation –
		// and what was sent or received. Network fees are documented by the statement, as one line a month.
		kinds: ['fee', 'transfer'],
		source: 'Hedera Mirror Node REST API (the public one of the network), no key, by the account id (0.0.…) or its EVM address; EUR at the day\'s HBAR rate',
		version: CHAINS_VERSION,
		read: hedera.readHedera,
		statement: hedera.statementHedera,
		probe: hedera.probe,
		isAddress: hedera.isAddress,
		canonical: hedera.canonical
	},
	solana: {
		name: '@le-space/chains/solana',
		chain: 'solana',
		networks: ['mainnet'],
		assets: ['SOL', 'SPL tokens (EURC, USDC)', 'other SPL tokens, by mint'],
		// The fee of every transaction the wallet paid for, as an entry of its own, and what was sent or received:
		// SOL, and the tokens of the wallet's token accounts. Network fees are documented by the statement.
		kinds: ['fee', 'transfer'],
		source: "Solana JSON-RPC (the network's public node), no key, by the wallet's address (base58); its token accounts read with it. EUR at the day's SOL or EURC/USDC rate",
		version: CHAINS_VERSION,
		tokens: true,
		isToken: solana.isAddress,
		read: solana.readSolana,
		statement: solana.statementSolana,
		probe: solana.probe,
		isAddress: solana.isAddress,
		canonical: solana.canonical
	},
	'filecoin-pay': {
		name: '@le-space/chains/filecoin-pay',
		chain: 'filecoin-pay',
		networks: ['mainnet'],
		assets: ["USDFC (the balance in the Filecoin Pay contract of Filecoin Onchain Cloud, by the payer's address)"],
		// A settlement is consumption from a prepaid balance, no payment of its own: the month's consumption
		// Eigenbeleg (#116), no Eigenbeleg per settlement. A deposit into the contract is a prepayment.
		kinds: [],
		source: "Filecoin Pay index (Goldsky subgraph), Blockscout, Filfox; no key. EUR at the day's USDC rate",
		version: CHAINS_VERSION,
		consumption: 'settlements with the storage providers, in sums per rail',
		// One whole finished month: the Verbrauchsauszug (VA-…) of what the contract settled with which provider,
		// and the month's consumption Eigenbeleg.
		documents: ['kontoauszug', 'eigenbelege', 'beide'],
		period: 'month',
		statementPrefix: 'VA',
		read: filecoinPay.readFilecoinPay,
		statement: filecoinPay.statementFilecoinPay,
		probe: filecoinPay.probe,
		isAddress: filecoinPay.isAddress,
		canonical: filecoinPay.canonical
	},
	aleph: {
		name: '@le-space/chains/aleph',
		chain: 'aleph',
		networks: ['mainnet'],
		assets: ['ALEPH-CREDIT (Aleph Cloud credits, by the Ethereum address)', 'ALEPH or USD (what a credit purchase was paid with)'],
		// The purchase of credits is a prepayment into a balance (#116): its Eigenbeleg (#23) only when asked for
		// (`includeKinds: ["swap"]`, for books that take the purchase as the expense); the consumption has its own.
		kinds: ['swap'],
		defaultKinds: [],
		source: 'Aleph API, no key; EUR per USD from the ECB',
		version: CHAINS_VERSION,
		consumption: 'credits used, in sums per resource',
		// One whole finished month: the Verbrauchsauszug (VA-…) first, the month's consumption Eigenbeleg too.
		documents: ['kontoauszug', 'eigenbelege', 'beide'],
		period: 'month',
		statementPrefix: 'VA',
		read: aleph.readAleph,
		statement: aleph.statementAleph,
		probe: aleph.probe,
		isAddress: aleph.isAddress,
		canonical: aleph.canonical
	}
};


/**
 * Blocks only the web UI and the CLI serve (`blocksFor({ local: true })`): read from a file that stays on the person's
 * machine, never from a public source. Monero: the wallet's own export (#148); the API does not take it (#149) and
 * does not list it.
 *
 * @type {Record<string, Block>}
 */
export const LOCAL_BLOCKS = {
	monero: {
		name: '@le-space/chains/monero',
		chain: 'monero',
		networks: ['mainnet'],
		assets: ['XMR'],
		// Transfers and their fees are documented by the statement (#116); no Eigenbeleg.
		kinds: [],
		source: "the wallet's own export (the Monero GUI's history CSV or the CLI's export_transfers), read on the web UI or with the CLI; no source is asked by the address, as Monero hides amounts and parties. EUR at the day's XMR rate",
		version: CHAINS_VERSION,
		documents: ['kontoauszug'],
		input: 'export',
		read: monero.readMonero,
		statement: monero.statementMonero,
		probe: monero.probe,
		isAddress: monero.isAddress
	}
};

/**
 * Whether a chain's statement is a Verbrauchsauszug (consumption from a prepaid balance: Aleph credits,
 * Filecoin Pay) rather than a Kontoauszug – for the words of a mail or a page; the document itself says it.
 *
 * @param {string} chain
 * @param {Record<string, Block>} [blocks]
 */
export const isUsageStatement = (chain, blocks = BLOCKS) => Object.hasOwn(blocks, chain) && blocks[chain].statementPrefix === 'VA';

/**
 * What GET /blocks says about each block (no functions).
 *
 * @param {Record<string, Block>} [blocks] what this side serves: BLOCKS, or on the API `blocksFor(deps)` (keyed.js)
 */
export function describeBlocks(blocks = BLOCKS) {
	return Object.values(blocks).map((b) => Object.fromEntries(Object.entries(b).filter(([, v]) => typeof v !== 'function')));
}

/** @type {Map<string, { at: number, ttl: number, result: Promise<Record<string, unknown>> }>} */
const checks = new Map();

/**
 * Runs a block's live check: a pass is kept ten minutes, a failure one
 * minute (a rate limit should not stop agents for long). Callers that come
 * while a check runs share it, so the data source is asked once.
 *
 * @param {string} chain
 * @param {{ fetch?: typeof fetch, nearblocksKey?: string, probeDay?: string, blocks?: Record<string, Block>, alchemyKey?: string }} [deps]
 *   blocks: what this side serves (BLOCKS when not given); alchemyKey: the server's, only for a block that needs it
 */
export function checkBlock(chain, deps = {}) {
	const blocks = deps.blocks ?? BLOCKS;
	const block = Object.hasOwn(blocks, chain) ? blocks[chain] : null;
	if (!block) return Promise.resolve({ ok: false, chain, error: 'no building block for this chain' });
	const cached = checks.get(chain);
	if (cached && Date.now() - cached.at < cached.ttl) return cached.result;
	const entry = { at: Date.now(), ttl: Infinity, result: Promise.resolve(/** @type {Record<string, unknown>} */ ({})) };
	entry.result = (async () => {
		try {
			const r = await block.probe({ fetch: deps.fetch, apiKey: deps.nearblocksKey, day: deps.probeDay, ...(block.needs === 'alchemyKey' ? { alchemyKey: deps.alchemyKey } : {}) });
			entry.at = Date.now();
			entry.ttl = 600_000;
			return { ok: true, chain, version: block.version, ...r, checkedAt: new Date().toISOString() };
		} catch (e) {
			entry.at = Date.now();
			entry.ttl = 60_000;
			return { ok: false, chain, version: block.version, error: String(/** @type {Error} */ (e).message).slice(0, 200), checkedAt: new Date().toISOString() };
		}
	})();
	checks.set(chain, entry);
	return entry.result;
}
