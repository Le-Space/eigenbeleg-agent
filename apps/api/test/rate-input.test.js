// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { BASE_SEPOLIA, BASE_SEPOLIA_USDC, createRateInput, euros, recordSale } from '../src/rate-input.js';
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
