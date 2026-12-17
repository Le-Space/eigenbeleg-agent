// SPDX-License-Identifier: AGPL-3.0-or-later
// What the result offers to download, from the pipeline's summary.

/**
 * Whether the result has Eigenbelege to offer: a payment's (with positions) or a month's
 * consumption (#116: Filecoin Pay, Aleph, Akash), which sums usage and has no positions of its own.
 * @param {{ eigenbelege: string[], positions: number }} summary
 * @param {string} which the document asked for: eigenbelege, kontoauszug or beide
 */
export const offersEigenbelege = (summary, which) => which !== 'kontoauszug' && summary.eigenbelege.length > 0;
