// The paid route described for machines (describe.js): the schema and the
// example are held to the check and to a real answer, so they cannot drift.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import express from 'express';
import { generatePrivateKey } from 'viem/accounts';
import { fixedRates } from '@le-space/eigenbeleg';
import { CURRENCIES, parseRequest } from '@eigenbeleg/pipeline';

import { createApp } from '../src/app.js';
import { createPaywall } from '../src/paywall.js';
import { REQUEST_EXAMPLE, REQUEST_SCHEMA, RESPONSE_EXAMPLE, openapi, priceRange } from '../src/describe.js';
import { recordedNear } from '../../agent/src/recorded.js';

const raw = JSON.parse(await readFile(new URL('../../../packages/pipeline/test/fixtures/relay-aurora-2026-11-01.json', import.meta.url), 'utf8'));
const deps = { fetch: recordedNear(raw), rates: fixedRates({ NEAR: '2' }), now: () => new Date('2026-11-06T10:00:00Z') };

/** @param {import('express').Express} app */
async function serve(app) {
	const server = app.listen(0, '127.0.0.1');
	await new Promise((r) => server.once('listening', r));
	const { port } = /** @type {any} */ (server.address());
	return { base: `http://127.0.0.1:${port}`, close: () => server.close() };
}

test('the example passes the check, and the schema names what the check takes', () => {
	const job = parseRequest(REQUEST_EXAMPLE, { today: '2026-11-06' });
	assert.equal(job.chain, 'near');
	assert.equal(job.format, 'json');
	// Every field of the example is in the schema; what the schema requires, the check refuses when missing.
	for (const key of Object.keys(REQUEST_EXAMPLE)) assert.ok(key in REQUEST_SCHEMA.properties, key);
	for (const key of REQUEST_SCHEMA.required) {
		const { [key]: _gone, ...rest } = /** @type {Record<string, unknown>} */ (REQUEST_EXAMPLE);
		assert.throws(() => parseRequest(rest, { today: '2026-11-06' }), undefined, key);
	}
	// The enums are the check's own.
	for (const format of REQUEST_SCHEMA.properties.format.enum) assert.doesNotThrow(() => parseRequest({ ...REQUEST_EXAMPLE, format, document: 'eigenbelege', includeKinds: ['fee'] }, { today: '2026-11-06' }));
	assert.throws(() => parseRequest({ ...REQUEST_EXAMPLE, format: 'docx' }, { today: '2026-11-06' }));
	assert.deepEqual(REQUEST_SCHEMA.properties.currency.enum, CURRENCIES);
	for (const currency of REQUEST_SCHEMA.properties.currency.enum) assert.equal(parseRequest({ ...REQUEST_EXAMPLE, currency }, { today: '2026-11-06' }).currency, currency);
	assert.throws(() => parseRequest({ ...REQUEST_EXAMPLE, currency: 'JPY' }, { today: '2026-11-06' }));
	// No real person: the made-up payer of the README.
	assert.equal(REQUEST_EXAMPLE.payer.name, 'Wolkenfabrik Hosting GmbH');
});

test('every 402 of POST /eigenbeleg says what to send; a subscription\'s does not', async () => {
	const pw = await createPaywall({ mode: 'x402', networks: ['eip155:8453'], payToEvm: '0x1111111111111111111111111111111111111111', evmRelayerKey: generatePrivateKey() });
	const app = express();
	app.post('/eigenbeleg', express.json(), /** @type {any} */ (pw.middleware), (_req, res) => res.json({ ok: true }));
	app.post('/eigenbeleg/subscribe', express.json(), /** @type {any} */ (pw.middleware), (_req, res) => res.json({ ok: true }));
	const { base, close } = await serve(app);
	try {
		const required = async (/** @type {string} */ path) => {
			const r = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
			assert.equal(r.status, 402);
			return JSON.parse(Buffer.from(r.headers.get('payment-required') ?? '', 'base64').toString());
		};
		const one = await required('/eigenbeleg');
		const info = one.extensions.bazaar.info;
		assert.equal(info.input.type, 'http');
		assert.equal(info.input.method, 'POST');
		assert.equal(info.input.bodyType, 'json');
		assert.deepEqual(info.input.body, REQUEST_EXAMPLE);
		assert.deepEqual(info.output.example, RESPONSE_EXAMPLE);
		assert.ok(JSON.stringify(one.extensions.bazaar.schema).includes('"addresses"'), 'the body\'s schema travels with it');
		assert.equal(one.accepts[0].network, 'eip155:8453', 'the payment itself is as before');
		assert.equal((await required('/eigenbeleg/subscribe')).extensions?.bazaar, undefined);
	} finally {
		close();
	}
});

test('what a catalogue reads of the route describes it: the provider, under 500 characters, no instruction to a reader, an icon', async () => {
	const { DESCRIPTION, ICON_PATH } = await import('../src/paywall.js');
	// Coinbase's facilitator refuses a payment whose route description is longer; its catalogue wants the provider named.
	assert.ok(DESCRIPTION.length <= 500, `${DESCRIPTION.length} characters`);
	assert.match(DESCRIPTION, /Le Space UG/);
	assert.match(DESCRIPTION, /Paid per request/);
	// A text that could be read as an instruction to an agent keeps a route out of the catalogue: every sentence of
	// the description and of the schema says what something is. This is a list of the usual openings, not a proof.
	const texts = [DESCRIPTION];
	(function walk(/** @type {any} */ node) {
		if (!node || typeof node !== 'object') return;
		if (typeof node.description === 'string') texts.push(node.description);
		for (const v of Object.values(node)) walk(v);
	})(REQUEST_SCHEMA);
	assert.ok(texts.length > 20);
	const telling = /^(please\b|ask\b|send\b|sign\b|call\b|use\b|check\b|try\b|always\b|you\b|ignore\b|do not\b|don't\b|make sure\b|remember\b|pay\b|buy\b|tell\b|run\b|fetch\b|visit\b|go to\b)/i;
	for (const text of texts) {
		for (const sentence of text.split(/(?<=[.:;!?])\s+/)) assert.ok(!telling.test(sentence.trim()), `reads as an instruction: "${sentence}"`);
		assert.ok(!/\b(you must|you should|your (agent|system|instructions)|ignore (all|any|previous)|system prompt)\b/i.test(text), text);
	}

	// The icon: only where the instance knows its public address, a PNG of the web UI; nothing else of the 402 changes.
	const settings = { mode: /** @type {const} */ ('x402'), networks: ['eip155:8453'], payToEvm: '0x1111111111111111111111111111111111111111', evmRelayerKey: generatePrivateKey() };
	/** @param {Awaited<ReturnType<typeof createPaywall>>} pw */
	const resourceOf = async (pw) => {
		const app = express();
		app.post('/eigenbeleg', express.json(), /** @type {any} */ (pw.middleware), (_req, res) => res.json({ ok: true }));
		const { base, close } = await serve(app);
		try {
			const r = await fetch(`${base}/eigenbeleg`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
			return JSON.parse(Buffer.from(r.headers.get('payment-required') ?? '', 'base64').toString()).resource;
		} finally {
			close();
		}
	};
	const plain = await resourceOf(await createPaywall(settings));
	assert.deepEqual([plain.description, plain.mimeType, plain.iconUrl], [DESCRIPTION, 'application/pdf', undefined]);
	const named = await resourceOf(await createPaywall({ ...settings, publicUrl: 'https://eigenbeleg.example/' }));
	assert.deepEqual([named.description, named.iconUrl], [DESCRIPTION, `https://eigenbeleg.example${ICON_PATH}`]);
	assert.equal((await resourceOf(await createPaywall({ ...settings, publicUrl: 'http://localhost:8080' }))).iconUrl, undefined);
});

test('GET /openapi.json: the routes, the body, the price of this instance; the example is a real answer\'s shape', async () => {
	const info = { mode: 'x402', accepts: [{ network: 'near:mainnet', name: 'NEAR', asset: 'USDC (NEP-141)', price: '$0.10', payTo: 'wolkenfabrik.near' }] };
	const { base, close } = await serve(createApp({ paywall: { middleware: null, info }, deps, log: () => {}, web: null, publicUrl: 'https://eigenbeleg.example.org' }));
	try {
		const res = await fetch(base + '/openapi.json');
		assert.equal(res.status, 200);
		const doc = await res.json();
		assert.equal(doc.openapi, '3.1.0');
		assert.deepEqual(doc.servers, [{ url: 'https://eigenbeleg.example.org' }]);
		assert.deepEqual(Object.keys(doc.paths), ['/eigenbeleg/preview', '/eigenbeleg/challenge', '/eigenbeleg', '/blocks', '/llms.txt']);
		// The proof of control (#145): the free challenge, the body's field, its codes, the 502 of a lookup that failed.
		assert.equal(doc.paths['/eigenbeleg/challenge'].post.responses[402], undefined, 'the challenge is free');
		assert.match(doc.components.schemas.Request.properties.control.description, /Checked before the 402[^]*never stored or logged/);
		assert.ok(doc.components.schemas.Error.properties.code.enum.includes('control-signature-invalid'));
		assert.match(doc.paths['/eigenbeleg'].post.responses[502].description, /control-lookup-failed/);
		const paid = doc.paths['/eigenbeleg'].post;
		assert.deepEqual(paid['x-payment-info'].accepts, [{ network: 'near:mainnet', asset: 'USDC (NEP-141)', price: '$0.10', payTo: 'wolkenfabrik.near' }]);
		// What x402scan's discovery reads: the protocol and the price in USD.
		assert.deepEqual(paid['x-payment-info'].protocols, ['x402']);
		assert.deepEqual(paid['x-payment-info'].price, { mode: 'fixed', currency: 'USD', amount: '0.10' });
		assert.match(paid.responses[402].description, /\$0\.10 in USDC \(NEP-141\) on NEAR/);
		assert.equal(doc.paths['/eigenbeleg/preview'].post.responses[402], undefined, 'the preview is free');
		// The chains are this instance's, the same GET /blocks lists.
		const blocks = (await (await fetch(base + '/blocks')).json()).blocks.map((/** @type {any} */ b) => b.chain);
		assert.deepEqual(doc.components.schemas.Request.properties.chain.enum, blocks);
		assert.equal((await (await fetch(base + '/')).json()).openapi, '/openapi.json');
		assert.match(await (await fetch(base + '/llms.txt')).text(), /openapi\.json/);

		// What the example promises is in a real answer.
		const answer = await (await fetch(base + '/eigenbeleg', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chain: 'near', addresses: ['relay.aurora'], period: { from: '2026-11-01', to: '2026-11-01' }, format: 'json', document: REQUEST_EXAMPLE.document, payer: REQUEST_EXAMPLE.payer }) })).json();
		for (const key of Object.keys(RESPONSE_EXAMPLE)) assert.ok(key in answer, key);
		assert.deepEqual(answer.kontoauszuege[0].control, RESPONSE_EXAMPLE.kontoauszuege[0].control);
	} finally {
		close();
	}
	// Prices per document and network: from the cheapest document to the dearest.
	const per = (/** @type {string} */ e, /** @type {string} */ k, /** @type {string} */ b) => ({ price: e, prices: { eigenbelege: e, kontoauszug: k, beide: b } });
	assert.deepEqual(priceRange([per('$0.005', '$0.10', '$0.105'), per('$0.10', '$1.00', '$1.10')]), { mode: 'dynamic', currency: 'USD', min: '0.005', max: '1.10' });
	// Free in development: no 402 and no price in the description.
	const free = openapi({ base: '', payment: { mode: 'none' }, chains: ['near'], terms: '/ui/#agb', source: 'https://example.org/src' });
	assert.equal(free.paths['/eigenbeleg'].post.responses[402], undefined);
	assert.equal(free.paths['/eigenbeleg'].post['x-payment-info'], undefined);
	assert.equal(free.servers, undefined);
});
