// SPDX-License-Identifier: AGPL-3.0-or-later
// Monero for the Eigenbeleg: a wallet's Kontoauszug from the wallet's own
// export (#148). Monero hides amounts, senders and receivers on its chain, so
// no source can be asked by an address: the person exports the history from
// their wallet (the Monero GUI's CSV or the CLI's `export_transfers`) and the
// web UI or the CLI hands its text in as `history`. It is read where it is
// given and goes no further; nothing here fetches. The address only names the
// account on the documents.
//
// The reading is @le-space/chains' Monero reader (shared with Le Space
// Belege): only confirmed transfers, an outgoing transfer's fee as an entry
// of its own, a mined block as a reward, links to xmrchain.net. The balances
// before and after the period come from the wallet's own running balance in
// the CLI's export (`method: 'wallet'`, the bookings checked against it), or
// are the GUI export's transfers summed (`method: 'sum'`), and the statement
// says which.

import { isMoneroAddress, statementMonero as read } from '@le-space/chains/monero';
import { MONERO_ADDRESS, SAMPLE_TRANSFERS, cliExport } from '@le-space/chains/testing/monero';

export { isMoneroAddress as isAddress };

/**
 * @param {object} p
 * @param {string} p.account the wallet's address (4… or 8…): names the account
 * @param {string} [p.history] the wallet's export, as text
 * @param {string} p.from YYYY-MM-DD
 * @param {string} p.to YYYY-MM-DD
 * @param {string} [p.network]
 */
export async function statementMonero({ account, history, from, to, network = 'mainnet' }) {
	if (typeof history !== 'string' || !history.trim()) throw new Error(`Monero: the wallet's export (history) for ${account.slice(0, 8)}… is needed; nothing can be read by the address`);
	const st = read({ account, history, from, to, network });
	return { entries: st.entries, opening: st.opening, closing: st.closing, method: st.method, at: st.at };
}

/** @param {Parameters<typeof statementMonero>[0]} p */
export async function readMonero(p) {
	return (await statementMonero(p)).entries;
}

/**
 * No public source to check: the check reads a made-up CLI export (@le-space/chains' fixtures), so
 * GET /blocks/monero/check says whether the reader works, never what a wallet holds.
 */
export async function probe() {
	const st = read({ account: MONERO_ADDRESS, history: cliExport(SAMPLE_TRANSFERS), from: '2025-05-01', to: '2025-05-31' });
	if (st.format !== 'cli' || st.method !== 'wallet' || !st.entries.length) throw new Error('the Monero export reader read the made-up export wrongly');
	return { sample: "Monero: no public source; a made-up wallet export read (the wallet's own export is read on the web UI and with the CLI)", entries: st.entries.length };
}
