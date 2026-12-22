import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { fixedRates } from '@le-space/eigenbeleg';
import { createApp } from '../../api/src/app.js';
import { recordedNear } from '../src/recorded.js';
import { runJob } from '../src/agent.js';

const raw = JSON.parse(await readFile(new URL('../../../packages/pipeline/test/fixtures/relay-aurora-2026-11-01.json', import.meta.url), 'utf8'));
const recorded = recordedNear(raw);
const payer = { name: 'Wolkenfabrik Hosting GmbH', address: 'Musterstraße 1\n12345 Beispielstadt' };

async function withApi(fn) {
	const app = createApp({ paywall: { middleware: null, info: { mode: 'none' } }, deps: { fetch: recorded, rates: fixedRates({ NEAR: '2' }), probeDay: '2026-11-01' }, log: () => {} });
	const server = app.listen(0, '127.0.0.1');
	await new Promise((r) => server.once('listening', r));
	try {
		return await fn(`http://127.0.0.1:${server.address().port}`);
	} finally {
		server.close();
	}
}

test('a job on a chain with a current block: files, checks and a receipt', async () => {
	const outDir = await mkdtemp(join(tmpdir(), 'eb-agent-'));
	const lines = [];
	const r = await withApi((api) =>
		runJob({ api, fetch, paidFetch: fetch, outDir, say: (l) => lines.push(l), job: { chain: 'near', network: 'mainnet', addresses: ['relay.aurora'], period: { from: '2026-11-01', to: '2026-11-01' }, payer, number: 'EB-2026-009', document: 'beide', includeKinds: ['fee', 'storage'] } })
	);
	assert.equal(r.status, 'delivered');
	assert.deepEqual(await readdir(outDir).then((f) => f.sort()), ['EB-2026-009.csv', 'EB-2026-009.pdf', 'EB-2026-009.receipt.json', 'KA-2026-11-01.pdf']);
	const receipt = JSON.parse(await readFile(join(outDir, 'EB-2026-009.receipt.json'), 'utf8'));
	assert.equal(receipt.passed, true);
	assert.equal(receipt.summary.positions, raw.txns.length);
	assert.equal(receipt.summary.eigenbelege.length, raw.txns.length, 'one Eigenbeleg per transaction');
	assert.deepEqual(receipt.summary.kontoauszuege[0].assets.map((a) => [a.asset, a.reconciled]), [['NEAR', true]]);
	assert.equal(receipt.checks.kontoauszuegeReconciled, true);
});

test('a job on a chain without a block: nothing bought, a draft PR with failing tests, commands only printed', async () => {
	const outDir = await mkdtemp(join(tmpdir(), 'eb-agent-'));
	let paid = 0;
	const lines = [];
	const r = await withApi((api) =>
		runJob({ api, fetch, paidFetch: async (...a) => (paid++, fetch(...a)), outDir, say: (l) => lines.push(l), job: { chain: 'polkadot', network: 'mainnet', addresses: ['13UVJyLnbVp9RBZYFwFGyDvVd1y27Tt8tkntv6Q7JVPhFsTB'], period: { month: '2026-10' }, payer } })
	);
	assert.equal(r.status, 'proposed');
	assert.equal(paid, 0);
	// No block at all (not one that failed its live check): the agent stops before the check, so nothing reads the chain.
	assert.ok(lines.includes('No building block for "polkadot". Nothing is bought; drafting one as a pull request instead.'));
	assert.ok(!lines.some((l) => l.includes('/check')));
	const plan = await readFile(join(outDir, 'proposals', 'chain-polkadot', 'PLAN.md'), 'utf8');
	assert.match(plan, /public indexer API/);
	assert.match(plan, /AGPL-3.0-or-later/);
	assert.ok(lines.some((l) => l.includes('gh pr create --draft')));
});

test('--document account-statement is the Kontoauszug in the agent\'s own output and file names too (#144)', async () => {
	const outDir = await mkdtemp(join(tmpdir(), 'eb-agent-'));
	const lines = [];
	const r = await withApi((api) =>
		runJob({ api, fetch, paidFetch: fetch, outDir, say: (l) => lines.push(l), job: { chain: 'near', network: 'mainnet', addresses: ['relay.aurora'], period: { from: '2026-11-01', to: '2026-11-01' }, payer, document: 'account-statement' } })
	);
	assert.equal(r.status, 'delivered');
	assert.match(lines[0], /^Job: Kontoauszug for relay\.aurora on near \(mainnet\)/);
	assert.ok(!lines.some((l) => l.includes('Eigenbeleg')), lines.join('\n'));
	// The CSV and the receipt go by the statement's number, not by the Eigenbeleg number the API defaults to (EB-2026-001).
	assert.deepEqual(await readdir(outDir).then((f) => f.sort()), ['KA-2026-11-01.csv', 'KA-2026-11-01.pdf', 'KA-2026-11-01.receipt.json']);
	assert.equal(r.receipt.task, 'Kontoauszug KA-2026-11-01');
});

test('the documents\' English names map to the German ones the agent labels by', async () => {
	const { documentOf } = await import('../src/agent.js');
	assert.equal(documentOf('account-statement'), 'kontoauszug');
	assert.equal(documentOf('self-issued-receipts'), 'eigenbelege');
	assert.equal(documentOf('both'), 'beide');
	assert.equal(documentOf('beide'), 'beide');
	assert.equal(documentOf(undefined), undefined);
});

test('an API that answers HTML or 404 is a plain error naming the URL, not a JSON parse error', async () => {
	const { getJson } = await import('../src/agent.js');
	const page = /** @type {typeof fetch} */ (async () => new Response('<!DOCTYPE html><p>Cannot GET</p>', { status: 404, headers: { 'content-type': 'text/html; charset=utf-8' } }));
	await assert.rejects(getJson(page, 'https://api.example.org/testnet/blocks'), /the API answered 404 text\/html at https:\/\/api\.example\.org\/testnet\/blocks \(is --api the API's base URL/);
	const json = /** @type {typeof fetch} */ (async () => new Response('{"blocks":[]}', { headers: { 'content-type': 'application/json' } }));
	assert.deepEqual(await getJson(json, 'https://api.example.org/blocks'), { blocks: [] });
});
