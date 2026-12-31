// SPDX-License-Identifier: AGPL-3.0-or-later
// A failed verification or settlement tells the payer a fixed text; the details go to the log, without keys.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';

import express from 'express';
import { createPublicClient, http } from 'viem';
import { base } from 'viem/chains';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { x402Client, wrapFetchWithPayment } from '@x402/fetch';
import { toClientEvmSigner } from '@x402/evm';
import { ExactEvmScheme } from '@x402/evm/exact/client';

import { createPaywall, guardFacilitator, SETTLE_FAILED, VERIFY_FAILED } from '../src/paywall.js';
import { keepSecret, redact, redactError, REDACTED } from '@le-space/pay/redact';

/** A made-up key, shaped like an Alchemy key. */
const KEY = 'Zx9TestKeyNotReal0123456789abcd';
const PAY_TO = '0x1111111111111111111111111111111111111111';
const USDC_BASE = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913';

/**
 * A JSON-RPC that answers what verification asks (code, calls) and fails everything a settlement
 * needs beyond that: the relayer's transaction never goes out.
 * @param {(base: string) => Promise<void>} fn
 */
async function withRpc(fn) {
	/** @type {string[]} */
	const asked = [];
	const server = createServer((req, res) => {
		let body = '';
		req.on('data', (c) => (body += c));
		req.on('end', () => {
			const calls = [].concat(JSON.parse(body));
			const answers = calls.map((/** @type {any} */ c) => {
				asked.push(c.method);
				if (c.method === 'eth_chainId') return { jsonrpc: '2.0', id: c.id, result: '0x2105' };
				// Code only at USDC: the payer is a plain account.
				if (c.method === 'eth_getCode') return { jsonrpc: '2.0', id: c.id, result: String(c.params[0]).toLowerCase() === USDC_BASE ? '0x6080' : '0x' };
				if (c.method === 'eth_call') return { jsonrpc: '2.0', id: c.id, result: `0x${'0'.repeat(63)}1` };
				return null;
			});
			if (answers.includes(null)) {
				res.writeHead(503, { 'content-type': 'text/plain' }).end('over capacity');
				return;
			}
			res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(Array.isArray(JSON.parse(body)) ? answers : answers[0]));
		});
	});
	server.listen(0, '127.0.0.1');
	await new Promise((r) => server.once('listening', r));
	try {
		await fn(`http://127.0.0.1:${/** @type {any} */ (server.address()).port}`);
	} finally {
		server.close();
	}
	return asked;
}

test('an RPC failure while settling: no key in the PAYMENT-RESPONSE header, the body or the log', async () => {
	/** @type {string[]} */
	const lines = [];
	await withRpc(async (rpc) => {
		// The relayer's RPC carries its key in the path, like Alchemy's.
		const pw = await createPaywall({ mode: 'x402', networks: ['eip155:8453'], payToEvm: PAY_TO, evmRelayerKey: generatePrivateKey(), evmRpcUrls: { 'eip155:8453': `${rpc}/v2/${KEY}` }, log: (l) => lines.push(l) });
		const app = express();
		app.post('/eigenbeleg', express.json(), /** @type {any} */ (pw.middleware), (_req, res) => res.json({ ok: true }));
		const server = app.listen(0, '127.0.0.1');
		await new Promise((r) => server.once('listening', r));
		try {
			const payer = privateKeyToAccount(generatePrivateKey());
			const client = new x402Client();
			client.register('eip155:8453', new ExactEvmScheme(toClientEvmSigner(/** @type {any} */ (payer), /** @type {any} */ (createPublicClient({ chain: base, transport: http(rpc) })))));
			const res = await wrapFetchWithPayment(fetch, client)(`http://127.0.0.1:${/** @type {any} */ (server.address()).port}/eigenbeleg`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
			const header = res.headers.get('payment-response') ?? '';
			const body = await res.text();
			assert.equal(res.status, 402, 'not delivered: the settlement failed');
			assert.ok(header, 'the settlement header is there');
			const settled = JSON.parse(Buffer.from(header, 'base64').toString());
			assert.equal(settled.success, false);
			assert.equal(settled.errorMessage, SETTLE_FAILED);
			assert.match(settled.errorReason, /^[a-z][a-z0-9_]*$/);
			for (const text of [header, Buffer.from(header, 'base64').toString(), body, JSON.stringify([...res.headers])]) {
				assert.ok(!text.includes(KEY), `no key in ${text.slice(0, 80)}`);
				assert.ok(!text.includes('/v2/'), 'no RPC path either');
			}
		} finally {
			server.close();
		}
	});
	// The log says what failed, with the URL but without its key.
	const log = lines.join('\n');
	assert.match(log, /x402 settle failed on eip155:8453/);
	assert.ok(log.includes(`/v2/${REDACTED}`), log);
	assert.ok(!log.includes(KEY), 'no key in the log');
});

test('the guard: thrown errors and error texts become fixed texts, reason codes stay', async () => {
	keepSecret('configured-secret-value-42');
	/** @type {string[]} */
	const lines = [];
	const req = { network: 'eip155:8453' };
	const failing = guardFacilitator(
		{
			verify: async () => {
				throw new Error(`HTTP request failed. URL: https://base-mainnet.g.alchemy.com/v2/${KEY}`);
			},
			settle: async () => ({ success: false, errorReason: `boom at https://x.example/?apikey=${KEY}`, errorMessage: 'configured-secret-value-42 was used', transaction: '', network: 'eip155:8453' }),
			getSupported: async () => {
				throw new Error(`https://user:pw-${KEY}@rpc.example/`);
			}
		},
		(l) => lines.push(l)
	);
	assert.deepEqual(await failing.verify({}, req), { isValid: false, invalidReason: 'unexpected_verify_error', invalidMessage: VERIFY_FAILED });
	const s = await failing.settle({}, req);
	assert.deepEqual([s.success, s.errorReason, s.errorMessage], [false, 'unexpected_settle_error', SETTLE_FAILED]);
	await assert.rejects(failing.getSupported(), (/** @type {Error} */ e) => !e.message.includes(KEY) && e.message.includes(REDACTED));
	assert.equal(lines.length, 2);
	assert.ok(!lines.join('\n').includes(KEY) && !lines.join('\n').includes('configured-secret-value-42'), lines.join('\n'));

	const thrown = guardFacilitator(
		{
			verify: async () => ({ isValid: false, invalidReason: 'invalid_exact_evm_payload_signature', payer: '0xabc' }),
			settle: async () => {
				throw Object.assign(new Error(`execution reverted, see https://eth-mainnet.g.alchemy.com/v2/${KEY}`), { transaction: '0xfeed', payer: '0xabc' });
			},
			getSupported: async () => ({ kinds: [] })
		},
		(l) => lines.push(l)
	);
	// A plain refusal with a reason code and no text passes unchanged.
	assert.deepEqual(await thrown.verify({}, req), { isValid: false, invalidReason: 'invalid_exact_evm_payload_signature', payer: '0xabc' });
	assert.deepEqual(await thrown.settle({}, req), { success: false, errorReason: 'unexpected_settle_error', errorMessage: SETTLE_FAILED, transaction: '0xfeed', network: 'eip155:8453', payer: '0xabc' });
	assert.deepEqual(await thrown.getSupported(), { kinds: [] });

	// A success stays a success, without any message.
	const ok = guardFacilitator({ verify: async () => ({ isValid: true, payer: '0xabc' }), settle: async () => ({ success: true, transaction: '0x1', network: 'eip155:8453', errorMessage: 'x' }), getSupported: async () => ({}) }, () => assert.fail('nothing to log'));
	assert.deepEqual(await ok.verify({}, req), { isValid: true, payer: '0xabc' });
	assert.deepEqual(await ok.settle({}, req), { success: true, transaction: '0x1', network: 'eip155:8453', errorMessage: undefined });
});

test('redact takes keys out of URLs in the path, the query and the user info, and configured values anywhere', () => {
	assert.equal(redact(`URL: https://base-mainnet.g.alchemy.com/v2/${KEY}`), `URL: https://base-mainnet.g.alchemy.com/v2/${REDACTED}`);
	assert.equal(redact(`https://mainnet.infura.io/v3/${KEY}.`), `https://mainnet.infura.io/v3/${REDACTED}.`);
	assert.equal(redact(`(https://example.quiknode.pro/${KEY}/)`), `(https://example.quiknode.pro/${REDACTED}/)`);
	assert.equal(redact('https://api.example.org/rpc?chain=8453&apikey=abc&api_key=def&token=t1'), `https://api.example.org/rpc?chain=8453&apikey=${REDACTED}&api_key=${REDACTED}&token=${REDACTED}`);
	assert.equal(redact('smtps://mailer:hunter2@mail.example.org:465'), `smtps://${REDACTED}@mail.example.org:465`);
	// What is no key stays readable: hosts, short paths, transaction hashes.
	const tx = `0x${'ab'.repeat(32)}`;
	assert.equal(redact(`https://basescan.org/tx/${tx}`), `https://basescan.org/tx/${tx}`);
	assert.equal(redact('https://rpc.mainnet.near.org/status'), 'https://rpc.mainnet.near.org/status');
	assert.equal(redact('plain text, no URL'), 'plain text, no URL');
	keepSecret('short', 'another-configured-value-77', undefined, null);
	assert.equal(redact('the value another-configured-value-77 and short'), `the value ${REDACTED} and short`);
	// A configured URL: its key parts go wherever they stand, its host stays.
	keepSecret('https://rpc.example.net/eth/k3y-short-shape?x=secretvalue9');
	assert.equal(redact('failed: rpc.example.net/eth/k3y-short-shape (secretvalue9)'), `failed: rpc.example.net/eth/${REDACTED} (${REDACTED})`);
	assert.equal(redact(new Error(`at https://eth-mainnet.g.alchemy.com/v2/${KEY}`)), `at https://eth-mainnet.g.alchemy.com/v2/${REDACTED}`);
	const err = new Error(`HTTP request failed.\n\nURL: https://eth-mainnet.g.alchemy.com/v2/${KEY}`);
	assert.ok(!redactError(err).includes(KEY) && redactError(err).includes('HTTP request failed'));
	assert.ok(redactError(err, 20).length <= 20);
});
