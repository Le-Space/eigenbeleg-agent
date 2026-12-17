// SPDX-License-Identifier: AGPL-3.0-or-later
// A link per chain (#162): `?chain=filecoin-pay` opens the page with that chain chosen and the choice
// folded, e.g. from a chain's docs. The value is a building block's id, the chain select's value, in
// lower case; no tickers (FIL would be Filecoin or Filecoin Pay, ETH Ethereum or Base). An id the
// page does not know is ignored, and the page offers every chain as before. The query, not the hash:
// the hash belongs to #agb, #datenschutz and the jump bar, and the language is in the query already.

/**
 * The chain the address names, when it is one of `ids`; else null.
 * @param {string} search the address's query, e.g. location.search
 * @param {readonly string[]} ids the chains the page offers
 * @returns {string | null}
 */
export function linkedChain(search, ids) {
	const chain = new URLSearchParams(search).get('chain');
	return chain && ids.includes(chain) ? chain : null;
}

/**
 * The address with `chain` set to the given one, everything else (language, hash) kept.
 * @param {string} href the current address
 * @param {string} chain
 */
export function withChain(href, chain) {
	const url = new URL(href);
	url.searchParams.set('chain', chain);
	return url.href;
}

/**
 * The address of the language switch's link: the current query with `lang` set, so a link that named
 * a chain still names it in the other language.
 * @param {string} search the address's query
 * @param {'de' | 'en'} lang
 */
export function langHref(search, lang) {
	const params = new URLSearchParams(search);
	params.set('lang', lang);
	return `?${params}`;
}
