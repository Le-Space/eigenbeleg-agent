// SPDX-License-Identifier: AGPL-3.0-or-later
// An invoice for every paid request (#124): in the answer, free to fetch again, as an e-invoice.
// Every name, address, id and hash here is made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { paymentMiddleware, x402ResourceServer } from '@x402/express';
import { ExactNearScheme } from '@x402/near/exact/server';
import { ExactEvmScheme } from '@x402/evm/exact/server';
import { ExactHederaScheme } from '@x402/hedera/exact/server';
import { fixedRates } from '@le-space/eigenbeleg';
import { einvoiceProblems, readFacturXml } from '@le-space/einvoice';
import { pdfaStructure } from '@le-space/pdf/testing/pdfa-structure';
import { unzipSync } from 'fflate';

import { createApp } from '../src/app.js';
import { USDFC, toUnits } from '../src/paywall.js';
import { createStore } from '../src/subscriptions.js';
import { PAID_IN, createInvoiceStore, createInvoices, sellerFromEnv } from '../src/invoices.js';
import { buyerOf, einvoiceOf, eurAmounts, invoiceFiles } from '../src/invoice-document.js';
import { recordedNear } from '../../agent/src/recorded.js';

const raw = JSON.parse(await readFile(new URL('../../../packages/pipeline/test/fixtures/relay-aurora-2026-11-01.json', import.meta.url), 'utf8'));
const NOW = '2026-11-06T10:00:00.000Z';
const deps = { fetch: recordedNear(raw), rates: fixedRates({ NEAR: '2' }), now: () => new Date(NOW) };
const job = {
	chain: 'near',
	network: 'mainnet',
	addresses: ['relay.aurora'],
	period: { from: '2026-11-01', to: '2026-11-01' },
	payer: { name: 'Wolkenfabrik Hosting GmbH', address: 'Musterstraße 1\n12345 Beispielstadt' },
	number: 'EB-2026-042',
	includeKinds: ['fee', 'storage'],
	format: 'json'
};
/** The seller on the test invoices: made up, as .env.example has it. */
const sellerEnv = {
	INVOICE_SELLER_NAME: 'Beispiel Belege UG (haftungsbeschränkt)',
	INVOICE_SELLER_STREET: 'Beispielweg 2',
	INVOICE_SELLER_POSTCODE: '54321',
	INVOICE_SELLER_CITY: 'Musterhausen',
	INVOICE_SELLER_COUNTRY: 'de',
	INVOICE_SELLER_VAT_ID: 'DE123456789',
	INVOICE_SELLER_REGISTER: 'Amtsgericht Musterhausen, HRB 00000',
	INVOICE_SELLER_DIRECTORS: 'Erika Musterfrau',
	INVOICE_SELLER_EMAIL: 'rechnung@example.org'
};
const { seller } = sellerFromEnv(sellerEnv);
const rates = fixedRates({ USDC: '0.8512', USDFC: '0.86' });
const KEY = 'a made-up invoice key';

/** @param {import('node:test').TestContext} t */
async function tempDir(t) {
	const dir = await mkdtemp(join(tmpdir(), 'eigenbeleg-invoices-'));
	t.after(() => rm(dir, { recursive: true, force: true }));
	return dir;
}

/** @param {import('express').Express} app */
async function serve(app) {
	const server = app.listen(0, '127.0.0.1');
	await new Promise((r) => server.once('listening', r));
	const { port } = /** @type {any} */ (server.address());
	return { base: `http://127.0.0.1:${port}`, close: () => server.close() };
}

/** The transaction each network's made-up settlement names. */
const TX = {
	'near:mainnet': '7tk9WJvvxJyDDzKSSyEoKbFPo5rAUxZRBiGFzKwkGHbd',
	'eip155:8453': `0x${'ab'.repeat(32)}`,
	'eip155:314': `0x${'cd'.repeat(32)}`,
	'hedera:mainnet': '0.0.10571514@1796472000.000000001'
};
const NETWORKS = Object.keys(TX);

/**
 * The x402 paywall with every mainnet network kind, settled by a facilitator that moves nothing: each
 * settlement names a new transaction, the first per network the one in TX.
 * @param {{ settle?: (network: string) => object | null, routes?: string[] }} [o]
 */
function paywall({ settle = () => null, routes = ['POST /eigenbeleg'] } = {}) {
	/** @type {Record<string, number>} */
	const count = {};
	const settled = [];
	const facilitator = {
		verify: async () => ({ isValid: true, payer: 'payer.example' }),
		settle: async (/** @type {any} */ _p, /** @type {any} */ r) => {
			const failed = settle(r.network);
			if (failed) return failed;
			const n = (count[r.network] = (count[r.network] ?? 0) + 1);
			const transaction = n === 1 ? TX[r.network] : r.network === 'hedera:mainnet' ? `0.0.10571514@179647200${n}.000000001` : `${TX[r.network].slice(0, -2)}${String(n).padStart(2, '0')}`;
			settled.push({ network: r.network, transaction });
			return { success: true, transaction, network: r.network, payer: 'payer.example' };
		},
		getSupported: async () => ({ kinds: NETWORKS.map((network) => ({ x402Version: 2, scheme: 'exact', network, ...(network === 'hedera:mainnet' ? { extra: { feePayer: '0.0.10571514' } } : {}) })), extensions: [], signers: { 'hedera:*': ['0.0.10571514'] } })
	};
	const filecoin = new ExactEvmScheme();
	filecoin.registerMoneyParser(async (amount, n) => (n === 'eip155:314' ? { amount: toUnits(String(amount), USDFC.decimals), asset: USDFC.address, extra: { name: USDFC.name, version: USDFC.version } } : null));
	const server = new x402ResourceServer(/** @type {any} */ (facilitator))
		.register('near:mainnet', new ExactNearScheme())
		.register('eip155:8453', new ExactEvmScheme())
		.register('eip155:314', filecoin)
		.register('hedera:mainnet', new ExactHederaScheme());
	const payTo = { 'near:mainnet': 'eigenbeleg.example.near', 'eip155:8453': `0x${'11'.repeat(20)}`, 'eip155:314': `0x${'11'.repeat(20)}`, 'hedera:mainnet': '0.0.1234' };
	const accepts = NETWORKS.map((network) => ({ scheme: 'exact', price: '$0.105', network, payTo: payTo[network], maxTimeoutSeconds: 300 }));
	const middleware = paymentMiddleware(/** @type {any} */ (Object.fromEntries(routes.map((r) => [r, { accepts, description: 'Eigenbeleg' }]))), server);
	return { middleware, settled };
}

const post = (base, body, headers = {}, path = '/eigenbeleg') => globalThis.fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
/** Pays a request on `network`: the 402, then the same request with the payment. */
async function pay(base, body, network, path = '/eigenbeleg') {
	const unpaid = await post(base, body, {}, path);
	assert.equal(unpaid.status, 402);
	const required = JSON.parse(Buffer.from(unpaid.headers.get('payment-required') ?? '', 'base64').toString());
	const accepted = required.accepts.find((a) => a.network === network);
	assert.ok(accepted, `the 402 offers ${network}`);
	const payload = { x402Version: 2, resource: required.resource, accepted, payload: { signed: 'AAAA' } };
	return post(base, body, { 'PAYMENT-SIGNATURE': Buffer.from(JSON.stringify(payload)).toString('base64') }, path);
}

/** What a Factur-X PDF/A-3b shows of itself. @param {Uint8Array} pdf */
function assertFacturX(pdf) {
	const text = Buffer.from(pdf).toString('latin1');
	assert.equal(text.slice(0, 5), '%PDF-');
	assert.match(text, /<fx:ConformanceLevel>EN 16931<\/fx:ConformanceLevel>/);
	assert.match(text, /<fx:DocumentFileName>factur-x\.xml<\/fx:DocumentFileName>/);
	assert.match(text, /\/AFRelationship\s*\/Alternative/);
	assert.match(text, /\/OutputIntents/);
	// PDF/A-3b by its own account: the id in the XMP, every font embedded and none of the standard ones, an sRGB
	// output intent, a document id, the info dictionary and the XMP naming the same title. veraPDF checks the rest in CI.
	const s = pdfaStructure(pdf);
	assert.deepEqual(s.pdfaid, { part: '3', conformance: 'B' });
	assert.ok(s.embeddedFonts > 0);
	assert.deepEqual(s.standardFonts, []);
	assert.ok(s.outputIntent);
	assert.match(String(s.id), /^[0-9a-f]{32}$/);
	assert.match(String(s.xmp.title), /^Rechnung EBA-\d{4}-\d{6}$/);
	assert.equal(s.info.Title, s.xmp.title);
	assert.doesNotMatch(text, /\/Encrypt/);
}

test('the amounts: the euro value of the tokens at the day\'s rate, and a net in whole cents whose gross is nearest to it', () => {
	// 0.105 USDC at 0.8512: 8.9376 cents; 7 + 1 = 8 is nearer than 8 + 2 = 10.
	assert.deepEqual(eurAmounts('105000', 6, '0.8512'), { exact: '0.089376', net: '7', vat: '1', gross: '8' });
	// 18 decimals (USDFC), the same price.
	assert.deepEqual(eurAmounts('105000000000000000', 18, '0.8512'), { exact: '0.089376', net: '7', vat: '1', gross: '8' });
	assert.deepEqual(eurAmounts('1100000', 6, '0.85123456'), { exact: '0.936358', net: '79', vat: '15', gross: '94' });
	assert.deepEqual(eurAmounts('119000000', 6, '1'), { exact: '119.00', net: '10000', vat: '1900', gross: '11900' });
	// Below half a cent: 0.00, said as it is.
	assert.deepEqual(eurAmounts('5000', 6, '0.85'), { exact: '0.00425', net: '0', vat: '0', gross: '0' });
	// The gross never strays more than a cent from the value, whatever the amount.
	for (let units = 0; units <= 3_000_000; units += 12_345) {
		const a = eurAmounts(String(units), 6, '0.9137');
		assert.ok(Math.abs(Number(a.gross) - Number(a.exact) * 100) <= 1, `${units}: ${JSON.stringify(a)}`);
		assert.equal(Number(a.vat), Math.round(Number(a.net) * 0.19));
	}
	assert.throws(() => eurAmounts('1.5', 6, '1'), /whole number/);
});

test('the seller comes from the settings and nothing is made up: what is missing is named', () => {
	assert.deepEqual(sellerFromEnv(sellerEnv).problems, []);
	assert.equal(seller.country, 'DE');
	const { problems } = sellerFromEnv({ INVOICE_SELLER_NAME: 'Beispiel Belege UG (haftungsbeschränkt)' });
	assert.deepEqual(problems.map((p) => p.split(/[ :]/)[0]), ['INVOICE_SELLER_STREET', 'INVOICE_SELLER_POSTCODE', 'INVOICE_SELLER_CITY', 'INVOICE_SELLER_COUNTRY', 'INVOICE_SELLER_VAT_ID']);
	// A tax number serves where there is no VAT ID.
	assert.deepEqual(sellerFromEnv({ ...sellerEnv, INVOICE_SELLER_VAT_ID: '', INVOICE_SELLER_TAX_NUMBER: '12/345/67890' }).problems, []);
});

test('the buyer: name and address as sent, post code and town where the address gives them, DE unless a country is named', () => {
	assert.deepEqual(buyerOf({ name: ' Wolkenfabrik Hosting GmbH ', address: 'Musterstraße 1, 12345 Beispielstadt' }), { name: 'Wolkenfabrik Hosting GmbH', address: 'Musterstraße 1\n12345 Beispielstadt', postcode: '12345', city: 'Beispielstadt', country: 'DE' });
	assert.equal(buyerOf({ name: 'Muster Handels GmbH', address: 'Beispielgasse 3\n1010 Musterdorf\nÖsterreich' }).country, 'AT');
	assert.equal(buyerOf({ name: 'Muster Handels GmbH', address: 'Beispielgasse 3\n1010 Musterdorf' }, 'AT').country, 'AT');
	assert.deepEqual(buyerOf({ name: 'Example Trading Ltd', address: '1 Example Street' }, 'IE'), { name: 'Example Trading Ltd', address: '1 Example Street', country: 'IE' });
});

test('the invoice is an e-invoice: EN 16931 XML that passes the package\'s checks, in a Factur-X PDF/A-3b; the same data, the same bytes', async () => {
	const data = {
		number: 'EBA-2026-000001',
		issuedAt: NOW,
		seller,
		buyer: buyerOf(job.payer),
		service: { title: 'Eigenbeleg API: Kontoauszug', details: ['near mainnet, Zeitraum 2026-11-01 bis 2026-11-01', '1 Blockchain-Adresse'] },
		payment: { network: 'eip155:8453', networkName: 'Base', transaction: TX['eip155:8453'], asset: 'USDC', amount: '0.105' },
		rate: { rate: '0.8512', source: 'fester Testkurs (USDC)', date: '2026-11-06' },
		eur: eurAmounts('105000', 6, '0.8512')
	};
	assert.deepEqual(einvoiceProblems(einvoiceOf(data), { profile: 'en16931' }), []);
	const { pdf, xml } = await invoiceFiles(data);
	assertFacturX(pdf);
	assert.equal(await readFacturXml(pdf), xml);
	for (const part of [
		'<ram:ID>urn:cen.eu:en16931:2017</ram:ID>',
		'<ram:ID>EBA-2026-000001</ram:ID>',
		'<ram:TypeCode>380</ram:TypeCode>',
		'<ram:Name>Beispiel Belege UG (haftungsbeschränkt)</ram:Name>',
		'<ram:ID schemeID="VA">DE123456789</ram:ID>',
		'<ram:Name>Wolkenfabrik Hosting GmbH</ram:Name>',
		'<ram:CountryID>DE</ram:CountryID>',
		'<ram:RateApplicablePercent>19</ram:RateApplicablePercent>',
		'<ram:TaxBasisTotalAmount>0.07</ram:TaxBasisTotalAmount>',
		'<ram:TaxTotalAmount currencyID="EUR">0.01</ram:TaxTotalAmount>',
		'<ram:GrandTotalAmount>0.08</ram:GrandTotalAmount>',
		'<ram:TotalPrepaidAmount>0.08</ram:TotalPrepaidAmount>',
		'<ram:DuePayableAmount>0.00</ram:DuePayableAmount>',
		TX['eip155:8453'],
		'0.105 USDC × 0.8512 EUR je USDC = 0,089376 EUR. Kursquelle: fester Testkurs (USDC).'
	]) assert.ok(xml.includes(part), part);
	const again = await invoiceFiles(data);
	assert.deepEqual(Buffer.from(again.pdf), Buffer.from(pdf));
	// An English page; the XML stays what it is.
	const en = await invoiceFiles({ ...data, language: 'en' });
	assertFacturX(en.pdf);
	assert.equal(en.xml, xml);
	// Amounts that do not add up from their net are refused, not written.
	await assert.rejects(invoiceFiles({ ...data, eur: { ...data.eur, gross: '9' } }), /does not add up/);
});

test('the numbers: consecutive per year, across restarts, under concurrent payments and with a second instance; a failed invoice takes none', async (t) => {
	const dir = await tempDir(t);
	const files = { pdf: new Uint8Array([1, 2, 3]), xml: '<x/>' };
	const make = (/** @type {string[]} */ seen) => async (/** @type {string} */ number) => (seen.push(number), { ...files, record: { number, buyer: { name: 'Wolkenfabrik Hosting GmbH' } } });
	const a = createInvoiceStore({ dir, key: KEY });
	const seen = [];
	const first = await a.issue({ year: 2026, transaction: 'tx-000001', keyHash: 'aa' }, make(seen));
	assert.equal(first.number, 'EBA-2026-000001');
	// A failure while the invoice is made: no file, no number used.
	await assert.rejects(a.issue({ year: 2026, transaction: 'tx-failed', keyHash: 'aa' }, async () => Promise.reject(new Error('no font'))), /no font/);
	assert.equal((await a.issue({ year: 2026, transaction: 'tx-000002', keyHash: 'aa' }, make(seen))).number, 'EBA-2026-000002');
	// Two instances on one volume, twelve payments at once: every number once, none left out.
	const b = createInvoiceStore({ dir, key: KEY });
	const many = await Promise.all(Array.from({ length: 12 }, (_, i) => (i % 2 ? a : b).issue({ year: 2026, transaction: `tx-many-${i}`, keyHash: 'aa' }, make(seen))));
	assert.deepEqual(many.map((m) => m.number).sort(), Array.from({ length: 12 }, (_, i) => `EBA-2026-${String(i + 3).padStart(6, '0')}`));
	// After a restart the count goes on; a new year starts at 1.
	const c = createInvoiceStore({ dir, key: KEY });
	assert.equal((await c.issue({ year: 2026, transaction: 'tx-after-restart', keyHash: 'aa' }, make(seen))).number, 'EBA-2026-000015');
	assert.equal((await c.issue({ year: 2027, transaction: 'tx-new-year', keyHash: 'aa' }, make(seen))).number, 'EBA-2027-000001');
	assert.equal(await c.count(), 16);
	// Sealed: no file shows the buyer; only the number and a hash of the transaction are in the clear.
	const names = await readdir(dir);
	assert.ok(names.every((n) => /^EBA-\d{4}-\d{6}\.json$|^tx-[0-9a-f]{64}\.ref$/.test(n)), names.join(' '));
	for (const n of names) assert.doesNotMatch(await readFile(join(dir, n), 'utf8'), /Wolkenfabrik|tx-000001|"pdf"/, n);
	// Another key opens nothing.
	assert.equal(await createInvoiceStore({ dir, key: 'another made-up key!' }).get('tx-000001', 'A'.repeat(43)), null);
	assert.throws(() => createInvoiceStore({ dir, key: 'short' }), /INVOICE_KEY/);
	assert.throws(() => createInvoiceStore({ dir, key: KEY, series: 'eb-1' }), /INVOICE_SERIES/);
});

test('one paid request per network kind: a valid e-invoice in the answer, numbered consecutively, fetched again free with its key and not by a stranger', async (t) => {
	const dir = await tempDir(t);
	const store = createInvoiceStore({ dir, key: KEY });
	const invoices = createInvoices({ store, seller, rates, now: deps.now });
	const { middleware, settled } = paywall();
	const lines = [];
	const { base, close } = await serve(createApp({ paywall: { middleware, info: { mode: 'x402' } }, deps, invoices, log: (l) => lines.push(l), web: null, publicUrl: 'https://eigenbeleg.example.org', invoiceLimit: { max: 100, windowMs: 60_000 } }));
	t.after(close);
	const fetched = [];
	for (const [i, network] of NETWORKS.entries()) {
		const number = `EBA-2026-${String(i + 1).padStart(6, '0')}`;
		const r = await pay(base, job, network);
		assert.equal(r.status, 200, network);
		assert.equal(r.headers.get('x-eigenbeleg-invoice'), number);
		const answer = await r.json();
		// The documents are there as before, and beside them the invoice.
		assert.match(answer.number, /^EB-2026-042/);
		const inv = answer.invoice;
		assert.deepEqual([inv.number, inv.date, inv.currency, inv.file], [number, '2026-11-06', 'EUR', `${number}.pdf`]);
		// 0.105 dollars: 0.089376 EUR at 0.8512 (USDC), 0.0903 EUR at 0.86 (USDFC on Filecoin).
		assert.deepEqual([inv.net, inv.vat, inv.gross], network === 'eip155:314' ? ['0.08', '0.02', '0.10'] : ['0.07', '0.01', '0.08']);
		assert.equal(inv.url, `https://eigenbeleg.example.org/invoice/${encodeURIComponent(TX[network])}?key=${inv.key}`);
		assert.equal(r.headers.get('x-eigenbeleg-invoice-url'), inv.url);
		const pdf = Buffer.from(inv.pdf, 'base64');
		assertFacturX(pdf);
		const xml = await readFacturXml(pdf);
		assert.ok(xml);
		const token = PAID_IN[network];
		for (const part of [`<ram:ID>${number}</ram:ID>`, '<ram:Name>Wolkenfabrik Hosting GmbH</ram:Name>', '<ram:PostcodeCode>12345</ram:PostcodeCode>', '<ram:Name>Beispiel Belege UG (haftungsbeschränkt)</ram:Name>', '<ram:Name>Eigenbeleg API: Eigenbelege</ram:Name>', 'near mainnet, Zeitraum 2026-11-01 bis 2026-11-01', TX[network], `0.105 ${token.asset} (${token.name}, ${network})`, 'Bereits bezahlt am 06.11.2026', `<ram:GrandTotalAmount>${inv.gross}</ram:GrandTotalAmount>`, '<ram:DuePayableAmount>0.00</ram:DuePayableAmount>']) assert.ok(xml.includes(part), `${network}: ${part}`);
		// The addresses of the request are not on the invoice.
		assert.doesNotMatch(xml, /relay\.aurora/);

		// Again, free: the same bytes for the hash and the key, with no payment; the XML alone on request.
		const path = `/invoice/${encodeURIComponent(TX[network])}`;
		const again = await globalThis.fetch(`${base}${path}?key=${inv.key}`);
		assert.equal(again.status, 200);
		assert.equal(again.headers.get('content-type'), 'application/pdf');
		assert.equal(again.headers.get('content-disposition'), `attachment; filename="${number}.pdf"`);
		assert.equal(again.headers.get('payment-required'), null);
		assert.deepEqual(Buffer.from(await again.arrayBuffer()), pdf);
		assert.equal(await (await globalThis.fetch(`${base}${path}?key=${inv.key}&format=xml`)).text(), xml);
		fetched.push({ path, key: inv.key });
	}
	assert.deepEqual(settled.map((s) => s.network), NETWORKS);
	assert.equal(await store.count(), 4);

	// Not for a stranger: the hash alone, a wrong key, another payment's key, an unknown hash and the invoice's
	// number all get the same answer.
	const refused = [];
	for (const url of [fetched[1].path, `${fetched[1].path}?key=${'A'.repeat(43)}`, `${fetched[1].path}?key=${fetched[0].key}`, `/invoice/0x${'ef'.repeat(32)}?key=${fetched[1].key}`, `/invoice/EBA-2026-000002?key=${fetched[1].key}`, `${fetched[1].path}?key=${fetched[1].key}&key=x`]) {
		const r = await globalThis.fetch(base + url);
		refused.push([r.status, await r.text()]);
	}
	assert.equal(refused[0][0], 404);
	for (const r of refused) assert.deepEqual(r, refused[0]);
	// No listing.
	for (const path of ['/invoice', '/invoice/', '/invoices']) assert.equal((await globalThis.fetch(base + path)).status, 404, path);
	// The key is in no log line: the log holds the path without its query.
	for (const f of fetched) for (const l of lines) assert.ok(!l.includes(f.key), 'the retrieval key is not logged');
	assert.ok(lines.some((l) => / GET \/invoice\/0x(ab){32} 200 /.test(l)));
});

test('the invoice in every format: a header for PDF and CSV, a file in the ZIP after the notice, an attachment of the mail', async (t) => {
	const dir = await tempDir(t);
	const invoices = createInvoices({ store: createInvoiceStore({ dir, key: KEY }), seller, rates, now: deps.now });
	const { middleware } = paywall();
	const sent = [];
	const mailer = { send: async (m) => void sent.push(m) };
	const { base, close } = await serve(createApp({ paywall: { middleware, info: { mode: 'x402' } }, deps, invoices, mailer, log: () => {}, web: null }));
	t.after(close);

	const pdf = await pay(base, { ...job, format: 'pdf' }, 'near:mainnet');
	assert.equal(pdf.status, 200);
	assert.equal(pdf.headers.get('content-type'), 'application/pdf');
	assert.equal(pdf.headers.get('x-eigenbeleg-invoice'), 'EBA-2026-000001');
	// The answer is the Eigenbeleg, unchanged; the invoice is at the address the header names.
	const body = Buffer.from(await pdf.arrayBuffer());
	assert.equal(Number(pdf.headers.get('content-length')), body.length);
	assert.equal(await readFacturXml(body), null);
	const url = new URL(pdf.headers.get('x-eigenbeleg-invoice-url') ?? '');
	const invoice = Buffer.from(await (await globalThis.fetch(`${base}${url.pathname}${url.search}`)).arrayBuffer());
	assert.match(String(await readFacturXml(invoice)), /<ram:ID>EBA-2026-000001<\/ram:ID>/);

	const csv = await pay(base, { ...job, format: 'csv' }, 'eip155:8453');
	assert.equal(csv.headers.get('x-eigenbeleg-invoice'), 'EBA-2026-000002');
	assert.match(await csv.text(), /^Belegnummer|^"?Beleg/);

	const zip = await pay(base, { ...job, format: 'zip', email: 'belege@example.org' }, 'hedera:mainnet');
	assert.equal(zip.status, 200);
	const zipped = Buffer.from(await zip.arrayBuffer());
	assert.equal(Number(zip.headers.get('content-length')), zipped.length);
	const entries = unzipSync(zipped);
	assert.deepEqual(Object.keys(entries).slice(0, 2), ['HINWEIS.txt', 'EBA-2026-000003.pdf']);
	assert.match(Buffer.from(entries['HINWEIS.txt']).toString('utf8'), /Dateien: EBA-2026-000003\.pdf, /);
	assert.match(String(await readFacturXml(entries['EBA-2026-000003.pdf'])), /0\.0\.10571514@1796472000\.000000001/);
	// The mail carries the documents and the invoice.
	await new Promise((r) => setTimeout(r, 30));
	assert.equal(sent.length, 1);
	assert.ok(sent[0].attachments.some((a) => a.filename === 'EBA-2026-000003.pdf' && a.contentType === 'application/pdf'));
});

test('nothing is issued for a preview, the test route, a refused request, a failed read or a failed settlement; no rate, no charge', async (t) => {
	const dir = await tempDir(t);
	const store = createInvoiceStore({ dir, key: KEY });
	let fail = false;
	const { middleware, settled } = paywall({ settle: (network) => (fail ? { success: false, errorReason: 'settlement_failed', transaction: '', network } : null) });
	// The test route's own paywall: near:testnet, settled, and still no invoice.
	const testFacilitator = { verify: async () => ({ isValid: true }), settle: async () => ({ success: true, transaction: 'TESTNETTX1', network: 'near:testnet' }), getSupported: async () => ({ kinds: [{ x402Version: 2, scheme: 'exact', network: 'near:testnet' }], extensions: [], signers: {} }) };
	const testnet = { middleware: paymentMiddleware(/** @type {any} */ ({ 'POST /testnet/eigenbeleg': { accepts: [{ scheme: 'exact', price: '$0.10', network: 'near:testnet', payTo: 'eigenbeleg.testnet' }] } }), new x402ResourceServer(/** @type {any} */ (testFacilitator)).register('near:testnet', new ExactNearScheme())), info: { mode: 'x402', testnet: true, accepts: [] } };
	const testRaw = JSON.parse(await readFile(new URL('../../../packages/pipeline/test/fixtures/relay-aurora-2026-11-01.json', import.meta.url), 'utf8'));
	const invoices = createInvoices({ store, seller, rates, now: deps.now });
	const { base, close } = await serve(createApp({ paywall: { middleware, info: { mode: 'x402' } }, testnet, deps: { ...deps, fetch: recordedNear(testRaw) }, invoices, log: () => {}, web: null }));
	t.after(close);

	// The free preview.
	const { payer: _payer, format: _format, ...previewBody } = job;
	const preview = await post(base, previewBody, {}, '/eigenbeleg/preview');
	assert.equal(preview.status, 200);
	assert.equal((await preview.json()).invoice, undefined);
	// Refused before the 402: a bad request, and a country that is none.
	assert.equal((await post(base, { ...job, chain: 'x' })).status, 400);
	const badCountry = await post(base, { ...job, payer: { ...job.payer, country: 'Germany' } });
	assert.equal(badCountry.status, 400);
	assert.match((await badCountry.json()).error, /payer\.country/);
	// The 402 itself.
	const unpaid = await post(base, job);
	assert.equal(unpaid.status, 402);
	assert.equal(unpaid.headers.get('x-eigenbeleg-invoice'), null);
	// A settlement that fails: a 402, no invoice, nothing of the answer.
	fail = true;
	const unsettled = await pay(base, job, 'near:mainnet');
	assert.equal(unsettled.status, 402);
	assert.equal(unsettled.headers.get('x-eigenbeleg-invoice'), null);
	assert.doesNotMatch(await unsettled.text(), /EBA-|invoice/);
	fail = false;
	// The test route, paid with testnet money.
	const testBody = { ...job, network: 'testnet' };
	const t402 = await post(base, testBody, {}, '/testnet/eigenbeleg');
	assert.equal(t402.status, 402);
	const required = JSON.parse(Buffer.from(t402.headers.get('payment-required') ?? '', 'base64').toString());
	const tested = await post(base, testBody, { 'PAYMENT-SIGNATURE': Buffer.from(JSON.stringify({ x402Version: 2, resource: required.resource, accepted: required.accepts[0], payload: { signed: 'AAAA' } })).toString('base64') }, '/testnet/eigenbeleg');
	// The fixture is mainnet's, so the read may fail here; either way the test route issues nothing.
	assert.ok([200, 502].includes(tested.status), String(tested.status));
	assert.equal(tested.headers.get('x-eigenbeleg-invoice'), null);
	assert.equal(await store.count(), 0);
	assert.deepEqual(await readdir(dir).catch(() => []), []);

	// The first invoice after all that is number 1: none of the above used one.
	const paid = await pay(base, job, 'near:mainnet');
	assert.equal(paid.headers.get('x-eigenbeleg-invoice'), 'EBA-2026-000001');
	assert.equal(settled.length, 1);

	// No rate for the token today or the day before: no invoice could be written, so nothing is charged.
	const noRate = createInvoices({ store, seller, rates: fixedRates({ NEAR: '2' }), now: deps.now });
	const second = paywall();
	const other = await serve(createApp({ paywall: { middleware: second.middleware, info: { mode: 'x402' } }, deps, invoices: noRate, log: () => {}, web: null }));
	t.after(other.close);
	const r = await pay(other.base, job, 'eip155:8453');
	assert.equal(r.status, 502);
	assert.match((await r.json()).error, /no euro rate for USDC/);
	assert.equal(second.settled.length, 0);
	assert.equal(await store.count(), 1);
});

test('yesterday\'s rate, named with its day, where today\'s is not out yet; an instance without invoices issues none and answers as before', async (t) => {
	const dir = await tempDir(t);
	const invoices = createInvoices({ store: createInvoiceStore({ dir, key: KEY }), seller, rates: fixedRates({ 'USDC:2026-11-05': '0.9' }), now: deps.now });
	const draft = await invoices.draft({ network: 'near:mainnet', amount: '1190000', payer: job.payer, service: { title: 'x', details: [] }, kept: {} });
	assert.deepEqual([draft?.rate.date, draft?.rate.rate, draft?.eur.gross], ['2026-11-05', '0.9', '107']);
	// A testnet payment, an unknown network: none.
	assert.equal(await invoices.draft({ network: 'near:testnet', amount: '100000', payer: job.payer, service: { title: 'x', details: [] }, kept: {} }), null);

	const { middleware } = paywall();
	const { base, close } = await serve(createApp({ paywall: { middleware, info: { mode: 'x402' } }, deps, log: () => {}, web: null }));
	t.after(close);
	const r = await pay(base, job, 'near:mainnet');
	assert.equal(r.status, 200);
	assert.equal(r.headers.get('x-eigenbeleg-invoice'), null);
	assert.equal((await r.json()).invoice, undefined);
	assert.equal((await globalThis.fetch(`${base}/invoice/${TX['near:mainnet']}?key=${'A'.repeat(43)}`)).status, 404);
});

test('fetching an invoice is limited per IP', async (t) => {
	const dir = await tempDir(t);
	const invoices = createInvoices({ store: createInvoiceStore({ dir, key: KEY }), seller, rates, now: deps.now });
	const { base, close } = await serve(createApp({ paywall: { middleware: null, info: { mode: 'none' } }, deps, invoices, log: () => {}, web: null, invoiceLimit: { max: 3, windowMs: 60_000 } }));
	t.after(close);
	const statuses = [];
	for (let i = 0; i < 5; i++) statuses.push((await globalThis.fetch(`${base}/invoice/0x${'ab'.repeat(32)}?key=${'A'.repeat(43)}`)).status);
	assert.deepEqual(statuses, [404, 404, 404, 429, 429]);
});

test('should issuing fail after the money moved, the documents still go out and the log names the transaction, never the buyer', async (t) => {
	const dir = await tempDir(t);
	const store = createInvoiceStore({ dir, key: KEY });
	const broken = { ...createInvoices({ store, seller, rates, now: deps.now }), issue: async () => Promise.reject(new Error('disk full')) };
	const { middleware } = paywall();
	const lines = [];
	const { base, close } = await serve(createApp({ paywall: { middleware, info: { mode: 'x402' } }, deps, invoices: /** @type {any} */ (broken), log: (l) => lines.push(l), web: null }));
	t.after(close);
	const r = await pay(base, job, 'eip155:8453');
	assert.equal(r.status, 200);
	assert.match(r.headers.get('x-eigenbeleg-invoice') ?? '', /^not issued; write to support@le-space\.de/);
	const answer = await r.json();
	assert.match(answer.number, /^EB-2026-042/);
	assert.equal(answer.invoice, undefined);
	const line = lines.find((l) => l.includes('invoice not issued'));
	assert.match(line ?? '', new RegExp(`${TX['eip155:8453']}: disk full`));
	for (const l of lines) assert.doesNotMatch(l, /Wolkenfabrik|Musterstraße/);
});

test('a subscription gets its invoice with the payment that starts it; without a rate it is neither charged nor kept', async (t) => {
	const dir = await tempDir(t);
	const subscriptions = createStore({ dir: join(dir, 'subscriptions'), key: 'a made-up subscription key' });
	const mailer = { send: async () => {} };
	const { payer, chain, network, addresses } = job;
	const body = { chain, network, addresses, payer, email: 'belege@example.org' };
	const invoices = createInvoices({ store: createInvoiceStore({ dir: join(dir, 'invoices'), key: KEY }), seller, rates, now: deps.now });
	const { middleware } = paywall({ routes: ['POST /eigenbeleg/subscribe'] });
	const { base, close } = await serve(createApp({ paywall: { middleware, info: { mode: 'x402' } }, deps, invoices, mailer, subscriptions, log: () => {}, web: null }));
	t.after(close);
	const r = await pay(base, body, 'eip155:314', '/eigenbeleg/subscribe');
	assert.equal(r.status, 200);
	const answer = await r.json();
	assert.match(answer.subscription, /^[0-9a-f]{16}$/);
	assert.equal(answer.invoice.number, 'EBA-2026-000001');
	const xml = String(await readFacturXml(Buffer.from(answer.invoice.pdf, 'base64')));
	for (const part of ['<ram:Name>Eigenbeleg API: Abo, 12 Monate (Kontoauszug)</ram:Name>', 'near mainnet, monatlich ab 2026-11, im Voraus bezahlt', '0.105 USDFC (Filecoin, eip155:314)', TX['eip155:314']]) assert.ok(xml.includes(part), part);
	assert.doesNotMatch(xml, /belege@example\.org|relay\.aurora/);
	await new Promise((res) => setTimeout(res, 30));
	assert.equal((await subscriptions.list()).length, 1);

	const noRate = createInvoices({ store: createInvoiceStore({ dir: join(dir, 'invoices'), key: KEY }), seller, rates: fixedRates({}), now: deps.now });
	const second = paywall({ routes: ['POST /eigenbeleg/subscribe'] });
	const other = await serve(createApp({ paywall: { middleware: second.middleware, info: { mode: 'x402' } }, deps, invoices: noRate, mailer, subscriptions, log: () => {}, web: null }));
	t.after(other.close);
	assert.equal((await pay(other.base, body, 'near:mainnet', '/eigenbeleg/subscribe')).status, 502);
	await new Promise((res) => setTimeout(res, 30));
	assert.equal(second.settled.length, 0);
	assert.equal((await subscriptions.list()).length, 1);
});

test('the operator\'s own agent paying its own API gets no invoice, and nothing is kept', async (t) => {
	const dir = await tempDir(t);
	const store = createInvoiceStore({ dir, key: KEY });
	// The made-up facilitator names every payer payer.example.
	const invoices = createInvoices({ store, seller, rates, now: deps.now, ownPayers: [' Payer.Example ', ''] });
	const { middleware, settled } = paywall();
	const { base, close } = await serve(createApp({ paywall: { middleware, info: { mode: 'x402' } }, deps, invoices, log: () => {}, web: null }));
	t.after(close);
	const r = await pay(base, job, 'near:mainnet');
	assert.equal(r.status, 200);
	assert.equal(r.headers.get('x-eigenbeleg-invoice'), 'none; the operator\'s own payment');
	assert.equal(r.headers.get('x-eigenbeleg-invoice-url'), null);
	assert.equal((await r.json()).invoice, undefined);
	assert.equal(settled.length, 1);
	assert.equal(await store.count(), 0);
});

test('the texts follow the instance: "an e-invoice with every paid request" only where invoices are issued, "on request" where not', async (t) => {
	const dir = await tempDir(t);
	const { mkdir, writeFile } = await import('node:fs/promises');
	const web = join(dir, 'web');
	await mkdir(web);
	await writeFile(join(web, 'index.html'), '<p><span data-no-invoice>on request</span><span data-invoice hidden>with every paid request</span></p>');
	const info = { mode: 'x402', accepts: [{ network: 'eip155:8453', name: 'Base', asset: 'USDC (ERC-20, EIP-3009)', price: '$0.005', payTo: `0x${'11'.repeat(20)}` }] };
	const invoices = createInvoices({ store: createInvoiceStore({ dir: join(dir, 'invoices'), key: KEY }), seller, rates, now: deps.now });
	const get = async (base, path) => (await globalThis.fetch(base + path, { headers: { accept: 'application/json' } })).text();

	const on = await serve(createApp({ paywall: { middleware: paywall().middleware, info }, deps, invoices, log: () => {}, web, publicUrl: 'https://eigenbeleg.example.org' }));
	t.after(on.close);
	const home = JSON.parse(await get(on.base, '/'));
	assert.match(home.customers, /an e-invoice \(ZUGFeRD \/ Factur-X\) comes with every request paid with x402/);
	assert.match(home.invoice.what, /PDF\/A-3b[^.]*EN 16931 XML/);
	assert.match(home.invoice.again, /GET \/invoice\/<transaction hash>\?key=<key>[^;]*free[^;]*; the hash alone opens nothing; at most 10 tries per 1 minute\(s\) per IP; no listing/);
	assert.match(home.invoice.kept, /kept encrypted[^:]*eight years[^:]*: its number and date, the payer's name and postal address[^;]*; never the addresses/);
	assert.match(home.privacy, /^Nothing is stored beyond the request, except the invoice of a paid request: /);
	assert.match(home.request.payer.country, /ISO 3166-1/);
	const llms = await get(on.base, '/llms.txt');
	assert.match(llms, /an e-invoice comes with every request paid with x402 \(below, "Invoice"\)/);
	assert.match(llms, /\n## Invoice\n\nEvery request paid with x402 [^\n]*gets its invoice once the payment is settled: an e-invoice \(ZUGFeRD \/ Factur-X/);
	assert.match(llms, /GET https:\/\/eigenbeleg\.example\.org\/invoice\/<transaction hash>\?key=<key>/);
	assert.match(llms, /- Kept: the invoice is kept encrypted[^\n]*Tell the person so before buying\./);
	assert.match(llms, /never stored or logged; the one exception is the invoice of a paid request: the invoice is kept encrypted/);
	assert.match(llms, /"payer": \{ "name": "…", "address": "street, postcode town", "country": "DE" \}   printed on the documents and, as the buyer, on the invoice, which is kept/);
	assert.doesNotMatch(llms, /invoice comes on request|used for this response only, never stored or logged,/);
	const api = JSON.parse(await get(on.base, '/openapi.json'));
	assert.equal(api.paths['/invoice/{transaction}'].get.operationId, 'invoice');
	assert.ok(api.paths['/eigenbeleg'].post.responses[200].headers['X-Eigenbeleg-Invoice']);
	assert.match(api.paths['/eigenbeleg'].post.responses[200].description, /e-invoice \(ZUGFeRD \/ Factur-X/);
	assert.equal(api.components.schemas.Request.properties.payer.properties.country.pattern, '^[A-Z]{2}$');
	const registration = JSON.parse(await get(on.base, '/.well-known/agent-registration.json'));
	assert.match(registration.description, /An e-invoice \(ZUGFeRD \/ Factur-X, EN 16931\) comes with every paid request and can be fetched again, free\./);
	assert.match(registration.description, /stored is only the invoice of a paid request, encrypted, with the payer's name and postal address/);
	assert.equal(await get(on.base, '/ui/'), '<p><span data-no-invoice hidden>on request</span><span data-invoice>with every paid request</span></p>');

	const off = await serve(createApp({ paywall: { middleware: paywall().middleware, info }, deps, log: () => {}, web, publicUrl: 'https://eigenbeleg.example.org' }));
	t.after(off.close);
	const plain = JSON.parse(await get(off.base, '/'));
	assert.match(plain.customers, /invoice on request \(contact@le-space\.de, with the transaction hash\)/);
	assert.match(plain.invoice, /^on request/);
	assert.match(plain.privacy, /^Nothing is stored beyond the request; logs hold/);
	assert.equal(plain.request.payer.country, undefined);
	const plainLlms = await get(off.base, '/llms.txt');
	assert.match(plainLlms, /an invoice comes on request \(e-mail to contact@le-space\.de/);
	assert.doesNotMatch(plainLlms, /## Invoice|e-invoice|X-Eigenbeleg-Invoice/);
	assert.equal(JSON.parse(await get(off.base, '/openapi.json')).paths['/invoice/{transaction}'], undefined);
	assert.doesNotMatch(JSON.parse(await get(off.base, '/.well-known/agent-registration.json')).description, /invoice/);
	assert.equal(await get(off.base, '/ui/'), '<p><span data-no-invoice>on request</span><span data-invoice hidden>with every paid request</span></p>');
	// PingPay and a development instance without a paywall settle no x402 payment of their own: no invoice claimed.
	const none = await serve(createApp({ paywall: { middleware: null, info: { mode: 'none' } }, deps, invoices, log: () => {}, web: null }));
	t.after(none.close);
	assert.match(JSON.parse(await get(none.base, '/')).invoice, /^on request/);
});

test('bought through the MCP tool: the same invoice, its number and its address in the summary, its PDF as one more file', async (t) => {
	const invoices = createInvoices({ store: createInvoiceStore({ dir: await tempDir(t), key: KEY }), seller, rates, now: deps.now });
	const { middleware, settled } = paywall();
	const { base, close } = await serve(createApp({ paywall: { middleware, info: { mode: 'x402' } }, deps, invoices, log: () => {}, web: null, mcp: true }));
	t.after(close);
	const call = async (/** @type {object} */ params) => (await (await globalThis.fetch(`${base}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params }) })).json()).result;
	const required = (await call({ name: 'buy', arguments: job })).structuredContent;
	const accepted = required.accepts.find((/** @type {any} */ a) => a.network === 'eip155:8453');
	const paid = await call({ name: 'buy', arguments: job, _meta: { 'x402/payment': { x402Version: 2, resource: required.resource, accepted, payload: { signed: 'AAAA' } } } });
	assert.ok(!paid.isError);
	assert.equal(paid._meta['x402/payment-response'].transaction, TX['eip155:8453']);
	assert.equal(settled.length, 1);
	const inv = paid.structuredContent.invoice;
	assert.match(inv.number, /^EBA-2026-\d{6}$/);
	assert.ok(inv.url && inv.key && !('pdf' in inv), 'how to fetch it again is in the summary; the file is not');
	const file = paid.content.find((/** @type {any} */ c) => c.type === 'resource' && c.resource.uri === `eigenbeleg://documents/${inv.number}.pdf`);
	assert.ok(file && paid.structuredContent.files.includes(`${inv.number}.pdf`));
	assertFacturX(Buffer.from(file.resource.blob, 'base64'));
	// The address the tool names gives the same invoice again, free.
	const again = await globalThis.fetch(`${base}${new URL(inv.url).pathname}${new URL(inv.url).search}`);
	assert.equal(again.status, 200);
	assert.equal(Buffer.from(await again.arrayBuffer()).toString('base64'), file.resource.blob);
});
