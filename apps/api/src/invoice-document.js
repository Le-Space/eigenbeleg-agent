// SPDX-License-Identifier: AGPL-3.0-or-later
// The invoice for one paid request (#124), as an e-invoice: a ZUGFeRD / Factur-X
// PDF/A-3b whose page a person reads and whose embedded CII XML (EN 16931) a
// bookkeeping system reads. The XML, its checks and the Factur-X wrapping are
// @le-space/einvoice (shared with Le Space's invoice app); the fonts are
// @le-space/pdf's. This file only says what the invoice of this API holds and
// draws its one page.
//
// The amounts: the price is paid in a dollar token (USDC, on Filecoin USDFC) and
// includes 19 % German VAT. Its euro value is the amount times the day's rate of
// that token (@le-space/rates, the source the documents name too). EN 16931 adds
// an invoice up from its net in whole cents, so the net is the number of cents
// whose gross (net + 19 %, rounded once) lies nearest to that euro value; the
// page names the exact value beside it. A price below half a cent is an invoice
// of 0.00 EUR: said as it is, never rounded up.

import { PDFHexString, PDFName, PDFString, rgb } from 'pdf-lib';
import { computeTotals, divRound, einvoiceProblems, facturxProfile, facturxXml, isCountryCode, makeFacturX, postalFromAddress } from '@le-space/einvoice';
import { createPdfA, wrapText } from '@le-space/pdf';

/** The VAT rate of the service, in percent (prices.js: VAT). */
export const VAT_RATE = 19;

/** The scale the euro value of a payment is reckoned at: 12 decimals. */
const SCALE = 12n;

/**
 * A decimal as a BigInt at `places` decimals, cut off beyond them: "0.8512" at 6 → 851200n.
 * @param {string} value digits with an optional fraction
 * @param {bigint} places
 */
export function scaled(value, places) {
	const m = /^(\d+)(?:\.(\d+))?$/.exec(String(value).trim());
	if (!m) throw new Error(`not a decimal: ${value}`);
	const n = Number(places);
	return BigInt(m[1] + (m[2] ?? '').slice(0, n).padEnd(n, '0'));
}

/**
 * A scaled BigInt as a decimal: 851200n at 6 → "0.8512"; at least `min` decimals.
 * @param {bigint} value @param {bigint} places @param {number} [min]
 */
export function unscaled(value, places, min = 0) {
	const n = Number(places);
	const s = value.toString().padStart(n + 1, '0');
	const whole = n ? s.slice(0, -n) : s;
	let frac = n ? s.slice(-n).replace(/0+$/, '') : '';
	frac = frac.padEnd(min, '0');
	return frac ? `${whole}.${frac}` : whole;
}

/**
 * What a payment is in euros, and the invoice's net, VAT and gross in cents.
 *
 * @param {string} units the amount paid, in the token's smallest unit
 * @param {number} decimals the token's
 * @param {string} rate euros per token on the day
 * @returns {{ exact: string, net: string, vat: string, gross: string }} exact: euros with six decimals; the others cents
 */
export function eurAmounts(units, decimals, rate) {
	if (!/^\d+$/.test(units)) throw new Error('the amount paid must be a whole number of the smallest unit');
	// Euros at SCALE decimals, then cents at SCALE decimals (the target the gross is held against).
	const eur = divRound(BigInt(units) * scaled(rate, SCALE), 10n ** BigInt(decimals));
	const target = eur * 100n;
	const one = 10n ** SCALE;
	const grossOf = (/** @type {bigint} */ net) => net + divRound(net * BigInt(VAT_RATE), 100n);
	const about = (target * 100n) / (BigInt(100 + VAT_RATE) * one);
	let best = 0n;
	let off = null;
	for (let net = about > 2n ? about - 2n : 0n; net <= about + 2n; net += 1n) {
		const d = grossOf(net) * one - target;
		const abs = d < 0n ? -d : d;
		// The nearest gross; of two as near, the lower.
		if (off === null || abs < off) [best, off] = [net, abs];
	}
	const gross = grossOf(best);
	return { exact: unscaled(divRound(eur, 10n ** (SCALE - 6n)), 6n, 2), net: best.toString(), vat: (gross - best).toString(), gross: gross.toString() };
}

/**
 * The buyer as the invoice names it: the payer's name and address as sent, the post code and town where the
 * address's last line gives them, and a country: the one given, else the one the address ends on, else DE
 * (the prices include German VAT whoever buys).
 *
 * @param {{ name: string, address: string }} payer
 * @param {string} [country] ISO 3166-1 alpha-2, checked by the caller
 */
export function buyerOf(payer, country) {
	const address = payer.address.replace(/\s*,\s*/g, '\n').trim();
	const postal = postalFromAddress(address);
	return {
		name: payer.name.trim(),
		address,
		...(postal.postcode && postal.city ? { postcode: postal.postcode, city: postal.city } : {}),
		country: (country && isCountryCode(country) ? country : postal.country) || 'DE'
	};
}

/**
 * @typedef {object} Seller the instance's operator, from its settings (invoices.js, sellerFromEnv)
 * @property {string} name
 * @property {string} street
 * @property {string} postcode
 * @property {string} city
 * @property {string} country ISO 3166-1 alpha-2
 * @property {string} [vatId]
 * @property {string} [taxNumber]
 * @property {string} [register] the register court and number, as a business letter names them
 * @property {string} [directors] who represents the company
 * @property {string} [email]
 *
 * @typedef {object} InvoiceData what one invoice holds
 * @property {string} number
 * @property {string} issuedAt ISO instant
 * @property {Seller} seller
 * @property {ReturnType<typeof buyerOf>} buyer
 * @property {{ title: string, details: string[] }} service what was supplied, and its details
 * @property {{ network: string, networkName: string, transaction: string, asset: string, amount: string }} payment amount: a decimal of the asset
 * @property {{ rate: string, source: string, date: string }} rate euros per unit of the asset
 * @property {{ exact: string, net: string, vat: string, gross: string }} eur eurAmounts
 * @property {'de' | 'en'} [language] of the page; the XML's fixed texts are German
 */

const WORDS = {
	de: {
		invoice: 'Rechnung',
		number: 'Rechnungsnummer',
		date: 'Rechnungsdatum',
		supplied: 'Leistungsdatum',
		to: 'An',
		service: 'Leistung',
		quantity: 'Menge',
		net: 'Netto',
		vat: `Umsatzsteuer ${VAT_RATE} %`,
		gross: 'Brutto',
		paid: 'Bereits bezahlt',
		due: 'Offener Betrag',
		payment: 'Zahlung',
		paidWith: (/** @type {InvoiceData} */ d) => `Bezahlt am ${deDate(d.issuedAt.slice(0, 10))} mit ${d.payment.amount} ${d.payment.asset} auf ${d.payment.networkName} (${d.payment.network}). Transaktion:`,
		value: (/** @type {InvoiceData} */ d) => `Wert in Euro: ${d.payment.amount} ${d.payment.asset} × ${d.rate.rate} EUR je ${d.payment.asset} = ${d.eur.exact.replace('.', ',')} EUR. Kursquelle: ${d.rate.source}.`,
		rounding: 'Die Rechnung lautet auf volle Cent: das Netto ist so gewählt, dass Netto plus Umsatzsteuer diesem Wert am nächsten kommt.',
		einvoice: 'E-Rechnung (ZUGFeRD / Factur-X, Profil EN 16931): Diese PDF/A-3-Datei enthält die Rechnungsdaten als XML (factur-x.xml).',
		vatId: 'USt-IdNr.',
		taxNumber: 'Steuernummer',
		directors: 'Vertreten durch'
	},
	en: {
		invoice: 'Invoice',
		number: 'Invoice number',
		date: 'Invoice date',
		supplied: 'Date of supply',
		to: 'To',
		service: 'Service',
		quantity: 'Quantity',
		net: 'Net',
		vat: `German VAT ${VAT_RATE}%`,
		gross: 'Gross',
		paid: 'Already paid',
		due: 'Amount due',
		payment: 'Payment',
		paidWith: (/** @type {InvoiceData} */ d) => `Paid on ${d.issuedAt.slice(0, 10)} with ${d.payment.amount} ${d.payment.asset} on ${d.payment.networkName} (${d.payment.network}). Transaction:`,
		value: (/** @type {InvoiceData} */ d) => `Value in euros: ${d.payment.amount} ${d.payment.asset} × ${d.rate.rate} EUR per ${d.payment.asset} = ${d.eur.exact} EUR. Rate source: ${d.rate.source}.`,
		rounding: 'The invoice is in whole cents: the net is chosen so that net plus VAT comes nearest to this value.',
		einvoice: 'E-invoice (ZUGFeRD / Factur-X, profile EN 16931): this PDF/A-3 file holds the invoice data as XML (factur-x.xml).',
		vatId: 'VAT ID',
		taxNumber: 'Tax number',
		directors: 'Represented by'
	}
};

/** 2026-12-26 → 26.12.2026 @param {string} d */
const deDate = (d) => d.split('-').reverse().join('.');

/** Cents as the page writes them: "0,08 EUR" / "EUR 0.08". @param {string} cents @param {'de' | 'en'} lang */
export function money(cents, lang) {
	const s = unscaled(BigInt(cents), 2n, 2);
	return lang === 'de' ? `${s.replace('.', ',')} EUR` : `EUR ${s}`;
}

/**
 * The e-invoice @le-space/einvoice writes from: one line at the net, 19 % VAT, paid in full.
 * @param {InvoiceData} d
 * @returns {import('@le-space/einvoice').EInvoice}
 */
export function einvoiceOf(d) {
	const day = d.issuedAt.slice(0, 10);
	const s = d.seller;
	return {
		number: d.number,
		issueDate: day,
		deliveryDate: day,
		currency: 'EUR',
		taxMode: 'standard',
		note: WORDS.de.value(d),
		paid: { on: day, via: `${d.payment.amount} ${d.payment.asset} (${d.payment.networkName}, ${d.payment.network})`, reference: d.payment.transaction },
		seller: {
			name: s.name,
			address: `${s.street}\n${s.postcode} ${s.city}`,
			postcode: s.postcode,
			city: s.city,
			country: s.country,
			...(s.vatId ? { vatId: s.vatId } : {}),
			...(s.taxNumber ? { taxNumber: s.taxNumber } : {}),
			...(s.email ? { email: s.email } : {})
		},
		buyer: d.buyer,
		lines: [{ description: d.service.title, details: d.service.details, quantity: 1, unit: 'Stück', unitPrice: d.eur.net, vatRate: VAT_RATE }]
	};
}

/**
 * The invoice as files: the Factur-X PDF/A-3b and the XML it embeds. The same data gives the same bytes.
 *
 * @param {InvoiceData} d
 * @returns {Promise<{ pdf: Uint8Array, xml: string }>}
 */
export async function invoiceFiles(d) {
	const invoice = einvoiceOf(d);
	const problems = einvoiceProblems(invoice, { profile: 'en16931' });
	if (problems.length) throw new Error(`the invoice cannot be an e-invoice: ${problems.map((p) => `${p.code} (${p.rule})`).join(', ')}`);
	const totals = computeTotals(invoice.lines, 'standard');
	// The page and the XML add up from the same figures; the net was chosen for this gross.
	if (totals.net !== d.eur.net || totals.tax !== d.eur.vat || totals.gross !== d.eur.gross) throw new Error('the invoice does not add up to its amounts');
	const xml = facturxXml(invoice, { profile: 'en16931' });

	const lang = d.language === 'en' ? 'en' : 'de';
	const w = WORDS[lang];
	const { pdf, fonts } = await createPdfA();
	const page = pdf.addPage([595.28, 841.89]);
	const grey = rgb(0.35, 0.35, 0.35);
	const left = 56;
	const right = 539;
	const width = right - left;
	let y = 790;
	/** @param {string} text @param {{ face?: any, size?: number, color?: any, x?: number, max?: number, gap?: number }} [o] */
	const para = (text, { face = fonts.regular, size = 9.5, color, x = left, max = width, gap = 3.5 } = {}) => {
		for (const line of wrapText(text, face, size, max)) {
			face.draw(page, line, { x, y, size, ...(color ? { color } : {}) });
			y -= size + gap;
		}
	};
	/** @param {string} text @param {number} at @param {{ face?: any, size?: number }} [o] */
	const rightAt = (text, at, { face = fonts.regular, size = 9.5 } = {}) => face.draw(page, text, { x: at - face.width(text, size), y, size });
	const rule = () => {
		page.drawLine({ start: { x: left, y: y + 6 }, end: { x: right, y: y + 6 }, thickness: 0.5, color: rgb(0.7, 0.7, 0.7) });
	};

	// The seller, as a letterhead.
	const s = d.seller;
	para(s.name, { face: fonts.bold, size: 12, gap: 5 });
	para(`${s.street} · ${s.postcode} ${s.city} · ${s.country}`, { size: 8.5, color: grey });
	y -= 26;

	// The buyer, left; number and dates, right.
	const top = y;
	para(w.to, { size: 8, color: grey });
	para(d.buyer.name, { face: fonts.bold, max: 280 });
	for (const line of d.buyer.address.split('\n')) para(line, { max: 280 });
	if (!postalFromAddress(d.buyer.address).country) para(d.buyer.country, { max: 280 });
	const afterBuyer = y;
	y = top;
	const day = d.issuedAt.slice(0, 10);
	const shown = lang === 'de' ? deDate(day) : day;
	for (const [label, value] of [[w.number, d.number], [w.date, shown], [w.supplied, shown]]) {
		fonts.regular.draw(page, label, { x: 360, y, size: 8.5, color: grey });
		rightAt(value, right, { face: label === w.number ? fonts.bold : fonts.regular });
		y -= 14;
	}
	y = Math.min(afterBuyer, y) - 30;

	para(`${w.invoice} ${d.number}`, { face: fonts.bold, size: 15, gap: 8 });
	y -= 10;

	// The one line.
	fonts.regular.draw(page, w.service, { x: left, y, size: 8.5, color: grey });
	rightAt(w.quantity, 440, { size: 8.5 });
	rightAt(w.net, right, { size: 8.5 });
	y -= 14;
	rule();
	y -= 6;
	const lineTop = y;
	para(d.service.title, { face: fonts.bold, max: 320 });
	for (const detail of d.service.details) para(detail, { size: 8.5, color: grey, max: 320 });
	const lineEnd = y;
	y = lineTop;
	rightAt('1', 440);
	rightAt(money(d.eur.net, lang), right);
	y = lineEnd - 6;
	rule();
	y -= 8;

	// The totals.
	for (const [label, value, bold] of /** @type {[string, string, boolean][]} */ ([
		[w.net, money(d.eur.net, lang), false],
		[w.vat, money(d.eur.vat, lang), false],
		[w.gross, money(d.eur.gross, lang), true],
		[w.paid, money(d.eur.gross, lang), false],
		[w.due, money('0', lang), true]
	])) {
		const face = bold ? fonts.bold : fonts.regular;
		rightAt(label, 440, { face });
		rightAt(value, right, { face });
		y -= 15;
	}
	y -= 18;

	// How it was paid, and what that is in euros.
	para(w.payment, { face: fonts.bold, size: 10.5, gap: 6 });
	para(w.paidWith(d));
	para(d.payment.transaction, { face: fonts.mono, size: 8 });
	y -= 4;
	para(w.value(d));
	para(w.rounding, { size: 8.5, color: grey });
	y -= 14;
	para(w.einvoice, { size: 8.5, color: grey });

	// The foot: who the seller is, as a business letter says it.
	y = 74;
	rule();
	y -= 4;
	const foot = [
		s.name,
		`${s.street}, ${s.postcode} ${s.city}`,
		s.register,
		s.directors ? `${w.directors}: ${s.directors}` : '',
		s.vatId ? `${w.vatId}: ${s.vatId}` : '',
		s.taxNumber ? `${w.taxNumber}: ${s.taxNumber}` : '',
		s.email
	].filter(Boolean).join(' · ');
	para(foot, { size: 7.5, color: grey, gap: 3 });

	makeFacturX(pdf, { PDFName, PDFString, PDFHexString }, { xml, profile: facturxProfile(invoice), title: `${WORDS.de.invoice} ${d.number}`, date: new Date(d.issuedAt.replace(/\.\d{3}Z$/, 'Z')), producer: 'Eigenbeleg API (@le-space/einvoice, pdf-lib)' });
	pdf.setLanguage(lang === 'de' ? 'de-DE' : 'en');
	return { pdf: await pdf.save({ useObjectStreams: false }), xml };
}
