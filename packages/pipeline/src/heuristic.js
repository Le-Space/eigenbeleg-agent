// SPDX-License-Identifier: AGPL-3.0-or-later
// The contract heuristic for NEAR, Ethereum and Base (#116, step 5): which
// outgoing payments were for a service consumed, so that an Eigenbeleg is
// made for them and for nothing else. The classification is
// @le-space/classify (Le-Space/belege, packages/classify), shared with Belege:
// own address, something back in the same transaction, a known router, wrap,
// bridge or service, a later refund, no code at the recipient – what remains
// went to a contract for good and is a candidate for consumption.
//
// Whether a recipient holds code is asked where the block already reads:
// Ethereum and Base through Alchemy with the key the block reads with, NEAR
// through the FastNEAR RPC (or the request's own `rpc` endpoint). No new host;
// only the recipients' addresses are asked, each once.

import { classifyEntries, contractsToCheck, evmHasCode, knownContract, lookUpContracts, nearHasCode } from '@le-space/classify';
import { alchemyBaseUrl } from '@le-space/chains/alchemy';
import { CHAINS } from '@le-space/chains/registry';
import { endpointsOf } from '@le-space/chains/near';

/** The steps a decision is made for: a payment the heuristic looked at, or the refund that came with it. */
const DECIDED = new Set(['own', 'exchange', 'refund', 'known', 'refunded', 'no-contract', 'unchecked', 'contract']);

/**
 * How to ask whether an address holds code on this chain, or null where the heuristic does not run.
 *
 * @param {string} chain
 * @param {{ network: string, fetch?: typeof fetch, alchemyKey?: string, endpoints?: Record<string, string> }} o
 * @returns {((address: string) => Promise<boolean>) | null}
 */
export function hasCodeFor(chain, { network, fetch, alchemyKey, endpoints }) {
	const f = fetch ?? globalThis.fetch;
	if (chain === 'near') {
		const url = endpointsOf(/** @type {'mainnet' | 'testnet'} */ (network), endpoints ?? {}).rpc;
		return (a) => nearHasCode(a, { url, fetch: f });
	}
	const evm = /** @type {any} */ (CHAINS)[chain];
	if (evm?.kind === 'evm' && evm.alchemy && alchemyKey) {
		const url = `${alchemyBaseUrl(evm.alchemy.network)}/${alchemyKey}`;
		return (a) => evmHasCode(a, { url, fetch: f });
	}
	return null;
}

/**
 * The heuristic's decision for every entry of a period, for buildDocument's `decide`, and the entries with the
 * names of the known contracts they paid (a label the reader gave stands).
 *
 * A kind the request names in `includeKinds` keeps the old rule: all of that kind on an Eigenbeleg. A fee, a reward,
 * a deposit, a swap: no decision here, the kinds and the statement's reasons stand (reasons.js).
 *
 * @template {import('@le-space/ledger').LedgerEntry} E
 * @param {E[]} entries
 * @param {{ chain: string, network: string, own: string[], includeKinds: string[], language: 'de' | 'en', fetch?: typeof fetch, alchemyKey?: string, endpoints?: Record<string, string> }} o
 * @returns {Promise<{ entries: E[], decide: (e: E) => { onIt: boolean, why: string } | null, verdicts: Map<string, import('@le-space/classify').Verdict> }>}
 */
export async function contractHeuristic(entries, { chain, network, own, includeKinds, language, fetch, alchemyKey, endpoints }) {
	const hasCode = hasCodeFor(chain, { network, fetch, alchemyKey, endpoints });
	const toCheck = hasCode ? contractsToCheck(entries, { own, network }) : [];
	const contracts = hasCode ? await lookUpContracts(toCheck, hasCode) : {};
	const verdicts = classifyEntries(entries, { own, contracts, network });
	const kinds = new Set(includeKinds);
	const named = entries.map((e) => {
		const known = knownContract(chain, e.counterparty, network);
		return known && (!e.counterpartyLabel || /^Vertrag\b/.test(e.counterpartyLabel)) ? { ...e, counterpartyLabel: known.name } : e;
	});
	const byId = new Map(named.map((e) => [e.id, e]));
	return {
		entries: named,
		verdicts,
		decide: (e) => {
			if (kinds.has(e.kind)) return null;
			const v = verdicts.get(e.id);
			if (!v || !DECIDED.has(v.step) || !byId.has(e.id)) return null;
			return { onIt: v.eigenbeleg, why: v.reason[language] };
		}
	};
}
