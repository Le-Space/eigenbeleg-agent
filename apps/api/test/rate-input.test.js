// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { BASE_SEPOLIA, BASE_SEPOLIA_USDC, createRateInput, dayCache, euros, isTargetDay, lastBoughtRate, latestFixing, recordSale } from '../src/rate-input.js';
import { ledgerFrom, ledgerHtml, ledgerMessage } from '../src/hedera-ledger.js';
import { usdOf } from '../src/paywall.js';

// A throwaway key made up for the tests (no funds anywhere); the address is what it derives.
const KEY = `0x${'11'.repeat(32)}`;
const TX = `0x${'ab'.repeat(32)}`;
const SELLER = '0x3177FA489523ddF60f293898f7Ee5912576f3d9b';
/** An x402 client that is never asked: the stubbed services answer without a 402. */
const client = { register() {}, onBeforePaymentCreation() { return this; } };
const settlement = (/** @type {string} */ tx) => Buffer.from(JSON.stringify({ success: true, transaction: tx, network: BASE_SEPOLIA })).toString('base64');
const answer = (/** @type {number} */ status, /** @type {unknown} */ body, /** @type {string | null} */ tx) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...(tx ? { 'payment-response': settlement(tx) } : {}) } });

test('rate input: the first source that charges is the answer; one that charged nothing hands on to the next', async () => {
	const asked = [];
	const f = async (/** @type {any} */ req) => {
		const url = typeof req === 'string' ? req : req.url;
		asked.push(url);
		if (url.startsWith('https://api.stablecoingateways.com/')) return answer(503, { error: 'down' }, null);
		return answer(200, { base: 'EUR', date: '2026-12-04', rates: { USD: 1.0801 } }, TX);
	};
	const lines = [];
	const input = await createRateInput({ key: KEY, fetch: /** @type {any} */ (f), client, log: (l) => lines.push(l) });
	assert.equal(input.info.network, BASE_SEPOLIA);
	assert.match(input.info.wallet, /^0x[0-9a-fA-F]{40}$/);
	const got = await input.buy();
	assert.equal(asked.length, 2);
	assert.match(asked[0], /base=EUR&symbols=USD/);
	assert.equal(got?.source, 'finanz-seo');
	assert.equal(got?.rate, '1.0801');
	assert.equal(got?.date, '2026-12-04');
	assert.equal(got?.tx, TX);
	assert.equal(got?.explorer, `https://sepolia.basescan.org/tx/${TX}`);
	assert.match(lines.join('\n'), /stablecoingateways answered 503 without a settlement/);
});

test('rate input: a source that charged but names no rate is not followed by another payment', async () => {
	let calls = 0;
	const f = async () => (calls++, answer(200, { nonsense: true }, TX));
	const input = await createRateInput({ key: KEY, fetch: /** @type {any} */ (f), client, log: () => {} });
	const got = await input.buy();
	assert.equal(calls, 1);
	assert.equal(got?.rate, '');
	assert.equal(got?.tx, TX);
});

test('rate input: the day\'s cap stops buying; settings are checked', async () => {
	let calls = 0;
	const f = async () => (calls++, answer(200, { data: { rate_date: '2026-12-04', rates: { USD: 1.08 } }, receipt: { sig: 'x' } }, TX));
	const input = await createRateInput({ key: KEY, fetch: /** @type {any} */ (f), client, maxPerDay: 1, log: () => {} });
	assert.equal((await input.buy())?.signed, true);
	assert.equal(await input.buy(), null);
	assert.equal(calls, 1);
	await assert.rejects(createRateInput({ key: 'nope', client }), /TESTNET_EVM_KEY/);
	await assert.rejects(createRateInput({ key: KEY, sources: ['coingecko'], client }), /INPUT_RATE_SOURCES/);
	await assert.rejects(createRateInput({ key: KEY, maxUsd: 'a lot', client }), /INPUT_MAX_USD/);
});

test('a sale is booked with its value in euros, then the rate it bought as a cost on Base Sepolia', async () => {
	const written = [];
	const ledger = { record: async (/** @type {any} */ e) => (written.push(JSON.parse(ledgerMessage(e))), 'id') };
	const rate = { buy: async () => ({ rate: '1.08', date: '2026-12-04', source: 'stablecoingateways', network: BASE_SEPOLIA, tx: TX, asset: BASE_SEPOLIA_USDC, amount: '1000', payTo: SELLER }) };
	await recordSale(ledger, rate, { tx: '0.0.7162784@1796472000.000000001', asset: '0.0.0', amount: '100000000', counterparty: '0.0.5678', what: 'documents', usd: '0.1' });
	assert.equal(written.length, 2);
	assert.deepEqual(written[0].fx, { usdPerEur: '1.08', date: '2026-12-04', source: 'stablecoingateways', tx: TX });
	assert.equal(written[0].eur, '0.092593');
	assert.equal(written[1].kind, 'cost');
	assert.equal(written[1].network, BASE_SEPOLIA);
	assert.equal(written[1].tx, TX);
	// Without a rate the sale is booked all the same, without euros.
	const plain = [];
	await recordSale({ record: async (/** @type {any} */ e) => plain.push(e) }, { buy: async () => null }, { tx: 't', asset: '0.0.0', amount: '1', what: 'documents', usd: '0.1' });
	assert.equal(plain.length, 1);
	assert.equal(plain[0].eur, undefined);
	assert.throws(() => ledgerMessage({ kind: 'revenue', network: BASE_SEPOLIA, tx: TX, asset: BASE_SEPOLIA_USDC, amount: '1' }), /input bought elsewhere/);
	assert.equal(euros('0.1', '1.08'), '0.092593');
	assert.equal(usdOf('0.0.0', '200000000', '20'), '0.1');
	assert.equal(usdOf('0.0.429274', '100000'), '0.1');
	assert.equal(usdOf('0.0.0', '1', undefined), undefined);
});

test('the ledger lists inputs bought on Base Sepolia apart, and the sale in euros', () => {
	const AGENT = '0.0.1234';
	const sale = '0.0.7162784-1796472000-000000001';
	const message = (/** @type {number} */ seq, /** @type {any} */ body) => ({ payer_account_id: AGENT, sequence_number: seq, consensus_timestamp: `17964720${10 + seq}.000000001`, message: Buffer.from(JSON.stringify(body)).toString('base64') });
	const transactions = [{ transaction_id: sale, name: 'CRYPTOTRANSFER', result: 'SUCCESS', consensus_timestamp: '1796472003.000000001', charged_tx_fee: 1, transfers: [{ account: '0.0.5678', amount: -100000000 }, { account: AGENT, amount: 100000000 }] }];
	const messages = [
		message(1, JSON.parse(ledgerMessage({ kind: 'revenue', tx: sale, asset: '0.0.0', amount: '100000000', counterparty: '0.0.5678', what: 'documents', usd: '0.1', eur: '0.092593', fx: { usdPerEur: '1.08', date: '2026-12-04', source: 'stablecoingateways', tx: TX } }))),
		message(2, JSON.parse(ledgerMessage({ kind: 'cost', network: BASE_SEPOLIA, tx: TX, asset: BASE_SEPOLIA_USDC, amount: '1000', counterparty: SELLER, what: 'ECB EUR/USD of 2026-12-04 (stablecoingateways)' }))),
		// Somebody else's message names nothing.
		{ ...message(3, { v: 1, kind: 'cost', network: BASE_SEPOLIA, tx: TX, asset: BASE_SEPOLIA_USDC, amount: '999999' }), payer_account_id: '0.0.666' }
	];
	const l = ledgerFrom({ account: AGENT, network: 'hedera:testnet', transactions, messages });
	assert.equal(l.inputs.length, 1);
	assert.equal(l.inputs[0].amount, '0.001');
	assert.equal(l.inputs[0].asset, 'USDC (Base Sepolia)');
	assert.deepEqual(l.inputsSummary['USDC (Base Sepolia)'], { assetId: BASE_SEPOLIA_USDC, network: BASE_SEPOLIA, cost: '0.001', purchases: 1 });
	assert.equal(l.revenueEur, '0.092593');
	assert.equal(l.entries.find((e) => e.kind === 'revenue')?.fx?.usdPerEur, '1.08');
	assert.equal(l.counts.cost, 1);
	assert.equal(l.unconfirmed.length, 0);
	const html = ledgerHtml({ ...l, agent: AGENT, network: 'hedera:testnet', topic: '0.0.4321', hashscan: { account: 'https://hashscan.io/testnet/account/0.0.1234', topic: 'https://hashscan.io/testnet/topic/0.0.4321' }, source: 'test' });
	assert.match(html, /Inputs bought on another chain/);
	assert.match(html, new RegExp(`https://sepolia.basescan.org/tx/${TX}`));
	assert.match(html, /0\.1 USD = 0\.092593 EUR at 1\.08 USD\/EUR \(ECB, 2026-12-04\)/);
	assert.match(html, /not checked/);
});

// INPUT_RATE_CACHE=day (#135). Times in UTC; Frankfurt is UTC+1 in winter, UTC+2 in summer.
const TX2 = `0x${'cd'.repeat(32)}`;
const sale = (/** @type {string} */ id) => ({ tx: `0.0.7162784@${id}`, asset: '0.0.0', amount: '100000000', counterparty: '0.0.5678', what: 'documents', usd: '0.1' });
/** A rate service stub that charges a new transaction per call and answers the fixing it is given. */
function fakeService(/** @type {() => string} */ fixing) {
	const paid = [];
	const f = async () => {
		const tx = [TX, TX2, `0x${'ef'.repeat(32)}`][paid.length];
		paid.push(tx);
		return answer(200, { data: { rate_date: fixing(), rates: { USD: 1.08 + paid.length / 100 } }, receipt: { sig: 'x' } }, tx);
	};
	return { f, paid };
}
const books = () => {
	const written = [];
	// Sales as the topic would get them; costs as given (the stub client asks no amount).
	return { written, record: async (/** @type {any} */ e) => (written.push(e.kind === 'cost' ? e : JSON.parse(ledgerMessage(e))), 'id') };
};

test('the ECB fixing calendar: TARGET days, 16:15 Frankfurt time, winter and summer', () => {
	assert.equal(isTargetDay('2026-12-07'), true);
	assert.equal(isTargetDay('2026-12-05'), false); // a Saturday
	assert.equal(isTargetDay('2026-12-25'), false);
	assert.equal(isTargetDay('2027-03-26'), false); // Good Friday
	assert.equal(isTargetDay('2027-03-29'), false); // Easter Monday
	assert.equal(isTargetDay('2027-05-01'), false);
	assert.equal(latestFixing(new Date('2026-12-07T15:10:00Z')), '2026-12-04'); // Monday 16:10 CET: Friday's
	assert.equal(latestFixing(new Date('2026-12-07T15:20:00Z')), '2026-12-07');
	assert.equal(latestFixing(new Date('2026-12-06T12:00:00Z')), '2026-12-04'); // Sunday
	assert.equal(latestFixing(new Date('2027-03-29T16:00:00Z')), '2027-03-25'); // Easter Monday: Thursday's
	assert.equal(latestFixing(new Date('2026-07-01T14:10:00Z')), '2026-06-30'); // 16:10 CEST
	assert.equal(latestFixing(new Date('2026-07-01T14:20:00Z')), '2026-07-01');
	assert.equal(latestFixing(new Date('2026-12-28T23:30:00Z')), '2026-12-28'); // past midnight UTC+1, the 29th before 16:15
});

test('INPUT_RATE_CACHE=day: two sales on the same day, one purchase, both sales name its transaction', async () => {
	let now = new Date('2026-12-07T15:30:00Z');
	const service = fakeService(() => '2026-12-07');
	const input = dayCache(await createRateInput({ key: KEY, fetch: /** @type {any} */ (service.f), client, log: () => {} }), { now: () => now, log: () => {} });
	assert.equal(input.info.cache, 'day');
	const ledger = books();
	await recordSale(ledger, input, sale('1796662000.000000001'));
	now = new Date('2026-12-08T10:00:00Z'); // the next morning: the 8th's fixing is not out yet
	await recordSale(ledger, input, sale('1796724000.000000001'));
	assert.deepEqual(service.paid, [TX]);
	assert.deepEqual(ledger.written.map((e) => e.kind), ['revenue', 'cost', 'revenue']);
	assert.equal(ledger.written[0].fx.tx, TX);
	assert.equal(ledger.written[2].fx.tx, TX);
	assert.equal(ledger.written[2].fx.date, '2026-12-07');
	assert.equal(ledger.written[2].eur, ledger.written[0].eur);
	// Two sales at the same moment: still one purchase, one cost.
	const concurrent = dayCache(await createRateInput({ key: KEY, fetch: /** @type {any} */ (fakeService(() => '2026-12-07').f), client, log: () => {} }), { now: () => now, log: () => {} });
	const both = books();
	await Promise.all([recordSale(both, concurrent, sale('1')), recordSale(both, concurrent, sale('2'))]);
	assert.equal(both.written.filter((e) => e.kind === 'cost').length, 1);
	assert.equal(both.written.filter((e) => e.kind === 'revenue' && e.fx?.tx === TX).length, 2);
});

test('INPUT_RATE_CACHE=day: a sale after the next fixing is out buys again; a stale answer is not bought twice', async () => {
	let now = new Date('2026-12-07T15:30:00Z');
	let fixing = '2026-12-07';
	const service = fakeService(() => fixing);
	const input = dayCache(await createRateInput({ key: KEY, fetch: /** @type {any} */ (service.f), client, log: () => {} }), { now: () => now, log: () => {} });
	const ledger = books();
	await recordSale(ledger, input, sale('1'));
	now = new Date('2026-12-08T15:30:00Z'); // the 8th's fixing is out
	fixing = '2026-12-07'; // but the service still answers the 7th's
	await recordSale(ledger, input, sale('2'));
	await recordSale(ledger, input, sale('3'));
	assert.deepEqual(service.paid, [TX, TX2]);
	now = new Date('2026-12-09T15:30:00Z');
	fixing = '2026-12-09';
	await recordSale(ledger, input, sale('4'));
	assert.equal(service.paid.length, 3);
	assert.deepEqual(ledger.written.filter((e) => e.kind === 'cost').map((e) => e.tx), service.paid);
	assert.equal(ledger.written.at(-2).fx.date, '2026-12-09');
	// A purchase that names no rate is not kept: the next sale tries again.
	let calls = 0;
	const broken = dayCache(await createRateInput({ key: KEY, fetch: /** @type {any} */ (async () => (calls++, answer(200, { nonsense: true }, TX))), client, log: () => {} }), { now: () => now, log: () => {} });
	await broken.buy();
	await broken.buy();
	assert.equal(calls, 2);
});

test('INPUT_RATE_CACHE=day: after a restart the rate is read from the ledger, nothing is bought until the next fixing', async () => {
	const AGENT = '0.0.1234';
	const id = '0.0.7162784-1796662200-000000001';
	const message = (/** @type {number} */ seq, /** @type {any} */ body) => ({ payer_account_id: AGENT, sequence_number: seq, consensus_timestamp: `17966622${10 + seq}.000000001`, message: Buffer.from(JSON.stringify(body)).toString('base64') });
	const transactions = [{ transaction_id: id, name: 'CRYPTOTRANSFER', result: 'SUCCESS', consensus_timestamp: '1796662200.000000001', charged_tx_fee: 1, transfers: [{ account: '0.0.5678', amount: -100000000 }, { account: AGENT, amount: 100000000 }] }];
	const messages = [
		message(1, JSON.parse(ledgerMessage({ kind: 'revenue', tx: id, asset: '0.0.0', amount: '100000000', counterparty: '0.0.5678', what: 'documents', usd: '0.1', eur: '0.092507', fx: { usdPerEur: '1.081', date: '2026-12-07', source: 'stablecoingateways', tx: TX } }))),
		message(2, JSON.parse(ledgerMessage({ kind: 'cost', network: BASE_SEPOLIA, tx: TX, asset: BASE_SEPOLIA_USDC, amount: '1000', counterparty: SELLER, what: 'ECB EUR/USD of 2026-12-07 (stablecoingateways)' })))
	];
	const read = ledgerFrom({ account: AGENT, network: 'hedera:testnet', transactions, messages });
	const found = lastBoughtRate(read);
	assert.equal(found?.fx.tx, TX);
	assert.equal(found?.fx.rate, '1.081');
	assert.equal(found?.fx.payTo, SELLER);
	assert.equal(lastBoughtRate({ entries: read.entries, inputs: [] }), null); // a sale's fx alone is no purchase

	let now = new Date('2026-12-08T09:00:00Z');
	const service = fakeService(() => '2026-12-08');
	let reads = 0;
	const input = dayCache(await createRateInput({ key: KEY, fetch: /** @type {any} */ (service.f), client, log: () => {} }), { now: () => now, recall: async () => (reads++, read), log: () => {} });
	const ledger = books();
	await recordSale(ledger, input, sale('5'));
	await recordSale(ledger, input, sale('6'));
	assert.equal(reads, 1);
	assert.deepEqual(service.paid, []);
	assert.deepEqual(ledger.written.map((e) => e.kind), ['revenue', 'revenue']);
	assert.deepEqual(ledger.written[0].fx, { usdPerEur: '1.081', date: '2026-12-07', source: 'stablecoingateways', tx: TX });
	now = new Date('2026-12-08T15:30:00Z');
	await recordSale(ledger, input, sale('7'));
	assert.deepEqual(service.paid, [TX]);
	// A ledger that cannot be read: the rate is bought.
	const lines = [];
	const unread = dayCache(await createRateInput({ key: KEY, fetch: /** @type {any} */ (fakeService(() => '2026-12-08').f), client, log: () => {} }), { now: () => now, recall: async () => { throw new Error('mirror down'); }, log: (l) => lines.push(l) });
	assert.equal((await unread.buy())?.tx, TX);
	assert.match(lines.join('\n'), /could not be read for the last rate/);
});

test('INPUT_RATE_CACHE=sale (the default): a purchase per sale, as before', async () => {
	const service = fakeService(() => '2026-12-07');
	const input = await createRateInput({ key: KEY, fetch: /** @type {any} */ (service.f), client, log: () => {}, now: () => new Date('2026-12-07T15:30:00Z') });
	const ledger = books();
	await recordSale(ledger, input, sale('1'));
	await recordSale(ledger, input, sale('2'));
	assert.deepEqual(service.paid, [TX, TX2]);
	assert.deepEqual(ledger.written.map((e) => e.kind), ['revenue', 'cost', 'revenue', 'cost']);
	assert.equal(ledger.written[2].fx.tx, TX2);
});

test('the ledger says how many sales use a rate bought once', () => {
	const AGENT = '0.0.1234';
	const ids = ['0.0.7162784-1796662200-000000001', '0.0.7162784-1796662300-000000001'];
	const message = (/** @type {number} */ seq, /** @type {any} */ body) => ({ payer_account_id: AGENT, sequence_number: seq, consensus_timestamp: `17966624${10 + seq}.000000001`, message: Buffer.from(JSON.stringify(body)).toString('base64') });
	const transactions = ids.map((id, i) => ({ transaction_id: id, name: 'CRYPTOTRANSFER', result: 'SUCCESS', consensus_timestamp: `17966622${i}0.000000001`, charged_tx_fee: 1, transfers: [{ account: '0.0.5678', amount: -100000000 }, { account: AGENT, amount: 100000000 }] }));
	const fx = { usdPerEur: '1.08', date: '2026-12-07', source: 'stablecoingateways', tx: TX };
	const messages = [
		message(1, JSON.parse(ledgerMessage({ kind: 'revenue', tx: ids[0], asset: '0.0.0', amount: '100000000', what: 'documents', usd: '0.1', eur: '0.092593', fx }))),
		message(2, JSON.parse(ledgerMessage({ kind: 'cost', network: BASE_SEPOLIA, tx: TX, asset: BASE_SEPOLIA_USDC, amount: '1000', counterparty: SELLER, what: 'ECB EUR/USD of 2026-12-07 (stablecoingateways)' }))),
		message(3, JSON.parse(ledgerMessage({ kind: 'revenue', tx: ids[1], asset: '0.0.0', amount: '100000000', what: 'documents', usd: '0.1', eur: '0.092593', fx })))
	];
	const l = ledgerFrom({ account: AGENT, network: 'hedera:testnet', transactions, messages });
	assert.equal(l.inputs[0].usedBy, 2);
	assert.equal(l.inputsSummary['USDC (Base Sepolia)'].purchases, 1);
	const html = ledgerHtml({ ...l, agent: AGENT, network: 'hedera:testnet', topic: '0.0.4321', hashscan: { account: 'a', topic: 't' }, source: 'test' });
	assert.match(html, /rate bought on 2026-12-0\d, used by 2 sales/);
});
