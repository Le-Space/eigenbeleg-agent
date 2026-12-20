// SPDX-License-Identifier: AGPL-3.0-or-later
// What a purchase of Aleph credits is worth, per way of paying, and the check
// that keeps an amount that cannot be right off the documents (#64). The
// account, the hashes and every amount are made up; the rows have the shape
// of Aleph's credit history (amount with the bonus, bonus_amount, price in
// the payment token per credit paid for, token, chain, provider, tx_hash).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { fixedRates } from '@le-space/eigenbeleg';
import { toChecksumAddress } from '@le-space/chains/evm-address';
import { generate, parseRequest } from '../src/index.js';
import { PLAUSIBLE_FACTOR, checkAlephPurchases } from '../src/plausibility.js';

const ACCOUNT = `0x${'e5'.repeat(20)}`;
const hash = (/** @type {string} */ b) => `0x${b.repeat(32)}`;
const payer = { name: 'Wolkenfabrik Hosting GmbH', address: 'Musterstraße 1\n12345 Beispielstadt' };

// The list price is 0.000001 USD per credit. 0.8 EUR per USD; ALEPH at 0.016 EUR, ETH at 2,000 EUR.
const RATES = fixedRates({ USD: '0.8', ALEPH: '0.016', ETH: '2000' });

const ROWS = [
	// ALEPH through Aleph's payment contract: 1,000,000 credits paid for at 0.00005 ALEPH each = 50 ALEPH,
	// plus 20 % bonus. 50 × 0.016 = 0.80 EUR, what the credits cost at the list price: plausible.
	{ at: '2026-08-03T10:00:00.000Z', amount: 1_200_000, bonus_amount: 200_000, price: '0.00005', token: 'ALEPH', chain: 'ethereum', provider: 'WALLET', payment_method: 'token_transfer', tx_hash: hash('a1') },
	// The earlier form of a row: a `price` that is no ALEPH per credit (a token transfer of a few dozen ALEPH
	// bought these). Taken as such it says some 1.2 million ALEPH, about 19,000 EUR for credits worth 3.20 EUR.
	{ at: '2026-08-05T10:00:00.000Z', amount: 4_000_000, bonus_amount: 60, price: '0.3', token: 'ALEPH', chain: 'ethereum', provider: 'WALLET', payment_method: 'token_transfer', tx_hash: hash('b2') },
	// USDC: the price is dollars per credit, the list price. 5,000,000 credits = 5 USD = 4.00 EUR.
	{ at: '2026-08-07T10:00:00.000Z', amount: 5_000_000, price: '0.000001', token: 'USDC', chain: 'ethereum', provider: 'WALLET', payment_method: 'token_transfer', tx_hash: hash('c3') },
	// ETH: ETH per credit. 2,000,000 credits = 0.0008 ETH; since chains 0.17.1 the ETH paid, at its rate: 0.0008 × 2,000 EUR = 1.60 EUR.
	{ at: '2026-08-09T10:00:00.000Z', amount: 2_000_000, price: '0.0000000004', token: 'ETH', chain: 'ethereum', provider: 'WALLET', payment_method: 'token_transfer', tx_hash: hash('d4') },
	// A purchase without a token and without a transaction (as a card payment would be): dollars at the price.
	{ at: '2026-08-11T10:00:00.000Z', amount: 3_000_000, price: '0.000001', token: null, chain: null, provider: 'STRIPE', payment_method: 'card', tx_hash: null },
	// Consumption after the implausible purchase: valued at what a credit cost, never at that row's price.
	{ at: '2026-08-06T01:00:00.000Z', amount: -1_000_000, payment_method: 'credit_expense', origin_ref: 'storage', expense_count: 1, expense_size_mib: 10 }
];
const BALANCE = ROWS.reduce((n, r) => n + r.amount, 0);

const json = (/** @type {unknown} */ body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
/** Aleph's API: balance, credit history with its filters and pages, summary. */
const fetch = /** @type {typeof globalThis.fetch} */ (
	async (/** @type {any} */ input) => {
		const url = new URL(String(input));
		if (url.origin !== 'https://api2.aleph.im') return json({}, 404);
		const m = /^\/api\/v0\/addresses\/(0x[0-9a-fA-F]{40})\/(balance|credit_history)(\/summary)?$/.exec(url.pathname);
		if (!m || m[1] !== toChecksumAddress(ACCOUNT)) return json({}, 404);
		if (m[2] === 'balance') return json({ credit_balance: BALANCE });
		const q = url.searchParams;
		const from = q.has('startDate') ? Number(q.get('startDate')) * 1000 : -Infinity;
		const to = q.has('endDate') ? Number(q.get('endDate')) * 1000 : Infinity;
		const rows = ROWS.filter((r) => Date.parse(r.at) >= from && Date.parse(r.at) <= to)
			.filter((r) => q.get('direction') !== 'incoming' || r.amount > 0)
			.sort((a, b) => b.at.localeCompare(a.at));
		if (m[3]) return json({ total_amount: rows.reduce((n, r) => n + r.amount, 0), entry_count: rows.length });
		const per = Number(q.get('pagination') ?? 100);
		const page = Number(q.get('page') ?? 1);
		return json({ pagination_total: rows.length, credit_history: rows.slice((page - 1) * per, page * per).map(({ at, ...r }) => ({ message_timestamp: at, ...r })) });
	}
);

const run = async () =>
	generate(parseRequest({ chain: 'aleph', addresses: [ACCOUNT], period: { month: '2026-08' }, format: 'csv', document: 'beide', includeKinds: ['swap'], payer }, { today: '2026-11-06' }), {
		fetch,
		rates: RATES,
		now: () => new Date('2026-11-06T12:00:00Z')
	});

/** The payment line of a purchase in the CSV, by its hash; the card purchase has none. */
const paymentLine = (/** @type {string} */ csv, /** @type {string} */ h) => csv.split('\r\n').find((l) => l.includes(h) && !l.includes('ALEPH-CREDIT'));

test('Aleph purchases, per way of paying: ALEPH and ETH at their rate, USDC and a card in dollars (#64)', async () => {
	const out = await run();
	const csv = /** @type {string} */ (out.csv);
	// 50 ALEPH, never the 50 taken for dollars.
	assert.match(paymentLine(csv, hash('a1')) ?? '', /;ALEPH;.*;-50;0,016;-0,8;/);
	assert.match(paymentLine(csv, hash('c3')) ?? '', /;USD;.*;-5;0,8;-4;/);
	assert.match(paymentLine(csv, hash('d4')) ?? '', /;ETH;native;-0,0008;2000;-1,6;/);
	const card = csv.split('\r\n').find((l) => l.includes('Kauf von 3.000.000 Credits') || l.includes('Kauf von 3,000,000 Credits') || l.includes('Kauf von 3000000 Credits'));
	assert.match(card ?? '', /;USD;.*;-3;0,8;-2,4;/, card);
});

test('a purchase whose token amount cannot be right is booked at the list price, said so, and named in the summary (#64)', async () => {
	const out = await run();
	const csv = /** @type {string} */ (out.csv);
	const line = paymentLine(csv, hash('b2')) ?? '';
	// 4,000,000 credits at what a credit cost (the bonus of 60 makes it a hair cheaper) ≈ 4 USD = 3.20 EUR.
	assert.match(line, /;USD;.*;-3,99994;0,8;-3,199952;/, line);
	assert.match(line, /fester Testkurs \(USD\) – nach Alephs Listenpreis bewertet: Alephs Kaufzeile ergäbe 1199982 ALEPH, unplausibel, bitte mit der Transaktion prüfen;/);
	assert.ok(!csv.split('\r\n').some((l) => /;ALEPH;native;-1199982;/.test(l)), 'the token amount of the row is booked on no line');
	assert.equal(out.summary.priceChecks.length, 1);
	const [c] = out.summary.priceChecks;
	assert.deepEqual([c.hash, c.asset, c.amount, c.action, c.currency, c.expected], [hash('b2'), 'ALEPH', '-1199982', 'list-price', 'EUR', '-3.199952']);
	assert.ok(Number(c.ratio) > 1000, c.ratio);
	// What the documents add up to: 0.80 + 3.20 + 4.00 + 1.60 + 2.40 for the purchases, 0.80 for the consumption.
	assert.deepEqual(out.summary.quantities.ALEPH, '50');
});

test('the consumption after an implausible purchase is valued at what a credit cost, not at that row’s price (#64)', async () => {
	const out = await run();
	const usage = /** @type {string} */ (out.csv).split('\r\n').find((l) => l.includes('Verbrauch (aus Guthaben abgerechnet)')) ?? '';
	// 1,000,000 credits × 0.00000099998… USD × 0.8 = 0.80 EUR, the list price less the bonus.
	assert.match(usage, /;-1000000;0,000000799988;-0,799988;Aleph Kaufpreis 0\.000000999985 USD je Credit/, usage);
});

test('the check: a payment within the factor stays as it is, one beyond it either way is replaced', async () => {
	const credits = (/** @type {string} */ h) => ({ chain: 'aleph', type: 'received', kind: 'transfer', hash: h, asset: 'ALEPH-CREDIT', amount: '1000000', unitPrice: { currency: 'USD', amount: '0.000001', source: 'purchase' } });
	const paid = (/** @type {string} */ h, /** @type {string} */ value) =>
		/** @type {any} */ ({
			id: `aleph:x:purchase:${h}`,
			schema: 'le-space.ledger/1',
			chain: 'aleph',
			network: 'mainnet',
			account: ACCOUNT,
			hash: h,
			height: 0,
			time: '2026-08-03T10:00:00.000Z',
			date: '2026-08-03',
			type: 'sent',
			kind: 'swap',
			asset: 'ALEPH',
			contract: 'native',
			decimals: 18,
			amount: '-50',
			success: true,
			priceAs: 'ALEPH',
			eur: { value, rate: '0', source: 'test' }
		});
	// The credits are worth 0.80 EUR: 4.00 EUR (5 ×) stays, 4.01 does not; 0.16 (1/5) stays, 0.159 does not.
	const cases = [['-4', true], ['-4.01', false], ['-0.16', true], ['-0.159', false]];
	for (const [value, kept] of cases) {
		const h = hash(String(cases.findIndex((c) => c[0] === value) + 1).repeat(2));
		const { entries, checks } = await checkAlephPurchases(/** @type {any} */ ([credits(h), paid(h, String(value))]), RATES);
		assert.equal(checks.length, kept ? 0 : 1, String(value));
		assert.equal(entries[1].asset, kept ? 'ALEPH' : 'USD', String(value));
		if (!kept) assert.deepEqual([entries[1].amount, entries[1].eur?.value], ['-1', '-0.8']);
	}
	assert.equal(PLAUSIBLE_FACTOR, 5);
	// Not Aleph, not a token, or no credits beside it: nothing to check.
	const other = { ...paid(hash('99'), '-1000'), chain: 'ethereum' };
	assert.deepEqual((await checkAlephPurchases([other], RATES)).checks, []);
});
