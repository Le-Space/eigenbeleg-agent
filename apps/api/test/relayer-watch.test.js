// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';

import express from 'express';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { parseUnits } from 'viem';

import { createRelayerWatch, linesFrom, withoutPaused } from '../src/relayer-watch.js';
import { createNotifier } from '../src/notify.js';
import { createPaywall } from '../src/paywall.js';
import { createApp } from '../src/app.js';

const ADDRESS = '0x1111111111111111111111111111111111111111';
/** A relayer whose balances come from a list, one per check; an Error in the list is a failed read. */
const relayer = (/** @type {string} */ network, /** @type {(string | Error)[]} */ balances) => ({
	network,
	name: network === 'eip155:314' ? 'Filecoin' : 'Base',
	coin: network === 'eip155:314' ? 'FIL' : 'ETH',
	address: ADDRESS,
	balance: async () => {
		const b = balances.shift();
		if (b instanceof Error) throw b;
		return parseUnits(/** @type {string} */ (b), 18);
	}
});

test('a relayer below the warning line is told once, below the pause line it leaves the offer, refilled it is back', async () => {
	/** @type {import('../src/notify.js').Notice[]} */
	const notices = [];
	const lines = [];
	const watch = createRelayerWatch({ relayers: [relayer('eip155:8453', ['0.01', '0.0005', '0.0004', '0.00001', new Error('rpc down'), '0.005'])], notify: async (n) => void notices.push(n), log: (l) => lines.push(l) });
	await watch.check();
	assert.equal(watch.info()['eip155:8453'].level, 'ok');
	assert.equal(notices.length, 0, 'nothing to say at a full start');
	await watch.check();
	await watch.check();
	assert.equal(notices.length, 1, 'low is told once');
	assert.match(notices[0].subject, /bald leer/);
	assert.match(notices[0].text, /0\.0005 ETH/);
	assert.match(notices[0].telegram ?? '', /0x1111…1111/);
	assert.equal(watch.paused('eip155:8453'), false, 'low still sells');
	await watch.check();
	assert.equal(watch.paused('eip155:8453'), true);
	assert.match(notices[1].subject, /leer, Base aus dem Angebot/);
	await watch.check();
	assert.equal(watch.paused('eip155:8453'), true, 'a failed read changes nothing');
	assert.ok(lines.some((l) => /balance not read/.test(l)));
	await watch.check();
	assert.equal(watch.paused('eip155:8453'), false);
	assert.match(notices[2].subject, /wieder aufgefüllt/);
	assert.match(notices[2].text, /wieder angeboten/);
	assert.equal(notices.length, 3);
	assert.deepEqual(watch.info()['eip155:8453'].balance, '0.005 ETH');
});

test('the lines: defaults per network, from the environment, and refused when they make no sense', () => {
	assert.deepEqual(linesFrom({ RELAYER_WARN_EIP155_314: '1', RELAYER_PAUSE_EIP155_314: '' }, ['eip155:314']), { 'eip155:314': { warn: '1', pause: undefined } });
	assert.throws(() => createRelayerWatch({ relayers: [relayer('eip155:8453', [])], lines: { 'eip155:8453': { warn: 'viel' } } }), /RELAYER_WARN_EIP155_8453/);
	assert.throws(() => createRelayerWatch({ relayers: [relayer('eip155:8453', [])], lines: { 'eip155:8453': { warn: '0.001', pause: '0.01' } } }), /above RELAYER_WARN/);
	assert.throws(() => createRelayerWatch({ relayers: [relayer('eip155:999', [])] }), /no warning and pause line/);
});

test('a paused network leaves the 402, and a payment on it is refused before the paywall sees it', async () => {
	const watch = createRelayerWatch({ relayers: [relayer('eip155:314', ['0.001'])] });
	await watch.check();
	assert.equal(watch.paused('eip155:314'), true);
	let paywallCalls = 0;
	const required = { x402Version: 2, accepts: [{ network: 'eip155:314' }, { network: 'hedera:mainnet' }] };
	/** @type {import('express').RequestHandler} */
	const paywall = (_req, res) => {
		paywallCalls++;
		res.status(402).setHeader('PAYMENT-REQUIRED', Buffer.from(JSON.stringify(required)).toString('base64'));
		res.json({});
	};
	const app = express();
	app.post('/eigenbeleg', watch.guard(paywall));
	const server = app.listen(0, '127.0.0.1');
	await new Promise((r) => server.once('listening', r));
	try {
		const url = `http://127.0.0.1:${/** @type {any} */ (server.address()).port}/eigenbeleg`;
		const unpaid = await fetch(url, { method: 'POST' });
		assert.equal(unpaid.status, 402);
		const offered = JSON.parse(Buffer.from(unpaid.headers.get('payment-required') ?? '', 'base64').toString()).accepts.map((/** @type {any} */ a) => a.network);
		assert.deepEqual(offered, ['hedera:mainnet']);
		const payment = (/** @type {string} */ network) => Buffer.from(JSON.stringify({ x402Version: 2, accepted: { scheme: 'exact', network }, payload: {} })).toString('base64');
		const onPaused = await fetch(url, { method: 'POST', headers: { 'PAYMENT-SIGNATURE': payment('eip155:314') } });
		assert.equal(onPaused.status, 503);
		assert.equal(onPaused.headers.get('retry-after'), '3600');
		assert.equal(paywallCalls, 1, 'the payment on the paused network never reached the paywall');
		assert.equal((await fetch(url, { method: 'POST', headers: { 'PAYMENT-SIGNATURE': payment('hedera:mainnet') } })).status, 402, 'another network goes on to the paywall');
	} finally {
		server.close();
	}
	// Nothing left to offer, or a header it cannot read: left as it is.
	const only = Buffer.from(JSON.stringify({ accepts: [{ network: 'eip155:314' }] })).toString('base64');
	assert.equal(withoutPaused(only, () => true), only);
	assert.equal(withoutPaused('not base64 json', () => true), 'not base64 json');
});

test('notices go by Telegram and mail; a failed send is logged without the token', async () => {
	const token = '123456:FAKE-test-token';
	const calls = [];
	const mails = [];
	const lines = [];
	const ok = createNotifier({ telegram: { token, chatId: '42' }, mailer: { send: async (m) => void mails.push(m) }, mailTo: 'ops@example.com', fetch: /** @type {any} */ (async (url, init) => (calls.push({ url, body: JSON.parse(init.body) }), new Response('{}'))), log: (l) => lines.push(l) });
	assert.deepEqual(ok.channels, { telegram: true, mail: true });
	await ok.send({ subject: 'Betreff', text: 'Text', telegram: 'Kurz' });
	assert.equal(calls[0].url, `https://api.telegram.org/bot${token}/sendMessage`);
	assert.deepEqual(calls[0].body, { chat_id: '42', text: 'Kurz', disable_web_page_preview: true });
	assert.deepEqual(mails, [{ to: 'ops@example.com', subject: 'Betreff', text: 'Text' }]);

	const failing = createNotifier({ telegram: { token, chatId: '42' }, fetch: /** @type {any} */ (async (url) => Promise.reject(new Error(`fetch failed: ${url}`))), log: (l) => lines.push(l) });
	await failing.send({ subject: 'Betreff', text: 'Text' });
	assert.ok(lines.some((l) => /telegram failed: Telegram unreachable/.test(l)));
	assert.ok(!lines.join('\n').includes(token), 'the token is in no log line');

	const none = createNotifier({ log: () => {} });
	assert.deepEqual(none.channels, { telegram: false, mail: false });
	await none.send({ subject: 'x', text: 'y' });
});

test('the paywall names its EVM relayer per network for the watch, and GET /health shows the verdicts', async () => {
	const key = generatePrivateKey();
	const pw = /** @type {any} */ (await createPaywall({ mode: 'x402', networks: ['eip155:8453', 'eip155:314'], payToEvm: ADDRESS, evmRelayerKey: key }));
	assert.deepEqual(
		pw.relayers.map((/** @type {any} */ r) => [r.network, r.name, r.coin, r.address, typeof r.balance]),
		[
			['eip155:8453', 'Base', 'ETH', privateKeyToAccount(key).address, 'function'],
			['eip155:314', 'Filecoin', 'FIL', privateKeyToAccount(key).address, 'function']
		]
	);
	const watch = createRelayerWatch({ relayers: [relayer('eip155:8453', ['0.0001'])], notify: async () => {} });
	await watch.check();
	const app = createApp({ paywall: { middleware: null, info: { mode: 'x402' } }, relayerWatch: watch, deps: {}, log: () => {}, web: null });
	const server = app.listen(0, '127.0.0.1');
	await new Promise((r) => server.once('listening', r));
	try {
		const health = await (await fetch(`http://127.0.0.1:${/** @type {any} */ (server.address()).port}/health`)).json();
		assert.equal(health.relayers['eip155:8453'].level, 'low');
		assert.equal(health.relayers['eip155:8453'].balance, '0.0001 ETH');
		assert.ok(!JSON.stringify(health).includes(key.slice(2, 20)));
	} finally {
		server.close();
	}
});
