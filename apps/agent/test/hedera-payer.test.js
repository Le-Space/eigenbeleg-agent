// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';

import express from 'express';
import { PrivateKey, inspectHederaTransaction } from '@x402/hedera';

import { createTestnetPaywall } from '../../api/src/paywall.js';
import { createPayer, hederaKey, tinybars } from '../src/payer.js';
import { explorerUrl } from '../src/agent.js';

const FEE_PAYER = '0.0.7162784';
const PAY_TO = '0.0.1234';
const AGENT = '0.0.5678';

/**
 * The API's test route with Hedera testnet, and a facilitator that settles nothing but keeps
 * what it was asked to settle.
 * @param {(base: string, settled: any[]) => Promise<void>} fn
 */
async function withTestRoute(fn) {
	/** @type {any[]} */
	const settled = [];
	const facilitator = {
		verify: async () => ({ isValid: true, payer: AGENT }),
		settle: async (/** @type {any} */ payload, /** @type {any} */ requirements) => (settled.push({ payload, requirements }), { success: true, transaction: `${FEE_PAYER}@1796472000.000000001`, network: 'hedera:testnet', payer: AGENT }),
		getSupported: async () => ({ kinds: [{ x402Version: 2, scheme: 'exact', network: 'hedera:testnet', extra: { feePayer: FEE_PAYER } }], extensions: [], signers: { 'hedera:*': [FEE_PAYER] } })
	};
	const pw = await createTestnetPaywall({ hedera: { payTo: PAY_TO, hbarPerUsd: '10', facilitator } });
	const app = express();
	app.post('/testnet/eigenbeleg', express.json(), /** @type {any} */ (pw?.middleware), (_req, res) => res.json({ ok: true }));
	const server = app.listen(0, '127.0.0.1');
	await new Promise((r) => server.once('listening', r));
	try {
		await fn(`http://127.0.0.1:${/** @type {any} */ (server.address()).port}`, settled);
	} finally {
		server.close();
	}
}

const post = (/** @type {typeof fetch} */ f, /** @type {string} */ base) => f(`${base}/testnet/eigenbeleg`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });

test('the agent pays the test route in HBAR on Hedera: one transfer to payTo, the facilitator as fee payer', async () => {
	const key = PrivateKey.generateECDSA();
	const lines = [];
	await withTestRoute(async (base, settled) => {
		const payer = await createPayer({ hedera: { accountId: AGENT, key: key.toStringRaw(), asset: 'hbar', budgetHbar: '1' }, budget: '$0.25', say: (l) => lines.push(l) });
		const res = await post(payer.paidFetch, base);
		assert.equal(res.status, 200);
		assert.equal(settled.length, 1);
		const { payload, requirements } = settled[0];
		assert.deepEqual([requirements.asset, requirements.amount, requirements.payTo, requirements.extra.feePayer], ['0.0.0', '5000000', PAY_TO, FEE_PAYER]);
		// What the agent signed: exactly the asked amount from its account to the recipient, nothing else.
		const tx = inspectHederaTransaction(payload.payload.transaction);
		assert.equal(tx.transactionIdAccountId, FEE_PAYER, 'the facilitator pays the fee');
		assert.deepEqual(tx.hbarTransfers.map((t) => [t.accountId, t.amount]).sort(), [[PAY_TO, '5000000'], [AGENT, '-5000000']].sort());
		assert.deepEqual(payer.last().payment, { amount: '5000000', asset: '0.0.0', network: 'hedera:testnet', payTo: PAY_TO });
		assert.ok(lines.some((l) => l.includes('0.05 HBAR') && l.includes('budget per payment 1 HBAR')));
		assert.ok(!lines.join('\n').includes(key.toStringRaw()), 'the key is in no line');
	});
});

test('the agent pays in USDC on Hedera unless told HBAR, and never above its HBAR budget', async () => {
	const key = PrivateKey.generateECDSA().toStringDer();
	await withTestRoute(async (base, settled) => {
		const usdc = await createPayer({ hedera: { accountId: AGENT, key }, budget: '$0.25', say: () => {} });
		assert.equal((await post(usdc.paidFetch, base)).status, 200);
		assert.deepEqual([settled[0].requirements.asset, settled[0].requirements.amount], ['0.0.429274', '5000']);
		// 0.05 HBAR asked, 0.01 allowed: nothing is signed.
		const tight = await createPayer({ hedera: { accountId: AGENT, key, asset: 'hbar', budgetHbar: '0.01' }, budget: '$0.25', say: () => {} });
		await assert.rejects(post(tight.paidFetch, base));
		assert.equal(settled.length, 1);
	});
});

test('Hedera settings are checked before anything is signed', async () => {
	assert.equal(tinybars('5'), '500000000');
	assert.equal(tinybars('0.05'), '5000000');
	assert.throws(() => tinybars('five'), /AGENT_BUDGET_HBAR/);
	assert.throws(() => hederaKey(PrivateKey, 'not-a-key'), /AGENT_HEDERA_KEY: not a Hedera private key/);
	const ed = PrivateKey.generateED25519();
	assert.equal(hederaKey(PrivateKey, ed.toStringRaw(), 'ed25519').publicKey.toStringRaw(), ed.publicKey.toStringRaw());
	assert.equal(hederaKey(PrivateKey, ed.toStringDer()).publicKey.toStringRaw(), ed.publicKey.toStringRaw());
	const key = PrivateKey.generateECDSA().toStringRaw();
	await assert.rejects(createPayer({ hedera: { accountId: '0x1234', key }, budget: '$0.25' }), /AGENT_HEDERA_ACCOUNT_ID/);
	await assert.rejects(createPayer({ hedera: { accountId: AGENT, key, asset: 'hbar' }, budget: '$0.25' }), /AGENT_BUDGET_HBAR/);
	await assert.rejects(createPayer({ hedera: { accountId: AGENT, key, network: /** @type {any} */ ('hedera:previewnet') }, budget: '$0.25' }), /AGENT_HEDERA_NETWORK/);
	assert.equal(explorerUrl('hedera:testnet', '0.0.7162784@1796472000.000000001'), 'https://hashscan.io/testnet/transaction/0.0.7162784%401796472000.000000001');
});

test('started from the seller\'s ENS name, the agent pays only the account the name states', async () => {
	const key = PrivateKey.generateECDSA().toStringRaw();
	await withTestRoute(async (base, settled) => {
		const hedera = { accountId: AGENT, key, asset: /** @type {const} */ ('hbar'), budgetHbar: '1' };
		// The 402 asks for PAY_TO; the name states another account: nothing is signed.
		const wrong = await createPayer({ hedera, budget: '$0.25', payOnly: { 'hedera:testnet': '0.0.999' }, say: () => {} });
		await assert.rejects(post(wrong.paidFetch, base), /not paying: the 402 asks for 0\.0\.1234 on hedera:testnet; the seller's name states 0\.0\.999 on hedera:testnet/);
		// The name states no account on this network: the same.
		const none = await createPayer({ hedera, budget: '$0.25', payOnly: {}, say: () => {} });
		await assert.rejects(post(none.paidFetch, base), /the seller's name states no account/);
		assert.equal(settled.length, 0);
		const right = await createPayer({ hedera, budget: '$0.25', payOnly: { 'hedera:testnet': PAY_TO }, say: () => {} });
		assert.equal((await post(right.paidFetch, base)).status, 200);
		assert.equal(settled.length, 1);
	});
});
