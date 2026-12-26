import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import { paymentMiddleware, x402ResourceServer } from '@x402/express';
import { ExactNearScheme } from '@x402/near/exact/server';
import { fixedRates } from '@le-space/eigenbeleg';
import { sampleJpeg, samplePng } from '@le-space/pdf/testing/sample-images';

import { CURRENCIES, NO_CONSUMPTION } from '@eigenbeleg/pipeline';
import { createApp } from '../src/app.js';
import { documentIn } from '../src/paywall.js';
import { recordedNear } from '../../agent/src/recorded.js';

const raw = JSON.parse(await readFile(new URL('../../../packages/pipeline/test/fixtures/relay-aurora-2026-11-01.json', import.meta.url), 'utf8'));
/** NearBlocks and the archival RPC, as the fixture has them. */
const fetch = recordedNear(raw);
const deps = { fetch, rates: fixedRates({ NEAR: '2' }), now: () => new Date('2026-11-06T10:00:00Z') };
const job = {
	chain: 'near',
	network: 'mainnet',
	addresses: ['relay.aurora'],
	period: { from: '2026-11-01', to: '2026-11-01' },
	payer: { name: 'Wolkenfabrik Hosting GmbH', address: 'Musterstraße 1\n12345 Beispielstadt' },
	number: 'EB-2026-042',
	// Fees and storage deposits on an Eigenbeleg all the same: by default the statement documents them (#116).
	includeKinds: ['fee', 'storage']
};

/** @param {import('express').Express} app */
async function serve(app) {
	const server = app.listen(0, '127.0.0.1');
	await new Promise((r) => server.once('listening', r));
	const { port } = /** @type {any} */ (server.address());
	return { base: `http://127.0.0.1:${port}`, close: () => server.close() };
}
const post = (base, body, headers = {}) => globalThis.fetch(`${base}/eigenbeleg`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });

test('without a paywall: PDF, CSV and JSON; bad requests are 400 before anything is fetched', async () => {
	const lines = [];
	const { base, close } = await serve(createApp({ paywall: { middleware: null, info: { mode: 'none' } }, deps, log: (l) => lines.push(l) }));
	try {
		const pdf = await post(base, job);
		assert.equal(pdf.status, 200);
		assert.equal(pdf.headers.get('content-type'), 'application/pdf');
		assert.match(pdf.headers.get('content-disposition') ?? '', /EB-2026-042\.pdf/);
		assert.ok(Buffer.from(await pdf.arrayBuffer()).subarray(0, 8).toString() === '%PDF-1.7');

		const csv = await post(base, { ...job, format: 'csv' });
		assert.match(Buffer.from(await csv.arrayBuffer()).toString('utf8'), /^\uFEFFBelegnummer;/);

		const only = await (await post(base, { ...job, format: 'json' })).json();
		assert.ok(only.pdf && !only.kontoauszuegePdf, 'Eigenbelege only, unless both are asked for');
		const kaOnly = await (await post(base, { ...job, format: 'json', document: 'kontoauszug' })).json();
		assert.ok(!kaOnly.pdf && kaOnly.kontoauszuegePdf.length === 1);
		assert.equal((await post(base, { ...job, document: 'beide' })).status, 400, 'a PDF is one document');
		const both = await (await post(base, { ...job, format: 'json', document: 'beide' })).json();
		assert.equal(both.eigenbelege[0], 'EB-2026-042');
		assert.equal(both.eigenbelege.length, raw.txns.length);
		assert.equal(both.kontoauszuegePdf.length, 1);
		assert.deepEqual(both.kontoauszuege[0].assets.map((a) => [a.asset, a.reconciled]), [['NEAR', true]]);

		const ka = await post(base, { ...job, document: 'kontoauszug' });
		assert.equal(ka.status, 200);
		assert.match(ka.headers.get('content-disposition') ?? '', /KA-2026-11-01\.pdf/);
		assert.equal(Buffer.from(await ka.arrayBuffer()).subarray(0, 8).toString(), '%PDF-1.7');
		assert.equal((await post(base, { ...job, document: 'kontoauszug', addresses: ['relay.aurora', 'aurora'] })).status, 400);
		assert.equal(both.positions, raw.txns.length);
		assert.ok(both.pdf.length > 1000 && both.csv.length > 100);

		for (const bad of [{ ...job, chain: 'dogecoin' }, { ...job, addresses: ['../x'] }, { ...job, payer: { name: 'X' } }, { ...job, period: { month: '2026-13' } }, { ...job, number: '<script>' }]) {
			const r = await post(base, bad);
			assert.equal(r.status, 400, JSON.stringify(bad).slice(0, 60));
		}
		// The log has no names, addresses or bodies.
		assert.ok(lines.every((l) => !/Wolkenfabrik|Musterstraße|relay\.aurora/.test(l)));
		assert.ok(lines.some((l) => / POST \/eigenbeleg 200 /.test(l)));
	} finally {
		close();
	}
});

test('with the x402 NEAR paywall: 402 with PAYMENT-REQUIRED, then the PDF once settled', async () => {
	const settled = [];
	const facilitator = {
		verify: async () => ({ isValid: true, payer: 'agent.testnet' }),
		settle: async (payload) => {
			settled.push(payload);
			return { success: true, transaction: 'TXHASH', network: 'near:testnet', payer: 'agent.testnet' };
		},
		getSupported: async () => ({ kinds: [{ x402Version: 2, scheme: 'exact', network: 'near:testnet' }], extensions: [], signers: {} })
	};
	const server = new x402ResourceServer(/** @type {any} */ (facilitator)).register('near:testnet', new ExactNearScheme());
	const middleware = paymentMiddleware(
		/** @type {any} */ ({ 'POST /eigenbeleg': { accepts: [{ scheme: 'exact', price: '$0.10', network: 'near:testnet', payTo: 'eigenbeleg.testnet', maxTimeoutSeconds: 120 }], description: 'Eigenbeleg' } }),
		server
	);
	const { base, close } = await serve(createApp({ paywall: { middleware, info: { mode: 'near' } }, deps, log: () => {} }));
	try {
		// an invalid job is refused before a price is named
		assert.equal((await post(base, { ...job, chain: 'x' })).status, 400);

		const unpaid = await post(base, job);
		assert.equal(unpaid.status, 402);
		const required = JSON.parse(Buffer.from(unpaid.headers.get('payment-required') ?? '', 'base64').toString());
		assert.equal(required.x402Version, 2);
		const [accept] = required.accepts;
		assert.deepEqual([accept.scheme, accept.network, accept.payTo, accept.amount, accept.asset], ['exact', 'near:testnet', 'eigenbeleg.testnet', '100000', '3e2210e1184b45b64c8a434c0a7e7b23cc04ea7eb7a6c3c32520d03d4afcb8af']);
		assert.equal(settled.length, 0);

		const payload = { x402Version: 2, resource: required.resource, accepted: accept, payload: { signedDelegateAction: 'AAAA' } };
		const paid = await post(base, job, { 'PAYMENT-SIGNATURE': Buffer.from(JSON.stringify(payload)).toString('base64') });
		assert.equal(paid.status, 200);
		assert.equal(paid.headers.get('content-type'), 'application/pdf');
		const receipt = JSON.parse(Buffer.from(paid.headers.get('payment-response') ?? '', 'base64').toString());
		assert.equal(receipt.transaction, 'TXHASH');
		assert.equal(settled.length, 1);
	} finally {
		close();
	}
});

test('a failed chain read is not charged', async () => {
	let settles = 0;
	const facilitator = {
		verify: async () => ({ isValid: true }),
		settle: async () => (settles++, { success: true, transaction: 'T', network: 'near:testnet' }),
		getSupported: async () => ({ kinds: [{ x402Version: 2, scheme: 'exact', network: 'near:testnet' }], extensions: [], signers: {} })
	};
	const server = new x402ResourceServer(/** @type {any} */ (facilitator)).register('near:testnet', new ExactNearScheme());
	const middleware = paymentMiddleware(/** @type {any} */ ({ 'POST /eigenbeleg': { accepts: [{ scheme: 'exact', price: '$0.10', network: 'near:testnet', payTo: 'eigenbeleg.testnet' }] } }), server);
	const broken = { ...deps, fetch: async () => new Response('down', { status: 503 }) };
	const { base, close } = await serve(createApp({ paywall: { middleware, info: { mode: 'near' } }, deps: broken, log: () => {} }));
	try {
		const required = JSON.parse(Buffer.from((await post(base, job)).headers.get('payment-required') ?? '', 'base64').toString());
		const payload = { x402Version: 2, resource: required.resource, accepted: required.accepts[0], payload: { signedDelegateAction: 'AAAA' } };
		const r = await post(base, job, { 'PAYMENT-SIGNATURE': Buffer.from(JSON.stringify(payload)).toString('base64') });
		assert.equal(r.status, 502);
		assert.equal(settles, 0);
	} finally {
		close();
	}
});

test('the paid route has one spelling; a failed settlement leaks nothing of the result', async () => {
	const facilitator = {
		verify: async () => ({ isValid: true }),
		settle: async () => ({ success: false, errorReason: 'settlement_failed', transaction: '', network: 'near:testnet' }),
		getSupported: async () => ({ kinds: [{ x402Version: 2, scheme: 'exact', network: 'near:testnet' }], extensions: [], signers: {} })
	};
	const server = new x402ResourceServer(/** @type {any} */ (facilitator)).register('near:testnet', new ExactNearScheme());
	const middleware = paymentMiddleware(/** @type {any} */ ({ 'POST /eigenbeleg': { accepts: [{ scheme: 'exact', price: '$0.10', network: 'near:testnet', payTo: 'eigenbeleg.testnet' }] } }), server);
	const sent = [];
	const mailer = { send: async (m) => void sent.push(m) };
	const { base, close } = await serve(createApp({ paywall: { middleware, info: { mode: 'near' } }, deps, log: () => {}, mailer }));
	try {
		for (const path of ['/eigenbeleg/', '/EIGENBELEG', '/Eigenbeleg']) {
			const r = await globalThis.fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(job) });
			assert.equal(r.status, 404, path);
		}
		const required = JSON.parse(Buffer.from((await post(base, { ...job, format: 'json' })).headers.get('payment-required') ?? '', 'base64').toString());
		const payload = { x402Version: 2, resource: required.resource, accepted: required.accepts[0], payload: { signedDelegateAction: 'AAAA' } };
		const r = await post(base, { ...job, format: 'json', email: 'belege@example.org' }, { 'PAYMENT-SIGNATURE': Buffer.from(JSON.stringify(payload)).toString('base64') });
		assert.equal(r.status, 402);
		const text = await r.text();
		assert.doesNotMatch(text, /totalEur|positions|Belegnummer/);
		for (const [k, v] of r.headers) assert.doesNotMatch(`${k}: ${v}`, /totalEur|positions|filename/i, k);
		await new Promise((res) => setTimeout(res, 20));
		assert.equal(sent.length, 0, 'an unsettled payment gets no mail');
	} finally {
		close();
	}
});

test('GET / names the licence and where the running source is (AGPL section 13)', async () => {
	const { base, close } = await serve(createApp({ paywall: { middleware: null, info: { mode: 'none' } }, deps, log: () => {}, source: 'https://example.com/fork' }));
	try {
		const info = await (await globalThis.fetch(base + '/')).json();
		assert.equal(info.license, 'AGPL-3.0-or-later');
		assert.equal(info.source, 'https://example.com/fork');
	} finally {
		close();
	}
});

const preview = (base, body, path = '/eigenbeleg/preview') =>
	globalThis.fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

test('the issuer’s own logo: on the documents of that answer, refused with the reason, never in the log; not for the preview', async () => {
	const lines = [];
	const { base, close } = await serve(createApp({ paywall: { middleware: null, info: { mode: 'none' } }, deps, log: (l) => lines.push(l), web: null }));
	const text = (/** @type {Uint8Array} */ b) => Buffer.from(b).toString('base64');
	try {
		const plain = Buffer.from(await (await post(base, job)).arrayBuffer());
		for (const file of [samplePng(), sampleJpeg()]) {
			const r = await post(base, { ...job, issuerLogo: text(file) });
			assert.equal(r.status, 200);
			const pdf = Buffer.from(await r.arrayBuffer());
			assert.equal(pdf.subarray(0, 8).toString(), '%PDF-1.7');
			assert.ok(pdf.length > plain.length + 200, `${pdf.length} > ${plain.length}`);
			assert.match(pdf.toString('latin1'), /\/Subtype\s*\/Image/);
		}
		assert.doesNotMatch(plain.toString('latin1'), /\/Subtype\s*\/Image/);
		// The statement carries none (@le-space/eigenbeleg 0.6.0): it shows what the account did, it is not the issuer's receipt.
		const ka = await (await post(base, { ...job, format: 'json', document: 'kontoauszug', issuerLogo: text(samplePng()) })).json();
		assert.doesNotMatch(Buffer.from(ka.kontoauszuegePdf[0].pdf, 'base64').toString('latin1'), /\/Subtype\s*\/Image/);

		// A body with a picture is larger than the 32 kB of every other route: it is read, and judged as a picture.
		const noPicture = await post(base, { ...job, issuerLogo: text(new Uint8Array(100_000)) });
		assert.equal(noPicture.status, 400);
		assert.deepEqual(await noPicture.json(), { error: 'issuerLogo: the picture must be a PNG or a JPEG file' });
		const svg = await post(base, { ...job, issuerLogo: text(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>')) });
		assert.match((await svg.json()).error, /^issuerLogo: the picture must be a PNG or a JPEG file/);
		assert.equal((await post(base, { ...job, issuerLogo: 'A'.repeat(1_000_000) })).status, 413, 'beyond the route\'s body limit');
		assert.match((await (await post(base, { ...job, issuerLogo: 'A'.repeat(700_000) })).json()).error, /^issuerLogo: the file has more than 512 kB/);

		// The preview draws nothing, and checks the picture: the same summary with a good one, the reason for a bad one.
		const { payer: _payer, ...body } = job;
		const p = await preview(base, { ...body, issuerLogo: text(samplePng()) });
		assert.equal(p.status, 200);
		const summary = await p.json();
		assert.deepEqual(summary, await (await preview(base, body)).json());
		assert.doesNotMatch(JSON.stringify(summary), /issuerLogo|iVBOR/);
		const badPreview = await preview(base, { ...body, issuerLogo: text(new Uint8Array(100_000)) });
		assert.equal(badPreview.status, 400);
		assert.deepEqual(await badPreview.json(), { error: 'issuerLogo: the picture must be a PNG or a JPEG file' });

		// Nothing of the picture in the log.
		assert.ok(lines.every((l) => l.length < 400 && !l.includes(text(samplePng()).slice(0, 24))), 'no body in a log line');
	} finally {
		close();
	}
});

test('the free preview: the summary without the payer, the same checks, a limit per IP', async () => {
	const lines = [];
	let reads = 0;
	const counting = { ...deps, fetch: async (/** @type {string} */ u, /** @type {any} */ init) => (reads++, deps.fetch(u, init)) };
	const app = createApp({ paywall: { middleware: null, info: { mode: 'near' } }, deps: counting, log: (l) => lines.push(l), web: null, previewLimit: { max: 4, windowMs: 60_000 } });
	const { base, close } = await serve(app);
	const { payer: _payer, ...body } = job;
	try {
		const r = await preview(base, body);
		assert.equal(r.status, 200);
		const s = await r.json();
		assert.equal(s.number, 'EB-2026-042 – EB-2026-066');
		assert.equal(s.eigenbelege.length, 25);
		assert.equal(s.positions, raw.txns.length);
		assert.equal(typeof s.totalEur, 'string');
		assert.equal(s.kontoauszuege.length, 0, 'Eigenbelege only, by default');
		const both = await (await preview(base, { ...body, document: 'beide' })).json();
		assert.equal(both.kontoauszuege.length, 1, 'the preview shows the Kontoauszug balances when it is asked for');
		assert.equal(both.kontoauszuege[0].account, 'relay.aurora');
		assert.equal(s.pdf, undefined);
		assert.doesNotMatch(JSON.stringify(s), /preview|Wolkenfabrik/);
		for (const [k, v] of r.headers) assert.doesNotMatch(`${k}: ${v}`, /totalEur|positions|EB-2026/i, k);

		const before = reads;
		// The payer's name and address never go to the free route.
		assert.equal((await preview(base, job)).status, 400);
		assert.equal((await preview(base, { ...body, chain: 'dogecoin' })).status, 400);
		assert.equal(reads, before, 'nothing is read for a refused body');
		assert.equal((await preview(base, body)).status, 429, 'the fifth preview in a minute');

		for (const path of ['/eigenbeleg/preview/', '/eigenbeleg/Preview']) assert.equal((await preview(base, body, path)).status, 404, path);
		assert.ok(lines.every((l) => !/Wolkenfabrik|Musterstraße|relay\.aurora/.test(l)));
	} finally {
		close();
	}
});

test('the preview is free behind the paywall; the payment window fits browser wallets', async () => {
	const facilitator = {
		verify: async () => ({ isValid: true }),
		settle: async () => ({ success: true, transaction: 'T', network: 'near:testnet' }),
		getSupported: async () => ({ kinds: [{ x402Version: 2, scheme: 'exact', network: 'near:testnet' }], extensions: [], signers: {} })
	};
	const server = new x402ResourceServer(/** @type {any} */ (facilitator)).register('near:testnet', new ExactNearScheme());
	const middleware = paymentMiddleware(/** @type {any} */ ({ 'POST /eigenbeleg': { accepts: [{ scheme: 'exact', price: '$0.10', network: 'near:testnet', payTo: 'eigenbeleg.testnet' }] } }), server);
	const { base, close } = await serve(createApp({ paywall: { middleware, info: { mode: 'near' } }, deps, log: () => {}, web: null }));
	const { payer: _payer, ...body } = job;
	try {
		assert.equal((await preview(base, body)).status, 200);
		assert.equal((await post(base, job)).status, 402);
	} finally {
		close();
	}
	// Meteor signs with 200 blocks ahead; the route must accept that (1 block ≈ 1 s).
	const src = await readFile(new URL('../src/paywall.js', import.meta.url), 'utf8');
	assert.match(src, /const timeout = c\.timeoutSeconds \?\? 300/);
});

test('GET /ui/ serves the built PWA with the build\'s CSP; no UI, no route', async () => {
	const { mkdtemp, writeFile, mkdir } = await import('node:fs/promises');
	const { tmpdir } = await import('node:os');
	const dir = await mkdtemp(`${tmpdir()}/eb-web-`);
	await mkdir(`${dir}/assets`);
	await writeFile(`${dir}/index.html`, '<script type="module" src="./assets/app.js"></script><p id="usdfc-badge" data-pay-usdfc hidden>USDFC</p><tr data-pay-doi hidden><td>Doichain</td></tr>');
	await writeFile(`${dir}/assets/app.js`, 'export {};');
	await writeFile(`${dir}/sw.js`, '// sw');
	await writeFile(`${dir}/csp.txt`, "default-src 'self'; connect-src 'self' https://api.nearblocks.io\n");
	const { base, close } = await serve(createApp({ paywall: { middleware: null, info: { mode: 'none' } }, deps, log: () => {}, web: dir }));
	try {
		const a = await globalThis.fetch(base + '/ui/');
		// Paying in DOI is switched off by default: its parts of the page stay hidden …
		assert.match(await a.clone().text(), /<tr data-pay-doi hidden>/);
		// … and show only where this instance offers DOI (PAY_DOI=on).
		const doi = await serve(createApp({ paywall: { middleware: null, info: { mode: 'x402', accepts: [], coins: [{ asset: 'DOI', name: 'Doichain', price: '0.25 DOI', servers: [] }] } }, deps, log: () => {}, web: dir }));
		try {
			assert.match(await (await globalThis.fetch(doi.base + '/ui/')).text(), /<tr data-pay-doi><td>Doichain/);
		} finally {
			doi.close();
		}
		// USDFC on Filecoin (#166): its badge and row show only where PAY_NETWORKS names eip155:314.
		assert.match(await a.clone().text(), /<p id="usdfc-badge" data-pay-usdfc hidden>/);
		const fil = await serve(createApp({ paywall: { middleware: null, info: { mode: 'x402', accepts: [{ network: 'eip155:314' }] } }, deps, log: () => {}, web: dir }));
		try {
			const page = await (await globalThis.fetch(fil.base + '/ui/')).text();
			assert.match(page, /<p id="usdfc-badge" data-pay-usdfc>/);
			assert.match(page, /<tr data-pay-doi hidden>/, 'DOI stays as it is');
		} finally {
			fil.close();
		}
		assert.equal(a.status, 200);
		assert.equal(a.headers.get('content-security-policy'), "default-src 'self'; connect-src 'self' https://api.nearblocks.io; frame-ancestors 'none'");
		assert.equal(a.headers.get('referrer-policy'), 'no-referrer');
		const sw = await globalThis.fetch(base + '/ui/sw.js');
		assert.equal(sw.status, 200);
		assert.doesNotMatch(sw.headers.get('cache-control') ?? '', /immutable/);
		assert.equal((await globalThis.fetch(base + '/ui/nope.png')).status, 404);
		assert.equal((await globalThis.fetch(base + '/ui/assets/app.js')).status, 200);
		assert.equal((await globalThis.fetch(base + '/ui/assets/nope.js')).status, 404);
		assert.equal((await (await globalThis.fetch(base + '/')).json()).ui, '/ui/');
		// Content negotiation on /: a browser goes to the UI, agents and curl get JSON.
		const browser = await globalThis.fetch(base + '/', { redirect: 'manual', headers: { accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' } });
		assert.equal(browser.status, 302);
		assert.equal(browser.headers.get('location'), '/ui/');
		assert.match(browser.headers.get('vary') ?? '', /Accept/);
		// The page's own parameters come along (#162): /?lang=en stays English, a chain link keeps its chain;
		// anything else, or an odd value, is left behind.
		const to = async (/** @type {string} */ q) => (await globalThis.fetch(base + '/' + q, { redirect: 'manual', headers: { accept: 'text/html' } })).headers.get('location');
		assert.equal(await to('?lang=en'), '/ui/?lang=en');
		assert.equal(await to('?lang=en&chain=filecoin-pay'), '/ui/?lang=en&chain=filecoin-pay');
		assert.equal(await to('?chain=akash&utm_source=x'), '/ui/?chain=akash');
		assert.equal(await to('?lang=fr&chain=%3Cscript%3E'), '/ui/');
		assert.equal(await to('?chain=a&chain=b'), '/ui/');
		for (const accept of ['application/json', '*/*', '']) {
			const r = await globalThis.fetch(base + '/', { redirect: 'manual', headers: accept ? { accept } : {} });
			assert.equal(r.status, 200, accept || '(none)');
			assert.equal((await r.json()).service, 'eigenbeleg');
			assert.match(r.headers.get('vary') ?? '', /Accept/);
		}
	} finally {
		close();
	}
	const none = await serve(createApp({ paywall: { middleware: null, info: { mode: 'none' } }, deps, log: () => {}, web: null }));
	try {
		assert.equal((await globalThis.fetch(none.base + '/ui/')).status, 404);
		const html = await globalThis.fetch(none.base + '/', { redirect: 'manual', headers: { accept: 'text/html' } });
		assert.equal(html.status, 200, 'without a built UI a browser gets the JSON too');
	} finally {
		none.close();
	}
});

test('for crawlers: one address per language, robots.txt, a sitemap and the icon at the root', async () => {
	const { mkdtemp, writeFile, rm } = await import('node:fs/promises');
	const { tmpdir } = await import('node:os');
	const { join } = await import('node:path');
	const dir = await mkdtemp(join(tmpdir(), 'eigenbeleg-seo-'));
	const page = (/** @type {string} */ l, /** @type {string} */ q) => `<html lang="${l}"><link rel="canonical" href="__PUBLIC_URL__/ui/${q}">`;
	await writeFile(`${dir}/index.html`, page('de', ''));
	await writeFile(`${dir}/index.en.html`, page('en', '?lang=en'));
	const opts = { paywall: { middleware: null, info: { mode: 'none' } }, deps, log: () => {}, web: dir };
	const { base, close } = await serve(createApp({ ...opts, publicUrl: 'https://eigenbeleg.example.org' }));
	try {
		const get = async (/** @type {string} */ path) => {
			const res = await globalThis.fetch(base + path, { redirect: 'manual' });
			return { res, text: await res.text() };
		};
		const plain = await get('/ui/');
		assert.match(plain.text, /<html lang="de"><link rel="canonical" href="https:\/\/eigenbeleg\.example\.org\/ui\/">/);
		assert.equal(plain.res.headers.get('content-language'), 'de');
		const en = await get('/ui/?lang=en');
		assert.match(en.text, /<html lang="en"><link rel="canonical" href="https:\/\/eigenbeleg\.example\.org\/ui\/\?lang=en">/);
		assert.equal(en.res.headers.get('content-language'), 'en');
		assert.match(en.res.headers.get('content-security-policy') ?? '', /frame-ancestors 'none'/);
		// ?lang=de is the German page itself, its canonical /ui/: one German address, not two.
		assert.equal((await get('/ui/?lang=de')).text, plain.text);
		// Anything else in `lang` is the German page, never a file by that name.
		assert.equal((await get('/ui/?lang=../csp')).text, plain.text);
		assert.equal((await get('/ui/?lang=en&lang=de')).text, plain.text);

		const robots = await get('/robots.txt');
		assert.equal(robots.res.status, 200);
		assert.match(robots.res.headers.get('content-type') ?? '', /^text\/plain/);
		assert.equal(robots.text, 'User-agent: *\nAllow: /\nDisallow: /eigenbeleg/\nSitemap: https://eigenbeleg.example.org/sitemap.xml\n');

		const map = await get('/sitemap.xml');
		assert.match(map.res.headers.get('content-type') ?? '', /^application\/xml/);
		assert.deepEqual([...map.text.matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => m[1]), ['https://eigenbeleg.example.org/ui/', 'https://eigenbeleg.example.org/ui/?lang=en']);
		assert.equal((map.text.match(/hreflang="de" href="https:\/\/eigenbeleg\.example\.org\/ui\/"/g) ?? []).length, 2);
		assert.equal((map.text.match(/hreflang="x-default" href="https:\/\/eigenbeleg\.example\.org\/ui\/"/g) ?? []).length, 2);
		assert.ok(!map.text.includes('lang=de'));

		const icon = await get('/favicon.ico');
		assert.equal(icon.res.status, 301);
		assert.equal(icon.res.headers.get('location'), '/ui/icons/icon-192.png');
	} finally {
		await close();
	}
	// Without the UI there is nothing for a crawler to read.
	const none = await serve(createApp({ ...opts, web: null }));
	try {
		assert.equal((await globalThis.fetch(none.base + '/robots.txt')).status, 404);
		assert.equal((await globalThis.fetch(none.base + '/sitemap.xml')).status, 404);
	} finally {
		await none.close();
		await rm(dir, { recursive: true, force: true });
	}
});

test('the share cards get absolute URLs: PUBLIC_URL, else the request origin, never an odd Host', async () => {
	const { mkdtemp, writeFile, mkdir } = await import('node:fs/promises');
	const { tmpdir } = await import('node:os');
	const { request } = await import('node:http');
	const dir = await mkdtemp(`${tmpdir()}/eb-web-`);
	await mkdir(`${dir}/social`);
	await writeFile(`${dir}/index.html`, '<meta property="og:image" content="__PUBLIC_URL__/ui/social/eigenbeleg-de.png">');
	await writeFile(`${dir}/social/eigenbeleg-de.png`, 'png');
	/** GET /ui/ with a chosen Host header (fetch cannot set one) */
	const get = (/** @type {string} */ base, /** @type {Record<string, string>} */ headers) =>
		new Promise((resolve, reject) => {
			const u = new URL(base + '/ui/');
			request({ host: u.hostname, port: u.port, path: u.pathname, headers }, (res) => {
				let body = '';
				res.on('data', (c) => (body += c));
				res.on('end', () => resolve(body));
			})
				.on('error', reject)
				.end();
		});
	const opts = { paywall: { middleware: null, info: { mode: 'none' } }, deps, log: () => {}, web: dir };
	const fixed = await serve(createApp({ ...opts, publicUrl: 'https://eigenbeleg.example.org/' }));
	try {
		assert.match(await get(fixed.base, { host: 'evil.example' }), /content="https:\/\/eigenbeleg\.example\.org\/ui\/social\/eigenbeleg-de\.png"/);
		const png = await globalThis.fetch(fixed.base + '/ui/social/eigenbeleg-de.png');
		assert.equal(png.status, 200);
		assert.match(png.headers.get('content-type') ?? '', /image\/png/);
		assert.equal((await globalThis.fetch(fixed.base + '/ui/social/nope.png')).status, 404);
	} finally {
		fixed.close();
	}
	const derived = await serve(createApp(opts));
	try {
		assert.match(await get(derived.base, { host: 'eigenbeleg.example.org', 'x-forwarded-proto': 'https' }), /content="https:\/\/eigenbeleg\.example\.org\/ui\//);
		assert.match(await get(derived.base, { host: 'localhost:4402' }), /content="http:\/\/localhost:4402\/ui\//);
		assert.match(await get(derived.base, { host: 'a"onload="x' }), /content="\/ui\//, 'an odd Host leaves a relative URL, nothing injected');
	} finally {
		derived.close();
	}
});

test('GET /llms.txt tells agents what is sold, the price and the x402 steps', async () => {
	const info = {
		mode: 'x402',
		scheme: 'exact',
		accepts: [
			{ network: 'near:testnet', name: 'NEAR testnet', asset: 'USDC (NEP-141, testnet)', price: '$0.10', payTo: 'eigenbeleg-api.testnet' },
			{ network: 'eip155:8453', name: 'Base', asset: 'USDC (ERC-20, EIP-3009)', price: '$0.10', payTo: '0x1111111111111111111111111111111111111111' }
		]
	};
	const { base, close } = await serve(createApp({ paywall: { middleware: null, info }, deps, log: () => {}, web: null, publicUrl: 'https://eigenbeleg.example.org' }));
	try {
		const r = await globalThis.fetch(base + '/llms.txt');
		assert.equal(r.status, 200);
		assert.match(r.headers.get('content-type') ?? '', /^text\/plain/);
		const text = await r.text();
		assert.match(text, /^# Eigenbeleg API/);
		assert.match(text, /one collective line "Netzwerkgebühren · n Transaktionen" with every fee in the annex, and each fee still a line of the CSV, column Sammelposten/, 'the collective fee line (belege#1044)');
		assert.match(text, /POST https:\/\/eigenbeleg\.example\.org\/eigenbeleg: USDC on NEAR testnet \(near:testnet\): \$0\.10 to eigenbeleg-api\.testnet; Base \(eip155:8453\): \$0\.10 to 0x1111/);
		assert.match(text, /transferWithAuthorization/);
		assert.match(text, /On NEAR: one NEP-366 delegate action/);
		assert.match(text, /@x402\/fetch with @x402\/near or @x402\/evm/);
		// The choices an agent settles with the person: which document, the currency (EUR by default), the chain's logo, the diagram.
		assert.match(text, /## Choices to settle with the person[\s\S]*tell them the default you will use[\s\S]*Currency\*\* \(`currency`, EUR by default\)[\s\S]*Bank of Russia[\s\S]*`logo`, off by default[\s\S]*not the person's company logo[\s\S]*`chart`, on by default/);
		assert.match(text, /PAYMENT-REQUIRED[\s\S]*PAYMENT-SIGNATURE[\s\S]*PAYMENT-RESPONSE/);
		assert.match(text, /web UI at https:\/\/eigenbeleg\.example\.org\/ui\/ instead: it does everything in their browser/);
		assert.match(text, /"chain": "near" \| "akash" \| "nyx" \| "filecoin" \| "doichain" \| "bitcoin" \| "hedera" \| "solana" \| "filecoin-pay" \| "aleph"/);
		assert.match(text, /- aleph \(Aleph Cloud credits/);
		// Hedera: by the account id, and the fees of topic messages as entries of their own.
		assert.match(text, /- hedera \(HBAR and USDC, by the account id 0\.0\.…[^\n]*public Mirror Node[^\n]*topic of the Consensus Service/);
		// Solana: by the address, the token accounts read with it, another token by its mint without a value.
		assert.match(text, /- solana \(SOL, EURC and USDC, by the wallet's address in base58[^\n]*public JSON-RPC node[^\n]*token accounts[^\n]*by its mint and without a value/);
		// Nym: by the n1… address, Nym's pruned node and Nodes Guru for older periods, NYX without a rate.
		assert.match(text, /- nyx \(Nym's Nyx chain: NYM and NYX, by the own address n1…[^\n]*rpc\.nymtech\.net[^\n]*rpc\.nyx\.nodes\.guru[^\n]*NYX[^\n]*has no rate/);
		// The issuer's own logo: the field, its limits, and that it is the user's own file.
		assert.match(text, /"issuerLogo": "iVBORw0KGgo…"/);
		assert.match(text, /- issuerLogo: the logo of the person or company the documents are for[^\n]*PNG or JPEG[^\n]*at most 512 kB[^\n]*Never logged[^\n]*a subscription with Eigenbelege[^\n]*which keeps the picture encrypted[^\n]*statements alone keeps none[^\n]*The free preview takes it too[^\n]*never fetch a logo from the web yourself/);
		assert.equal((await (await globalThis.fetch(base + '/', { headers: { accept: 'application/json' } })).json()).agents, '/llms.txt');
	} finally {
		close();
	}
});

test('Ethereum and Base only with ALCHEMY_KEY; the key is in no answer and no log line', async () => {
	const key = 'wolkenfabrik-test-key-0001';
	const own = `0x${'7a'.repeat(20)}`;
	const body = { chain: 'base', addresses: [own], period: { month: '2026-10' }, document: 'kontoauszug' };
	const preview = (/** @type {string} */ base) => globalThis.fetch(`${base}/eigenbeleg/preview`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
	const info = { mode: 'none' };
	const without = await serve(createApp({ paywall: { middleware: null, info }, deps, log: () => {}, web: null }));
	try {
		const { blocks } = await (await globalThis.fetch(`${without.base}/blocks`)).json();
		assert.ok(!blocks.some((/** @type {any} */ b) => b.chain === 'ethereum' || b.chain === 'base'));
		assert.equal((await preview(without.base)).status, 400);
		assert.doesNotMatch(await (await globalThis.fetch(`${without.base}/llms.txt`)).text(), /"base"|ethereum, base/);
	} finally {
		without.close();
	}
	/** @type {string[]} */
	const lines = [];
	// Alchemy is not reachable here: the preview fails as a 502, with the host at most.
	const offline = /** @type {typeof globalThis.fetch} */ (async () => { throw new TypeError('fetch failed'); });
	const withKey = await serve(createApp({ paywall: { middleware: null, info }, deps: { ...deps, fetch: offline, alchemyKey: key }, log: (l) => lines.push(l), web: null }));
	try {
		const answers = [];
		const blocks = await (await globalThis.fetch(`${withKey.base}/blocks`)).text();
		answers.push(blocks);
		assert.deepEqual(JSON.parse(blocks).blocks.filter((/** @type {any} */ b) => b.needs).map((/** @type {any} */ b) => b.chain), ['ethereum', 'base']);
		const llms = await (await globalThis.fetch(`${withKey.base}/llms.txt`)).text();
		answers.push(llms);
		assert.match(llms, /"base"/);
		const p = await preview(withKey.base);
		answers.push(await p.text());
		assert.equal(p.status, 502);
		answers.push(await (await globalThis.fetch(`${withKey.base}/blocks/base/check`)).text());
		assert.equal(JSON.parse(answers[3]).ok, false);
		assert.ok(!(answers.join('\n') + lines.join('\n')).includes(key), 'the key is in no answer and no log line');
	} finally {
		withKey.close();
	}
});

test('the files by mail: queued once the answer is out, stable subject and file names, the address in no log line', async () => {
	const lines = [];
	const sent = [];
	let done;
	const delivered = new Promise((r) => (done = r));
	const mailer = { send: async (m) => void (sent.push(m), done()) };
	const { base, close } = await serve(createApp({ paywall: { middleware: null, info: { mode: 'none' } }, deps, log: (l) => lines.push(l), mailer, publicUrl: 'https://eigenbeleg.example.org' }));
	try {
		const home = await (await globalThis.fetch(base + '/', { headers: { accept: 'application/json' } })).json();
		assert.match(home.mail, /^the files by mail/);
		assert.match(home.request.email, /^belege@example\.org/);
		assert.match(await (await globalThis.fetch(base + '/llms.txt')).text(), /"email": "belege@example\.org",\s+optional: the files also by mail/);

		const r = await post(base, { ...job, format: 'json', document: 'beide', email: 'belege@example.org', language: 'de' });
		assert.equal(r.status, 200);
		assert.equal(r.headers.get('x-eigenbeleg-mail'), 'queued');
		const body = await r.json();
		assert.equal(body.mail, 'queued');
		assert.ok(body.pdf, 'the files are in the answer as well');
		await delivered;
		assert.equal(sent.length, 1);
		const [m] = sent;
		assert.equal(m.to, 'belege@example.org');
		assert.equal(m.subject, 'Eigenbelege EB-2026-042 – EB-2026-066 · near mainnet · 2026-11-01');
		assert.deepEqual(m.attachments.map((a) => a.filename), ['EB-2026-042.pdf', 'KA-2026-11-01.pdf', 'EB-2026-042.csv']);
		assert.equal(m.attachments[0].content.subarray(0, 8).toString(), '%PDF-1.7');
		// A friendly note: greeting, what is attached (file by file), what to do, where it came from; HTML with the same words.
		assert.match(m.text, /^Guten Tag,\n\nanbei die Eigenbelege und den Kontoauszug für near \(mainnet\), 2026-11-01, als PDF\/A/);
		assert.match(m.text, /- EB-2026-042\.pdf: \d+ Eigenbelege \(\d+ Positionen, [\d.]+ EUR\)/);
		assert.match(m.text, /- KA-2026-11-01\.pdf: Kontoauszug für relay\.aurora – NEAR: Anfangsbestand .*, Endbestand .*, mit der Chain abgestimmt/);
		assert.match(m.text, /- EB-2026-042\.csv: alle Bewegungen/);
		assert.match(m.text, /So geht es weiter:\n- Eigenbelege ausdrucken, prüfen und unterschreiben/);
		assert.match(m.text, /Erstellt von der Eigenbeleg-API.*\nFür Menschen, kostenlos im Browser: https:\/\/eigenbeleg\.example\.org\/ui\/\nQuellcode \(AGPL-3\.0-or-later\): https:\/\/github\.com\/Le-Space\/eigenbeleg-agent$/);
		assert.doesNotMatch(m.text, /Musterstraße/, 'the postal address is on the documents, not in the mail');
		assert.doesNotMatch(m.text, /Made by the Eigenbeleg API|Abo/, 'one language per mail, and no subscription note on a single purchase');
		assert.match(m.html, /<!doctype html>/);
		assert.match(m.html, /Guten Tag,<\/p>/);
		assert.match(m.html, /<td[^>]*>KA-2026-11-01\.pdf<\/td><td[^>]*>Kontoauszug für relay\.aurora/);
		assert.match(m.html, /href="https:\/\/eigenbeleg\.example\.org\/ui\/"/);
		// English is the default; the language is checked like every field.
		assert.equal((await post(base, { ...job, language: 'fr' })).status, 400);
		// The documents' currency is checked like every field, and the 400 lists the codes.
		const badCurrency = await post(base, { ...job, currency: 'JPY' });
		assert.equal(badCurrency.status, 400);
		assert.match((await badCurrency.json()).error, /^currency: one of EUR, USD, CHF, GBP, SEK, NOK, DKK, PLN, CZK, HUF, RON, ISK, TRY, RUB/);
		const { composeMail } = await import('../src/mail.js');
		const summary = { eigenbelege: ['EB-2026-042'], number: 'EB-2026-042', period: { from: '2026-11-01', to: '2026-11-30' }, chain: 'near', network: 'mainnet', transactions: 1, positions: 1, totalEur: '0.01', kontoauszuege: [{ number: 'KA-2026-11-01', account: 'relay.aurora', assets: [{ asset: 'NEAR', opening: '1', closing: '1', reconciled: true }] }] };
		const en = composeMail({ ...job, email: 'belege@example.org', language: 'en', document: 'kontoauszug' }, { summary, pdf: null, csv: null, statements: [] });
		assert.equal(en.subject, 'Kontoauszug KA-2026-11-01 · near mainnet · 2026-11-01 to 2026-11-30');
		assert.match(en.text, /^Hello,\n\nattached the account statement \(Kontoauszug\) for near \(mainnet\), 2026-11-01 to 2026-11-30, as PDF\/A for the books\. The documents are in German/);
		assert.match(en.text, /- KA-2026-11-01\.pdf: account statement \(Kontoauszug\) for relay\.aurora – NEAR: opening balance 1, closing balance 1, reconciled with the chain/);
		assert.match(en.text, /What to do next:\n- File the statement like a bank statement/);
		assert.doesNotMatch(en.text, /sign the Eigenbelege/, 'no signing hint without Eigenbelege');
		assert.match(en.text, /Made by the Eigenbeleg API/);
		assert.doesNotMatch(en.text, /Erstellt von|Guten Tag/);
		// What comes from the chain or the request is escaped in the HTML.
		const hostile = composeMail({ ...job, email: 'belege@example.org', language: 'en', document: 'kontoauszug' }, { summary: { ...summary, kontoauszuege: [{ ...summary.kontoauszuege[0], account: '<img src=x onerror=alert(1)>' }] }, pdf: null, csv: null, statements: [] });
		assert.doesNotMatch(hostile.html, /<img/);
		assert.match(hostile.html, /&lt;img src=x onerror=alert\(1\)&gt;/);

		const pdf = await post(base, { ...job, email: 'belege@example.org' });
		assert.equal(pdf.status, 200);
		assert.equal(pdf.headers.get('x-eigenbeleg-mail'), 'queued');
		await pdf.arrayBuffer();

		assert.equal((await post(base, { ...job, email: 'nobody' })).status, 400);
		assert.equal((await globalThis.fetch(`${base}/eigenbeleg/preview`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...job, payer: undefined, email: 'belege@example.org' }) })).status, 400);
		assert.ok(lines.every((l) => !/belege@|example\.org/.test(l)), 'the address is in no log line');
	} finally {
		close();
	}
});

test('without SMTP the API offers no mail: email is refused before any payment, GET / says so', async () => {
	const { base, close } = await serve(createApp({ paywall: { middleware: null, info: { mode: 'none' } }, deps, log: () => {} }));
	try {
		const r = await post(base, { ...job, email: 'belege@example.org' });
		assert.equal(r.status, 400);
		assert.match((await r.json()).error, /sends no mail/);
		const home = await (await globalThis.fetch(base + '/', { headers: { accept: 'application/json' } })).json();
		assert.equal(home.mail, 'not offered by this instance');
		assert.equal(home.request.email, null);
		assert.match(await (await globalThis.fetch(base + '/llms.txt')).text(), /optional \(not offered by this instance\)/);
	} finally {
		close();
	}
});

test('llms.txt and GET / say the paid API is for businesses only and link the terms', async () => {
	const { createApp, TERMS_PATH } = await import('../src/app.js');
	const app = createApp({ paywall: { middleware: null, info: { mode: 'none' } }, deps, log: () => {}, web: null });
	const server = app.listen(0, '127.0.0.1');
	await new Promise((r) => server.once('listening', r));
	try {
		const { port } = /** @type {any} */ (server.address());
		const text = await (await globalThis.fetch(`http://127.0.0.1:${port}/llms.txt`)).text();
		assert.match(text, /\*\*Businesses only\.\*\* The paid API sells to businesses \(§ 14 BGB/);
		assert.ok(text.includes(`http://127.0.0.1:${port}${TERMS_PATH}`), 'the terms URL');
		assert.match(text, /19% German VAT/);
		const root = await (await globalThis.fetch(`http://127.0.0.1:${port}/`, { headers: { accept: 'application/json' } })).json();
		assert.equal(root.terms, TERMS_PATH);
		assert.match(root.customers, /^businesses only \(§ 14 BGB\)/);
	} finally {
		server.close();
	}
});

test('the test route: testnet data only, its own testnet 402, TEST- files, limits; the main 402 never offers testnet', async () => {
	const { TESTNET_MAX_DAYS } = await import('../src/app.js');
	/** A fake facilitator for one network, and the 402 accept it gives. */
	const fakePaywall = (/** @type {string} */ network, /** @type {string} */ route, /** @type {string} */ payTo) => {
		const facilitator = {
			verify: async () => ({ isValid: true, payer: 'agent.testnet' }),
			settle: async () => ({ success: true, transaction: 'TXHASH', network, payer: 'agent.testnet' }),
			getSupported: async () => ({ kinds: [{ x402Version: 2, scheme: 'exact', network }], extensions: [], signers: {} })
		};
		const server = new x402ResourceServer(/** @type {any} */ (facilitator)).register(/** @type {any} */ (network), new ExactNearScheme());
		return paymentMiddleware(/** @type {any} */ ({ [route]: { accepts: [{ scheme: 'exact', price: '$0.10', network, payTo, maxTimeoutSeconds: 120 }] } }), server);
	};
	const sent = [];
	const mailer = { send: async (m) => void sent.push(m) };
	const testnet = { middleware: fakePaywall('near:testnet', 'POST /testnet/eigenbeleg', 'wolkenfabrik-test.testnet'), info: { mode: 'x402', testnet: true, accepts: [{ network: 'near:testnet', price: '$0.10', payTo: 'wolkenfabrik-test.testnet' }] } };
	const paywall = { middleware: fakePaywall('near:mainnet', 'POST /eigenbeleg', 'wolkenfabrik.near'), info: { mode: 'x402' } };
	const { base, close } = await serve(createApp({ paywall, testnet, deps, log: () => {}, mailer, testnetLimit: { max: 8, windowMs: 60_000 }, testnetMailsPerDay: 1 }));
	const tpost = (body, headers = {}) => globalThis.fetch(`${base}/testnet/eigenbeleg`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
	const required = (/** @type {Response} */ r) => JSON.parse(Buffer.from(r.headers.get('payment-required') ?? '', 'base64').toString());
	const paid = (/** @type {Response} */ r) => ({ 'PAYMENT-SIGNATURE': Buffer.from(JSON.stringify({ x402Version: 2, resource: required(r).resource, accepted: required(r).accepts[0], payload: { signedDelegateAction: 'AAAA' } })).toString('base64') });
	const tjob = { ...job, network: 'testnet' };
	try {
		// 1: mainnet data is refused before any price is named: testnet USDC never buys a mainnet document.
		const mainnet = await tpost(job);
		assert.equal(mainnet.status, 400);
		assert.match((await mainnet.json()).error, /testnet addresses only/);
		// 2: a chain without a testnet here, 3: a period longer than the test route's.
		assert.equal((await tpost({ ...tjob, chain: 'aleph', addresses: ['0x1111111111111111111111111111111111111111'], period: { month: '2026-10' } })).status, 400);
		const long = await tpost({ ...tjob, period: { from: '2026-09-01', to: '2026-10-31' } });
		assert.equal(long.status, 400);
		assert.match((await long.json()).error, new RegExp(`at most ${TESTNET_MAX_DAYS} days`));

		// 4: the test route's 402 offers testnet USDC only, to its own recipient.
		const unpaid = await tpost(tjob);
		assert.equal(unpaid.status, 402);
		assert.equal(unpaid.headers.get('x-eigenbeleg-testnet'), 'test only, no value');
		assert.deepEqual(required(unpaid).accepts.map((a) => [a.network, a.payTo]), [['near:testnet', 'wolkenfabrik-test.testnet']]);
		// The main route's 402 offers no testnet network.
		const main = await post(base, job);
		assert.equal(main.status, 402);
		assert.deepEqual(required(main).accepts.map((a) => a.network), ['near:mainnet']);

		// 5: paid: TEST- file name; the JSON says what it is; the mail's subject says [TESTNET].
		const pdf = await tpost(tjob, paid(unpaid));
		assert.equal(pdf.status, 200);
		assert.match(pdf.headers.get('content-disposition') ?? '', /filename="TEST-EB-2026-042\.pdf"/);
		const r6 = await tpost({ ...tjob, format: 'json', email: 'belege@example.org' });
		const j = await (await tpost({ ...tjob, format: 'json', email: 'belege@example.org' }, paid(r6))).json();
		assert.equal(j.network, 'testnet');
		assert.match(j.testnet, /test only, no value/);
		await new Promise((r) => setTimeout(r, 20));
		assert.equal(sent.length, 1);
		assert.match(sent[0].subject, /^\[TESTNET\] /);
		// 6: one mail a day here; the next asks are refused, without mail they go on.
		const over = await tpost({ ...tjob, email: 'belege@example.org' });
		assert.equal(over.status, 400);
		assert.match((await over.json()).error, /at most 1 mails a day/);

		// 7: GET / and llms.txt say what the test route is.
		const home = await (await globalThis.fetch(base + '/', { headers: { accept: 'application/json' } })).json();
		assert.equal(home.testnet.endpoint ?? 'POST /testnet/eigenbeleg', 'POST /testnet/eigenbeleg');
		assert.match(home.testnet.what, /testnet addresses only/);
		assert.match(await (await globalThis.fetch(base + '/llms.txt')).text(), /## Test \(testnet\)\n\n- POST http:\/\/127\.0\.0\.1:\d+\/testnet\/eigenbeleg: the same documents for testnet addresses only/);

		assert.ok((await (await globalThis.fetch(base + '/testnet/blocks')).json()).blocks.length, 'the API base /testnet has the blocks too');
		assert.deepEqual((await (await globalThis.fetch(base + '/blocks')).json()).currencies, CURRENCIES, 'and the currencies a document can be in');
		// 8: the per-IP limit counts the 402s too (8 above, so the 9th is too many).
		const limited = await tpost(tjob);
		assert.equal(limited.status, 429);
		assert.ok(Number(limited.headers.get('retry-after')) > 0);
	} finally {
		close();
	}
});

test('without a testnet paywall the test route is off: 404, and GET / and llms.txt say so', async () => {
	const { base, close } = await serve(createApp({ paywall: { middleware: null, info: { mode: 'none' } }, deps, log: () => {} }));
	try {
		const r = await globalThis.fetch(`${base}/testnet/eigenbeleg`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...job, network: 'testnet' }) });
		assert.equal(r.status, 404);
		assert.equal((await (await globalThis.fetch(base + '/', { headers: { accept: 'application/json' } })).json()).testnet, 'not offered by this instance');
		assert.doesNotMatch(await (await globalThis.fetch(base + '/llms.txt')).text(), /## Test/);
	} finally {
		close();
	}
});

test('GET / and llms.txt name where to get help, and that Le Space never asks for keys', async () => {
	const { base, close } = await serve(createApp({ paywall: { middleware: null, info: { mode: 'none' } }, deps, log: () => {} }));
	try {
		const home = await (await globalThis.fetch(base + '/', { headers: { accept: 'application/json' } })).json();
		assert.equal(home.support.help, 'eigenbeleg@le-space.de');
		assert.equal(home.support.payments, 'support@le-space.de');
		assert.equal(home.support.page, '/ui/#hilfe');
		const text = await (await globalThis.fetch(base + '/llms.txt')).text();
		assert.match(text, /- Help: eigenbeleg@le-space\.de; payments, invoices and credits: support@le-space\.de\./);
		assert.match(text, /Le Space never asks for a seed phrase, passkey, private key or token/);
	} finally {
		close();
	}
});

test('/.well-known/security.txt (RFC 9116): the mail, an Expires within a year, the policy at /security, which is served', async () => {
	const { base, close } = await serve(createApp({ paywall: { middleware: null, info: { mode: 'none' } }, deps, log: () => {}, publicUrl: 'https://eigenbeleg.example.org' }));
	try {
		const r = await globalThis.fetch(base + '/.well-known/security.txt');
		assert.equal(r.status, 200);
		assert.match(r.headers.get('content-type') ?? '', /^text\/plain; charset=utf-8/);
		const text = await r.text();
		assert.match(text, /^Contact: mailto:security@le-space\.de$/m);
		assert.equal((text.match(/^Contact: /gm) ?? []).length, 1, 'the mail only: a report is private, and the repository is public');
		assert.match(text, /^Canonical: https:\/\/eigenbeleg\.example\.org\/\.well-known\/security\.txt$/m);
		assert.match(text, /^Policy: https:\/\/eigenbeleg\.example\.org\/security$/m);
		const page = await globalThis.fetch(base + '/security');
		assert.equal(page.status, 200);
		assert.match(page.headers.get('content-type') ?? '', /^text\/html/);
		assert.match(page.headers.get('content-security-policy') ?? '', /default-src 'none'/);
		const html = await page.text();
		assert.match(html, /<h1>Sicherheit<\/h1>/);
		assert.match(html, /<h1>Security<\/h1>/);
		const expires = Date.parse(/^Expires: (\S+)$/m.exec(text)?.[1] ?? '');
		const now = deps.now().getTime();
		assert.ok(expires > now && expires - now < 365 * 86_400_000, 'in the future, less than a year ahead');
	} finally {
		close();
	}
});

test('llms.txt explains signing only for the networks offered', async () => {
	const info = { mode: 'x402', scheme: 'exact', accepts: [{ network: 'near:mainnet', name: 'NEAR', asset: 'USDC (NEP-141)', price: '$0.10', payTo: 'example.near' }] };
	const { base, close } = await serve(createApp({ paywall: { middleware: null, info }, deps, log: () => {}, web: null, publicUrl: 'https://eigenbeleg.example.org' }));
	try {
		const text = await (await globalThis.fetch(base + '/llms.txt')).text();
		assert.match(text, /On NEAR: one NEP-366 delegate action/);
		assert.doesNotMatch(text, /On Base or Ethereum|transferWithAuthorization|@x402\/evm/);
		assert.match(text, /@x402\/fetch with @x402\/near \(JavaScript\)/);
	} finally {
		close();
	}
});

test('the test phase is said wherever documents are offered or delivered: GET /, llms.txt, the preview, the answer and its header', async () => {
	const { PILOT_NOTICE } = await import('../src/app.js');
	assert.match(PILOT_NOTICE, /^Test phase \(pilot\): .*eigenbeleg@le-space\.de\.$/);
	const { base, close } = await serve(createApp({ paywall: { middleware: null, info: { mode: 'none' } }, deps, log: () => {}, web: null }));
	try {
		assert.equal((await (await globalThis.fetch(base + '/', { headers: { accept: 'application/json' } })).json()).pilot, PILOT_NOTICE);
		assert.ok((await (await globalThis.fetch(base + '/llms.txt')).text()).includes(`**Test phase (pilot).** The documents may contain errors. Check every document`));
		const { payer: _payer, ...body } = job;
		const p = await preview(base, body);
		assert.equal(p.status, 200);
		assert.equal((await p.json()).notice, PILOT_NOTICE);
		const pdf = await post(base, job);
		assert.equal(pdf.headers.get('x-eigenbeleg-notice'), PILOT_NOTICE);
		assert.equal((await (await post(base, { ...job, format: 'json' })).json()).notice, PILOT_NOTICE);
	} finally {
		close();
	}
});

test('documentLanguage: English documents on request, named in llms.txt and the schema; German by default', async () => {
	const { base, close } = await serve(createApp({ paywall: { middleware: null, info: { mode: 'none' } }, deps, log: () => {}, web: null }));
	try {
		const llms = await (await globalThis.fetch(base + '/llms.txt')).text();
		assert.match(llms, /"documentLanguage": "de" \| "en"/);
		assert.match(llms, /- \*\*Language of the documents\*\* \(`documentLanguage`, German by default\)/);
		assert.doesNotMatch(llms, /German whatever is asked for/);
		const en = await (await post(base, { ...job, format: 'json', documentLanguage: 'en' })).json();
		assert.equal(en.documentLanguage, 'en');
		assert.ok(en.csv.startsWith('﻿Receipt number;'));
		const de = await (await post(base, { ...job, format: 'json' })).json();
		assert.equal(de.documentLanguage, 'de');
		assert.ok(de.csv.startsWith('﻿Belegnummer;'));
		assert.equal((await post(base, { ...job, documentLanguage: 'fr' })).status, 400);
		const openapi = await (await globalThis.fetch(base + '/openapi.json')).json();
		assert.ok(JSON.stringify(openapi).includes('"documentLanguage":{"type":"string","enum":["de","en"]'));
	} finally {
		close();
	}
});

test('no Eigenbeleg needed (#116): refused before the 402 and never charged; both give the statement at its price', async () => {
	const settled = [];
	const facilitator = {
		verify: async () => ({ isValid: true, payer: 'agent.testnet' }),
		settle: async (/** @type {any} */ payload) => {
			settled.push(payload);
			return { success: true, transaction: 'TXHASH', network: 'near:testnet', payer: 'agent.testnet' };
		},
		getSupported: async () => ({ kinds: [{ x402Version: 2, scheme: 'exact', network: 'near:testnet' }], extensions: [], signers: {} })
	};
	const server = new x402ResourceServer(/** @type {any} */ (facilitator)).register('near:testnet', new ExactNearScheme());
	// Priced by the document, as paywall.js does: the statement $0.10, the Eigenbelege $0.005, both the sum.
	const price = (/** @type {any} */ context) => ({ kontoauszug: '$0.10', eigenbelege: '$0.005', beide: '$0.105' })[documentIn(context)];
	const middleware = paymentMiddleware(
		/** @type {any} */ ({ 'POST /eigenbeleg': { accepts: [{ scheme: 'exact', price, network: 'near:testnet', payTo: 'eigenbeleg.testnet', maxTimeoutSeconds: 120 }], description: 'Eigenbeleg' } }),
		server
	);
	const { base, close } = await serve(createApp({ paywall: { middleware, info: { mode: 'near' } }, deps, log: () => {} }));
	const { includeKinds: _, ...plain } = job;
	const sign = (/** @type {Response} */ r) => {
		const required = JSON.parse(Buffer.from(r.headers.get('payment-required') ?? '', 'base64').toString());
		return { 'PAYMENT-SIGNATURE': Buffer.from(JSON.stringify({ x402Version: 2, resource: required.resource, accepted: required.accepts[0], payload: { signedDelegateAction: 'AAAA' } })).toString('base64') };
	};
	try {
		// The Eigenbelege alone, no kind, on a chain without the contract heuristic: 422 with the sentence, no price named,
		// nothing settled – also with a payment sent along.
		const hedera = { ...plain, chain: 'hedera', addresses: ['0.0.1234'] };
		for (const headers of [{}, { 'PAYMENT-SIGNATURE': 'e30=' }]) {
			const r = await post(base, hedera, headers);
			assert.equal(r.status, 422);
			assert.equal(r.headers.get('payment-required'), null);
			const answer = await r.json();
			assert.equal(answer.code, 'no-eigenbeleg-needed');
			assert.match(answer.error, /^Für diesen Zeitraum ist kein Eigenbeleg nötig: Gebühren, Erträge, Depots und Tausch belegt der Kontoauszug\./);
		}
		// The free preview says the same.
		const preview = await globalThis.fetch(`${base}/eigenbeleg/preview`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...hedera, payer: undefined }) });
		assert.equal(preview.status, 422);
		assert.equal((await preview.json()).code, 'no-eigenbeleg-needed');

		// NEAR has the contract heuristic: the Eigenbelege alone are priced, and once read – only fees in this day, no
		// payment to a contract – 422 before settlement, with why. Nothing settled.
		const alone = await post(base, plain);
		assert.equal(alone.status, 402);
		const read = await post(base, plain, sign(alone));
		assert.equal(read.status, 422);
		const readAnswer = await read.json();
		assert.equal(readAnswer.code, 'no-eigenbeleg-in-period');
		assert.match(readAnswer.error, /keine Zahlung ging ohne Gegenwert an einen Vertrag/);
		assert.equal(settled.length, 0);

		// Both, no kind: priced as both; the answer is the statement alone, with why.
		const both = { ...plain, format: 'json', document: 'beide', language: 'de' };
		const unpaid = await post(base, both);
		assert.equal(unpaid.status, 402);
		assert.equal(JSON.parse(Buffer.from(unpaid.headers.get('payment-required') ?? '', 'base64').toString()).accepts[0].amount, '105000', '$0.105, both');
		const paid = await post(base, both, sign(unpaid));
		assert.equal(paid.status, 200);
		const answer = await paid.json();
		assert.equal(answer.noEigenbeleg, NO_CONSUMPTION.de);
		assert.deepEqual(answer.eigenbelege, []);
		assert.ok(!answer.pdf && answer.kontoauszuegePdf.length === 1);
		assert.match(answer.csv, /;nein;Netzwerkgebühr – belegt durch den Kontoauszug;NG-2026-11-NEAR\r\n/, 'every fee stays a line, naming its collective line (belege#1044)');
		assert.equal(settled.length, 1);

		// Kinds named, none of them in the period: 422 once read, and the payment is not settled.
		const none = { ...plain, includeKinds: ['swap'] };
		const asked = await post(base, none);
		assert.equal(asked.status, 402);
		const empty = await post(base, none, sign(asked));
		assert.equal(empty.status, 422);
		assert.equal((await empty.json()).code, 'no-eigenbeleg-in-period');
		assert.equal(settled.length, 1, 'nothing more settled');

		// includeKinds keeps working: the fees on Eigenbelege, at the Eigenbelege' price.
		const fees = { ...plain, includeKinds: ['fee'] };
		const feesUnpaid = await post(base, fees);
		assert.equal(JSON.parse(Buffer.from(feesUnpaid.headers.get('payment-required') ?? '', 'base64').toString()).accepts[0].amount, '5000');
		const feesPaid = await post(base, fees, sign(feesUnpaid));
		assert.equal(feesPaid.status, 200);
		assert.equal(feesPaid.headers.get('content-type'), 'application/pdf');
		assert.equal(settled.length, 2);
	} finally {
		close();
	}
});

test('format zip: every file in one ZIP, HINWEIS.txt first, in the documents’ language, with no address, amount or name', async () => {
	const { unzipSync } = await import('fflate');
	const build = { version: '0.2.0', commit: 'abcdef0123456789abcdef0123456789abcdef01', date: '2026-11-05T10:00:00.000Z' };
	const { base, close } = await serve(createApp({ paywall: { middleware: null, info: { mode: 'none' } }, deps, build, log: () => {}, web: null, publicUrl: 'https://eigenbeleg.example.org' }));
	const decode = (/** @type {Uint8Array} */ b) => new TextDecoder('utf-8', { ignoreBOM: true }).decode(b);
	try {
		const r = await post(base, { ...job, format: 'zip', document: 'beide' });
		assert.equal(r.status, 200);
		assert.equal(r.headers.get('content-type'), 'application/zip');
		assert.match(r.headers.get('content-disposition') ?? '', /filename="EB-2026-042\.zip"/);
		assert.ok(r.headers.get('x-eigenbeleg-notice'));
		const entries = unzipSync(new Uint8Array(await r.arrayBuffer()));
		assert.deepEqual(Object.keys(entries), ['HINWEIS.txt', 'EB-2026-042.pdf', 'KA-2026-11-01.pdf', 'EB-2026-042.csv']);
		const text = decode(entries['HINWEIS.txt']);
		assert.match(text, /^﻿HINWEIS ZU DIESEN DOKUMENTEN\r\n\r\nTestphase \(Pilot\): /);
		for (const line of ['Adressen: 1', 'Erstellt am: 2026-11-06T10:00:00.000Z', 'Version: 0.2.0, commit abcdef012345', 'Bedingungen (AGB, Ziffern 3, 9 und 9a): https://eigenbeleg.example.org/ui/#agb', 'eigenbeleg@le-space.de']) assert.ok(text.includes(line), line);
		for (const secret of ['relay.aurora', 'Wolkenfabrik', 'Musterstraße', '€', 'EUR']) assert.ok(!text.includes(secret), secret);

		const en = unzipSync(new Uint8Array(await (await post(base, { ...job, format: 'zip', document: 'kontoauszug', documentLanguage: 'en' })).arrayBuffer()));
		assert.deepEqual(Object.keys(en), ['NOTICE.txt', 'KA-2026-11-01.pdf', 'KA-2026-11-01.csv']);
		assert.match(decode(en['NOTICE.txt']), /^﻿NOTICE ON THESE DOCUMENTS\r\n\r\nTest phase \(pilot\): /);

		assert.match(await (await globalThis.fetch(base + '/llms.txt')).text(), /`format` zip gives every file in one ZIP, first HINWEIS\.txt/);
	} finally {
		close();
	}
});

test('the agent\'s ledger on Hedera: a page and JSON where the instance keeps one, 404 where not, 502 when the Mirror Node fails', async () => {
	const entry = { at: '2026-12-05T10:00:03.000Z', kind: 'revenue', what: 'sold: documents', asset: 'HBAR', assetId: '0.0.0', amount: '0.05', balance: '0.05', transaction: '0.0.7162784-1796472000-000000001', hashscan: 'https://hashscan.io/testnet/transaction/0.0.7162784%401796472000.000000001', counterparty: '0.0.5678' };
	const info = { network: 'hedera:testnet', account: '0.0.1234', topic: '0.0.4321', written: true, hashscan: { account: 'https://hashscan.io/testnet/account/0.0.1234', topic: 'https://hashscan.io/testnet/topic/0.0.4321' } };
	let fail = false;
	const ledger = { info, read: async () => (fail ? Promise.reject(new Error('the Mirror Node answered 503 at /api/v1/transactions')) : { agent: info.account, network: info.network, topic: info.topic, hashscan: info.hashscan, source: 'test', entries: [entry], unconfirmed: [], summary: { HBAR: { assetId: '0.0.0', revenue: '0.05', cost: '0', profit: '0.05', balance: '0.05' } }, counts: { revenue: 1, cost: 0 } }) };
	const paywall = { middleware: null, info: { mode: 'none' } };
	const off = await serve(createApp({ paywall, deps, log: () => {} }));
	try {
		assert.equal((await globalThis.fetch(off.base + '/ledger.json')).status, 404);
		assert.equal((await globalThis.fetch(off.base + '/ledger')).status, 404);
		assert.equal((await (await globalThis.fetch(off.base + '/', { headers: { accept: 'application/json' } })).json()).ledger, 'not kept by this instance');
	} finally {
		off.close();
	}
	const { base, close } = await serve(createApp({ paywall, ledger, deps, log: () => {} }));
	try {
		const json = await (await globalThis.fetch(base + '/ledger.json')).json();
		assert.match(json.what, /revenue and cost ledger/);
		assert.deepEqual([json.agent, json.topic, json.entries[0].kind, json.summary.HBAR.profit], ['0.0.1234', '0.0.4321', 'revenue', '0.05']);
		const page = await globalThis.fetch(base + '/ledger');
		assert.match(page.headers.get('content-type') ?? '', /text\/html/);
		assert.match(page.headers.get('content-security-policy') ?? '', /default-src 'none'/);
		const html = await page.text();
		assert.match(html, /href="https:\/\/hashscan\.io\/testnet\/transaction\/0\.0\.7162784%401796472000\.000000001"/);
		assert.match(html, /0\.05 HBAR/);
		const home = await (await globalThis.fetch(base + '/', { headers: { accept: 'application/json' } })).json();
		assert.deepEqual([home.ledger.account, home.ledger.page], ['0.0.1234', 'GET /ledger']);
		assert.match(await (await globalThis.fetch(base + '/llms.txt')).text(), /## The agent's ledger \(Hedera\)\n\n- GET http:\/\/127\.0\.0\.1:\d+\/ledger \(a page\)/);
		fail = true;
		const down = await globalThis.fetch(base + '/ledger.json');
		assert.equal(down.status, 502);
		assert.match((await down.json()).error, /could not be read: the Mirror Node answered 503/);
	} finally {
		close();
	}
});

test('the agent\'s ledger on mainnet with the test route\'s books beside it: /ledger shows both, mainnet first; /testnet/ledger the test books alone', async () => {
	/** @param {'mainnet' | 'testnet'} net @param {string} account @param {string} topic @param {any} entry */
	const books = (net, account, topic, entry, fail = () => false) => {
		const info = { network: `hedera:${net}`, account, topic, written: true, hashscan: { account: `https://hashscan.io/${net}/account/${account}`, topic: `https://hashscan.io/${net}/topic/${topic}` } };
		return { info, read: async () => (fail() ? Promise.reject(new Error('the Mirror Node answered 503')) : { agent: account, network: info.network, topic, hashscan: info.hashscan, source: 'test', entries: [entry], unconfirmed: [], summary: { [entry.asset]: { assetId: entry.assetId, revenue: entry.amount, cost: '0', profit: entry.amount, balance: entry.amount } }, counts: { revenue: 1, cost: 0 } }) };
	};
	let testDown = false;
	const mainnet = books('mainnet', '0.0.1111', '0.0.2222', { at: '2026-12-16T10:00:00.000Z', kind: 'revenue', what: 'sold: documents', asset: 'USDC', assetId: '0.0.456858', amount: '0.005', balance: '0.005', transaction: '0.0.9-1796472000-000000001', hashscan: 'https://hashscan.io/mainnet/transaction/0.0.9%401796472000.000000001' });
	const testnetLedger = books('testnet', '0.0.3333', '0.0.4444', { at: '2026-12-05T10:00:03.000Z', kind: 'revenue', what: 'sold: documents', asset: 'HBAR', assetId: '0.0.0', amount: '0.05', balance: '0.05', transaction: '0.0.8-1796472000-000000001', hashscan: 'https://hashscan.io/testnet/transaction/0.0.8%401796472000.000000001', counterparty: '0.0.5678' }, () => testDown);
	const paywall = { middleware: null, info: { mode: 'none' } };
	const { base, close } = await serve(createApp({ paywall, ledger: mainnet, testnetLedger, deps, log: () => {} }));
	try {
		const json = await (await globalThis.fetch(base + '/ledger.json')).json();
		assert.deepEqual([json.agent, json.network, json.testnet.agent, json.testnet.network, json.testnet.json], ['0.0.1111', 'hedera:mainnet', '0.0.3333', 'hedera:testnet', '/testnet/ledger.json']);
		const page = await globalThis.fetch(base + '/ledger');
		assert.match(page.headers.get('content-security-policy') ?? '', /default-src 'none'/);
		const html = await page.text();
		const [m, t] = [html.indexOf('Hedera mainnet: the main route'), html.indexOf('Hedera testnet: the test route')];
		assert.ok(m > 0 && t > m, 'the mainnet books come first, then the testnet books');
		assert.match(html, /0\.005 USDC/);
		assert.match(html, /0\.05 HBAR/);
		assert.match(html, /never who paid/);
		assert.match(html, /href="\/testnet\/ledger\.json"/);
		const alone = await (await globalThis.fetch(base + '/testnet/ledger.json')).json();
		assert.deepEqual([alone.agent, alone.testnet], ['0.0.3333', undefined]);
		assert.doesNotMatch(await (await globalThis.fetch(base + '/testnet/ledger')).text(), /0\.005 USDC/);
		const home = await (await globalThis.fetch(base + '/', { headers: { accept: 'application/json' } })).json();
		assert.deepEqual([home.ledger.network, home.testnetLedger.network, home.testnetLedger.page], ['hedera:mainnet', 'hedera:testnet', 'GET /testnet/ledger']);
		assert.match(await (await globalThis.fetch(base + '/llms.txt')).text(), /The test route's books, on hedera:testnet: GET http:\/\/127\.0\.0\.1:\d+\/testnet\/ledger /);
		const hackathon = await (await globalThis.fetch(base + '/hackathon')).text();
		assert.match(hackathon, /href="\/testnet\/ledger\.json"/);
		assert.match(hackathon, /0\.0\.3333/);
		// One set of books down: the page shows the other and says why the first is missing.
		testDown = true;
		const partly = await globalThis.fetch(base + '/ledger');
		assert.equal(partly.status, 200);
		const text = await partly.text();
		assert.match(text, /0\.005 USDC/);
		assert.match(text, /could not be read just now: the Mirror Node answered 503/);
		assert.match((await (await globalThis.fetch(base + '/ledger.json')).json()).testnet.error, /could not be read: the Mirror Node answered 503/);
		assert.equal((await globalThis.fetch(base + '/testnet/ledger.json')).status, 502);
	} finally {
		close();
	}
});

test('a name on Ethereum mainnet states the main route (real USDC), never the test route; the hackathon page then finds the test route by URL', async () => {
	const { createEnsCard, ensRoute, expectedRecords } = await import('../src/ens-card.js');
	assert.deepEqual([ensRoute('mainnet'), ensRoute('sepolia')], ['main', 'testnet']);
	const main = [
		{ network: 'near:mainnet', asset: 'USDC (NEP-141)', payTo: 'wolkenfabrik.near' },
		{ network: 'hedera:mainnet', asset: 'USDC (HTS token 0.0.456858)', payTo: '0.0.1111' },
		{ network: 'eip155:314', asset: 'USDFC (FEVM ERC-20, EIP-3009)', payTo: '0x1111111111111111111111111111111111111111' }
	];
	const expected = expectedRecords({ publicUrl: 'https://books.example.org/', offers: main, ledger: true, route: 'main' });
	assert.equal(expected['agent-endpoint[x402]'], 'https://books.example.org');
	// Filecoin's dollar is USDFC, as the 402 names it.
	assert.equal(expected['x402-accepts'], 'near:mainnet/USDC hedera:mainnet/USDC eip155:314/USDFC');
	assert.deepEqual([expected['x402-pay-to[hedera:mainnet]'], expected['x402-pay-to[near:mainnet]']], ['0.0.1111', 'wolkenfabrik.near']);
	assert.match(expected['agent-context'], /POST https:\/\/books\.example\.org\/eigenbeleg answers 402/);
	assert.ok(!Object.values(expected).some((v) => /testnet/.test(v)), 'nothing of the test route');
	const read = async (/** @type {string} */ name) => ({ name, network: 'mainnet', address: null, records: expected, endpoint: expected['agent-endpoint[x402]'], accepts: [], payTo: {}, readAt: '2026-12-16T12:00:00.000Z' });
	const ens = createEnsCard({ name: 'books.example.eth', network: 'mainnet', expected, read: /** @type {any} */ (read), cacheMs: 0 });
	assert.equal(ens.info.resolvedOn, 'Ethereum mainnet');
	const offers = [{ network: 'hedera:testnet', payTo: '0.0.1234', asset: 'HBAR (testnet, asset 0.0.0; amounts in tinybars)', price: '0.05 HBAR', prices: { kontoauszug: '1 HBAR' } }];
	const testnet = /** @type {any} */ ({ middleware: (/** @type {any} */ _q, /** @type {any} */ _s, /** @type {any} */ next) => next(), info: { mode: 'x402', testnet: true, accepts: offers } });
	const { base, close } = await serve(createApp({ paywall: { middleware: null, info: { mode: 'none' } }, testnet, ens, deps, log: () => {} }));
	try {
		assert.equal((await (await globalThis.fetch(base + '/ens.json')).json()).matchesThisInstance, true);
		const html = await (await globalThis.fetch(base + '/hackathon')).text();
		assert.match(html, /Its name: books\.example\.eth/);
		assert.match(html, new RegExp(`npm run agent -- --api ${base.replace(/[.]/g, '\\.')}/testnet --chain hedera --network testnet`));
		assert.ok(!html.includes('--ens books.example.eth'), 'the testnet steps do not start from a mainnet name');
	} finally {
		close();
	}
});

test('the agent\'s ENS name: /ens.json reads it live against this instance\'s settings; /hackathon shows name, books and how to pay', async () => {
	const { createEnsCard, expectedRecords } = await import('../src/ens-card.js');
	const offers = [
		{ network: 'hedera:testnet', payTo: '0.0.1234', asset: 'USDC (HTS token 0.0.429274, testnet)', price: '$0.005', prices: { kontoauszug: '$0.10' } },
		{ network: 'hedera:testnet', payTo: '0.0.1234', asset: 'HBAR (testnet, asset 0.0.0; amounts in tinybars)', price: '0.05 HBAR', prices: { kontoauszug: '1 HBAR' } }
	];
	const expected = expectedRecords({ publicUrl: 'https://books.example.org/', offers, ledger: true });
	assert.equal(expected['agent-endpoint[x402]'], 'https://books.example.org/testnet');
	assert.equal(expected['x402-accepts'], 'hedera:testnet/HBAR hedera:testnet/USDC');
	assert.equal(expected['x402-pay-to[hedera:testnet]'], '0.0.1234');
	assert.match(expected['agent-context'], /books\.example\.org\/ledger\.json/);
	// The name as its owner set it: one record points at another account.
	let published = { ...expected, 'x402-pay-to[hedera:testnet]': '0.0.999', description: '<img src=x onerror=alert(1)>' };
	let fail = false;
	let reads = 0;
	const read = async (/** @type {string} */ name) => {
		reads++;
		if (fail) throw new Error(`ENS: ${name} could not be read on sepolia (HttpRequestError)`);
		return { name, network: 'sepolia', address: null, records: published, endpoint: published['agent-endpoint[x402]'], accepts: [{ network: 'hedera:testnet', asset: 'HBAR' }], payTo: { 'hedera:testnet': published['x402-pay-to[hedera:testnet]'] }, readAt: '2026-12-05T12:00:00.000Z' };
	};
	const ens = createEnsCard({ name: 'Books.Example.eth', expected, read: /** @type {any} */ (read), cacheMs: 0 });
	assert.deepEqual(ens.info, { name: 'books.example.eth', resolvedOn: 'Sepolia', app: 'https://sepolia.app.ens.domains/books.example.eth' });
	assert.throws(() => createEnsCard({ name: 'books.eth', network: /** @type {any} */ ('goerli'), expected }), /ENS_NETWORK/);
	// A failed reading is served for a while: an RPC that does not answer is not asked by every request.
	let asked = 0;
	const down = createEnsCard({ name: 'books.example.eth', expected, read: /** @type {any} */ (async () => { asked++; throw new Error('ENS: down'); }), failMs: 60_000 });
	await assert.rejects(down.read(), /down/);
	await assert.rejects(down.read(), /down/);
	assert.equal(asked, 1);
	const paywall = { middleware: null, info: { mode: 'none' } };
	const testnet = /** @type {any} */ ({ middleware: (/** @type {any} */ _q, /** @type {any} */ _s, /** @type {any} */ next) => next(), info: { mode: 'x402', testnet: true, accepts: offers } });
	const off = await serve(createApp({ paywall, deps, log: () => {} }));
	try {
		assert.equal((await globalThis.fetch(off.base + '/ens.json')).status, 404);
		const bare = await (await globalThis.fetch(off.base + '/hackathon')).text();
		assert.match(bare, /This instance has no ENS name set/);
		// Why it matters, with a source per country named and the line that it is no advice.
		assert.match(bare, /<strong>Why it matters\.<\/strong> A business that lets agents pay and earn still has to keep a record of every payment/);
		for (const country of ['Germany', 'Austria', 'United Kingdom', 'United States', 'Switzerland', 'France', 'Italy', 'Spain']) assert.ok(bare.includes(`${country}: <a href="https://`), country);
		assert.match(bare, /sourced for Germany and Austria only\. No tax advice\./);
		assert.match(bare, /keeps no ledger on Hedera/);
		assert.match(bare, /The test route with Hedera is not on/);
	} finally {
		off.close();
	}
	const { base, close } = await serve(createApp({ paywall, testnet, ens, videoUrl: 'https://video.example.org/demo', source: 'https://github.com/example/books', deps, log: () => {} }));
	try {
		const json = await (await globalThis.fetch(base + '/ens.json')).json();
		assert.equal(json.name, 'books.example.eth');
		assert.equal(json.matchesThisInstance, false);
		assert.deepEqual(json.records.filter((/** @type {any} */ r) => !r.ok).map((/** @type {any} */ r) => r.key).sort(), ['description', 'x402-pay-to[hedera:testnet]']);
		const page = await globalThis.fetch(base + '/hackathon');
		assert.match(page.headers.get('content-security-policy') ?? '', /default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; base-uri 'none'/);
		let html = await page.text();
		assert.match(html, /Its name: books\.example\.eth/);
		assert.match(html, /does not \(yet\) describe this instance/);
		assert.ok(!html.includes('<img src=x'), 'a record\'s text is escaped');
		assert.match(html, /npm run agent -- --ens books\.example\.eth --chain hedera --network testnet --address 0\.0\.1234 --from \d{4}-\d{2}-\d{2}/);
		// Navigation, the tabs without script, the country badges, the tags for a preview.
		for (const id of ['how', 'name', 'books', 'try', 'why', 'video', 'source']) assert.match(html, new RegExp(`href="#${id}"[^]*id="${id}"`), id);
		assert.ok(!/<script/i.test(html), 'no script');
		assert.match(html, /<input type="radio" name="try" id="t-curl" checked><label for="t-curl">Your own x402 client<\/label>/);
		assert.match(html, /What we never ask for:<\/strong> a seed phrase, a mainnet key, or any key in a chat/);
		assert.match(html, /Before you run or install anything/);
		assert.ok(!html.includes('exactly as section 2 says'), 'no "do what the doc says"');
		assert.match(html, /&quot;chain&quot;:&quot;hedera&quot;,&quot;network&quot;:&quot;testnet&quot;,&quot;addresses&quot;:\[&quot;0\.0\.1234&quot;\]/);
		assert.match(html, /Prompt for an AI coding agent/);
		for (const c of ['DE', 'AT', 'CH', 'FR', 'IT', 'ES', 'UK', 'US']) assert.match(html, new RegExp(`class="flag" href="https://[^"]+"[^>]*>${c}</a>`), c);
		assert.match(html, new RegExp(`<meta property="og:image" content="${base}/hackathon/og.png">`));
		assert.match(html, /<meta name="twitter:card" content="summary_large_image">/);
		assert.match(html, new RegExp(`<link rel="canonical" href="${base}/hackathon">`));
		const og = await globalThis.fetch(base + '/hackathon/og.png');
		assert.equal(og.status, 200);
		assert.equal(og.headers.get('content-type'), 'image/png');
		const png = Buffer.from(await og.arrayBuffer());
		assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1200, 630]);
		assert.match(html, /1 HBAR or \$0\.10 in USDC|\$0\.10 in USDC or 1 HBAR/);
		assert.match(html, /href="https:\/\/video\.example\.org\/demo"/);
		assert.match(html, /href="\/ledger"/);
		published = expected;
		assert.equal((await (await globalThis.fetch(base + '/ens.json')).json()).matchesThisInstance, true);
		assert.match(await (await globalThis.fetch(base + '/hackathon')).text(), /every record matches its settings/);
		const home = await (await globalThis.fetch(base + '/', { headers: { accept: 'application/json' } })).json();
		assert.deepEqual([home.ens.name, home.ens.json], ['books.example.eth', 'GET /ens.json']);
		assert.match(await (await globalThis.fetch(base + '/llms.txt')).text(), /## The agent's ENS name\n\n- books\.example\.eth \(resolved on Sepolia\)/);
		fail = true;
		const down = await globalThis.fetch(base + '/ens.json');
		assert.equal(down.status, 502);
		html = await (await globalThis.fetch(base + '/hackathon')).text();
		assert.match(html, /The name could not be read just now: ENS: books\.example\.eth could not be read on sepolia/);
		assert.ok(reads >= 5);
	} finally {
		close();
	}
});

test('the demo film from HACKATHON_FILM_DIR: served by this instance with byte ranges, shown with captions and poster, nothing from elsewhere', async () => {
	const { mkdtempSync, writeFileSync } = await import('node:fs');
	const { tmpdir } = await import('node:os');
	const { join } = await import('node:path');
	const dir = mkdtempSync(join(tmpdir(), 'film-'));
	const paywall = { middleware: null, info: { mode: 'none' } };
	const { base, close } = await serve(createApp({ paywall, deps, filmDir: dir, videoUrl: 'https://www.youtube.com/watch?v=x', log: () => {} }));
	try {
		// No film yet: the page links the video page, the routes answer 404.
		assert.equal((await globalThis.fetch(base + '/hackathon/film.mp4')).status, 404);
		assert.match(await (await globalThis.fetch(base + '/hackathon')).text(), /Watch the demo video/);
		writeFileSync(join(dir, 'film.mp4'), Buffer.from('0123456789abcdef'));
		writeFileSync(join(dir, 'film.vtt'), 'WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nHello\n');
		const page = await globalThis.fetch(base + '/hackathon');
		assert.match(page.headers.get('content-security-policy') ?? '', /media-src 'self'/);
		assert.ok(!(page.headers.get('content-security-policy') ?? '').includes('youtube'));
		const html = await page.text();
		assert.match(html, /<video controls preload="none" playsinline src="\/hackathon\/film\.mp4"><track kind="captions" src="\/hackathon\/film\.vtt" srclang="en" label="English"><\/video>/);
		assert.ok(!html.includes('poster='), 'no poster without poster.jpg');
		// The video site's page beside it, as a plain link: no embed, nothing loaded from there.
		assert.match(html, /Also on <a href="https:\/\/www\.youtube\.com\/watch\?v=x" rel="noopener noreferrer">YouTube<\/a> \(a plain link/);
		assert.ok(!/<iframe|<img[^>]+youtube|ytimg/i.test(html), 'nothing from YouTube is loaded');
		const part = await globalThis.fetch(base + '/hackathon/film.mp4', { headers: { range: 'bytes=4-7' } });
		assert.equal(part.status, 206);
		assert.equal(part.headers.get('content-type'), 'video/mp4');
		assert.equal(await part.text(), '4567');
		assert.match((await globalThis.fetch(base + '/hackathon/film.vtt')).headers.get('content-type') ?? '', /^text\/vtt/);
		assert.equal((await globalThis.fetch(base + '/hackathon/poster.jpg')).status, 404);
		assert.equal((await globalThis.fetch(base + '/hackathon/..%2F.env')).status, 404);
	} finally {
		close();
	}
});

test('an error that names a keyed URL: neither the answer nor the log carries the key', async () => {
	const key = 'Zx9TestKeyNotReal0123456789abcd';
	const keyed = `HTTP request failed. URL: https://eth-mainnet.g.alchemy.com/v2/${key}`;
	const lines = [];
	// A read that fails (the free preview answers 502 with the reason), and a bug behind the paywall (500, logged).
	const broken = { ...deps, fetch: async () => { throw new Error(keyed); } };
	const failing = (/** @type {any} */ _req, /** @type {any} */ _res, /** @type {any} */ next) => next(new Error(keyed));
	const { base, close } = await serve(createApp({ paywall: { middleware: failing, info: { mode: 'near' } }, deps: broken, log: (l) => lines.push(l), web: null }));
	try {
		const { payer: _payer, number: _number, ...free } = job;
		const preview = await globalThis.fetch(`${base}/eigenbeleg/preview`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(free) });
		const previewText = await preview.text();
		assert.equal(preview.status, 502, previewText);
		assert.ok(!previewText.includes(key), previewText);
		assert.ok(previewText.includes('[redacted]'), previewText);
		const paid = await post(base, job);
		assert.equal(paid.status, 500);
		assert.ok(!(await paid.text()).includes(key));
		assert.ok(lines.some((l) => l.includes('internal error') && l.includes('/v2/[redacted]')), lines.join('\n'));
		assert.ok(!lines.join('\n').includes(key), 'no key in the log');
	} finally {
		close();
	}
});

test('an empty request is asked to pay (402, for catalogues and agents asking the price); with a payment or a body it is checked first', async () => {
	const { createPaywall } = await import('../src/paywall.js');
	const { KeyPair } = await import('@near-js/crypto');
	let verified = 0;
	const hedera = {
		verify: async () => (verified++, { isValid: true, payer: '0.0.5678' }),
		settle: async () => ({ success: false, errorReason: 'not_in_this_test', network: 'hedera:mainnet' }),
		getSupported: async () => ({ kinds: [{ x402Version: 2, scheme: 'exact', network: 'hedera:mainnet', extra: { feePayer: '0.0.10571514' } }], extensions: [], signers: { 'hedera:*': ['0.0.10571514'] } })
	};
	// What production offers today: USDC on NEAR and on Hedera.
	const pw = await createPaywall({ mode: 'x402', production: true, networks: ['near:mainnet', 'hedera:mainnet'], payTo: 'wolkenfabrik.near', relayerId: 'relayer.near', relayerKey: KeyPair.fromRandom('ed25519').toString(), hedera: { payTo: '0.0.1234', facilitator: hedera } });
	const { base, close } = await serve(createApp({ paywall: pw, deps, log: () => {}, web: null }));
	const required = (/** @type {Response} */ r) => JSON.parse(Buffer.from(r.headers.get('payment-required') ?? '', 'base64').toString());
	const offered = (/** @type {Response} */ r) => required(r).accepts.map((/** @type {any} */ a) => [a.scheme, a.network, a.amount, a.payTo]).sort((/** @type {string[]} */ a, /** @type {string[]} */ b) => a[1].localeCompare(b[1]));
	const offer = [
		['exact', 'hedera:mainnet', '5000', '0.0.1234'],
		['exact', 'near:mainnet', '5000', 'wolkenfabrik.near']
	];
	const payment = Buffer.from(JSON.stringify({ x402Version: 2, accepted: { scheme: 'exact', network: 'hedera:mainnet' }, payload: { transaction: 'AAAA' } })).toString('base64');
	try {
		// No body at all, and an empty JSON object: the 402 with the price of the default document and what to send.
		const bare = await globalThis.fetch(`${base}/eigenbeleg`, { method: 'POST' });
		assert.equal(bare.status, 402);
		assert.deepEqual(offered(bare), offer);
		assert.ok(required(bare).extensions?.bazaar?.info?.input, 'the 402 says what to send');
		const empty = await post(base, {});
		assert.equal(empty.status, 402);
		assert.deepEqual(offered(empty), offer);
		// A GET looks: the same 402, and it buys nothing; one with a payment is told to post, never verified.
		const look = await globalThis.fetch(`${base}/eigenbeleg`);
		assert.equal(look.status, 402);
		assert.deepEqual(offered(look), offer);
		const paidLook = await globalThis.fetch(`${base}/eigenbeleg`, { headers: { 'PAYMENT-SIGNATURE': payment } });
		assert.equal(paidLook.status, 405);
		assert.equal(paidLook.headers.get('allow'), 'POST');
		// With a payment, an empty or malformed request is refused before the payment is looked at.
		for (const body of [{}, { ...job, chain: 'x' }]) {
			const r = await post(base, body, { 'PAYMENT-SIGNATURE': payment });
			assert.equal(r.status, 400, JSON.stringify(body).slice(0, 40));
		}
		// A malformed body without a payment is told what is wrong, as before.
		assert.equal((await post(base, { ...job, chain: 'x' })).status, 400);
		assert.equal(verified, 0, 'no payment was verified');
	} finally {
		close();
	}
});

test('without a paywall an empty request stays a 400, and a GET of the route a 405', async () => {
	const { base, close } = await serve(createApp({ paywall: { middleware: null, info: { mode: 'none' } }, deps, log: () => {}, web: null }));
	try {
		assert.equal((await post(base, {})).status, 400);
		const look = await globalThis.fetch(`${base}/eigenbeleg`);
		assert.equal(look.status, 405);
	} finally {
		close();
	}
});

test('llms.txt names each network the 402 offers: USDFC on Filecoin, how to sign on Hedera, Base and Filecoin, and the sale notice', async () => {
	const info = {
		mode: 'x402',
		scheme: 'exact',
		accepts: [
			{ network: 'hedera:mainnet', name: 'Hedera', asset: 'USDC (HTS token 0.0.456858)', price: '$0.005', payTo: '0.0.1234' },
			{ network: 'eip155:8453', name: 'Base', asset: 'USDC (ERC-20, EIP-3009)', price: '$0.005', payTo: '0x1111111111111111111111111111111111111111' },
			{ network: 'eip155:314', name: 'Filecoin', asset: 'USDFC (FEVM ERC-20, EIP-3009)', price: '$0.005', payTo: '0x1111111111111111111111111111111111111111' }
		]
	};
	const sales = { sale() {}, preview() {} };
	const { base, close } = await serve(createApp({ paywall: { middleware: null, info }, deps, log: () => {}, web: null, publicUrl: 'https://eigenbeleg.example.org', sales: /** @type {any} */ (sales) }));
	try {
		const text = await (await globalThis.fetch(base + '/llms.txt')).text();
		assert.match(text, /Filecoin \(eip155:314\), in USDFC: \$0\.005 to 0x1111/);
		assert.match(text, /On Base or Filecoin: one EIP-3009 `transferWithAuthorization` of USDC \(on Filecoin of USDFC\) \(the payer needs the token, no ETH or FIL\)\./);
		assert.match(text, /On Hedera \(@x402\/hedera\): a TransferTransaction of USDC/);
		assert.doesNotMatch(text, /On Base or Ethereum|On NEAR:/);
		assert.match(text, /@x402\/fetch with @x402\/evm or @x402\/hedera/);
		assert.match(text, /the operator is told of each paid request[^\n]*without any personal data/);
	} finally {
		close();
	}
});
