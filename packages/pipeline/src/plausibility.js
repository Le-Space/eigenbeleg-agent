// SPDX-License-Identifier: AGPL-3.0-or-later
// A plausibility check on what a document says was paid (#64). A wrong amount
// on a booking document is the worst mistake this project can make, so an
// amount that cannot be right is not printed as if it were.
//
// Aleph Cloud credits: a purchase paid in a token with a market rate (ALEPH)
// is booked as the tokens that left the wallet – the credits paid for × the
// purchase row's `price`, which is tokens per credit (@le-space/rates
// alephPurchase) – at the token's rate of that day. Checked against paying
// transactions on Ethereum, that is exact for the purchases made through
// Aleph's payment contract. Rows of an earlier form of Aleph's credit history
// carry a `price` that is no such thing: taken as tokens per credit, it makes
// a payment thousands of times what the transaction moved. Aleph sells at
// its list price (1 USD per 1,000,000 credits), so the credits that came in,
// at the dollars a credit cost (the `received` row of the same purchase), say
// what the payment was worth near enough. A payment valued more than
// PLAUSIBLE_FACTOR times above or below that is not believed: it is booked
// at the list price in USD instead, the memo says why and asks for the
// transaction to be checked, and the summary names it (`priceChecks`).

import { entry, multiply, normalize } from '@le-space/ledger';
import { valueEntries } from '@le-space/eigenbeleg';

/** How far a payment's value may be from the value of the credits at Aleph's price before it is not believed. */
export const PLAUSIBLE_FACTOR = 5;

/**
 * @typedef {{
 *   id: string,
 *   hash: string,
 *   date: string,
 *   asset: string,
 *   amount: string,
 *   value: string,
 *   expected: string,
 *   currency: string,
 *   ratio: string,
 *   action: 'list-price'
 * }} PriceCheck
 *   what was not believed: the entry as read (asset, amount, its value), the value of the credits at Aleph's
 *   price (`expected`), their ratio, and what was done instead
 */

/**
 * Checks the valued purchases of Aleph credits paid in a market token against the credits they bought.
 * Returns the entries, an implausible payment replaced by the same payment at the list price in USD,
 * and what was replaced.
 *
 * @param {import('@le-space/eigenbeleg').ValuedEntry[]} valued
 * @param {import('@le-space/eigenbeleg').Rates} rates in the document's currency
 * @param {{ currency?: string }} [o]
 * @returns {Promise<{ entries: import('@le-space/eigenbeleg').ValuedEntry[], checks: PriceCheck[] }>}
 */
export async function checkAlephPurchases(valued, rates, { currency = 'EUR' } = {}) {
	/** The credits each purchase brought in, by the paying transaction. @type {Map<string, any>} */
	const bought = new Map();
	for (const e of valued) {
		const unit = /** @type {any} */ (e).unitPrice;
		if (e.chain === 'aleph' && e.type === 'received' && e.hash && unit?.currency === 'USD' && unit.amount) bought.set(e.hash, e);
	}
	/** @type {PriceCheck[]} */
	const checks = [];
	const entries = [];
	for (const e of valued) {
		const credits = e.chain === 'aleph' && e.kind === 'swap' && e.type === 'sent' && e.priceAs && e.priceAs !== 'USD' && e.eur ? bought.get(e.hash) : undefined;
		if (!credits || !e.eur) {
			entries.push(e);
			continue;
		}
		const usd = normalize(multiply(credits.amount, credits.unitPrice.amount, 6));
		const { eur: _eur, schema: _schema, date: _date, ...fields } = e;
		const atList = entry({
			...fields,
			asset: 'USD',
			contract: 'native',
			decimals: 6,
			amount: `-${usd}`,
			priceAs: 'USD',
			memo: `${credits.amount} Credits nach Alephs Preis ${normalize(credits.unitPrice.amount)} USD je Credit = ${usd} USD. Alephs Kaufzeile ergäbe ${e.amount.replace(/^-/, '')} ${e.asset}, mehr als ${PLAUSIBLE_FACTOR}-mal so viel oder so wenig wert: nicht übernommen, bitte mit der Transaktion prüfen`
		});
		const [fallback] = await valueEntries([atList], rates, { currency });
		// Within the factor either way, with room for the rounding of decimals.
		const ratio = fallback.eur && Number(fallback.eur.value) !== 0 ? Number(e.eur.value) / Number(fallback.eur.value) : NaN;
		if (!Number.isFinite(ratio) || (ratio <= PLAUSIBLE_FACTOR * (1 + 1e-9) && ratio >= (1 - 1e-9) / PLAUSIBLE_FACTOR)) {
			entries.push(e);
			continue;
		}
		// The mark where the value is printed: the source of its rate, on the Eigenbeleg and in the CSV.
		const marked = /** @type {NonNullable<typeof fallback.eur>} */ (fallback.eur);
		marked.source = `${marked.source} – nach Alephs Listenpreis bewertet: Alephs Kaufzeile ergäbe ${e.amount.replace(/^-/, '')} ${e.asset}, unplausibel, bitte mit der Transaktion prüfen`;
		checks.push({
			id: e.id,
			hash: e.hash,
			date: e.date,
			asset: e.asset,
			amount: e.amount,
			value: e.eur.value,
			expected: /** @type {{ value: string }} */ (fallback.eur).value,
			currency,
			ratio: ratio >= 1 ? ratio.toPrecision(3) : ratio.toExponential(2),
			action: 'list-price'
		});
		entries.push(fallback);
	}
	return { entries, checks };
}
