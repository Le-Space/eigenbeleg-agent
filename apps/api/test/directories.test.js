import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/app.js';
import { agentRegistration } from '../src/agent-registration.js';
import { listingsFrom, listingsHtml } from '../src/directories.js';

const REGISTRY = '0x8004A169FB4a3325136EB29fA0ceB6D2e539a432';
// Made-up entries and pages; the shapes are those of production.
const registrations = [
	{ agentId: 101, agentRegistry: `eip155:1:${REGISTRY}` },
	{ agentId: 202, agentRegistry: `eip155:8453:${REGISTRY}` }
];
const market = 'https://market.example.org/a/books';
const x402scan = 'https://scan.example.org/server/0000';
const ens = { info: { name: 'books.eth', resolvedOn: 'Ethereum mainnet' } };

/** @param {import('express').Express} app */
async function serve(app) {
	const server = app.listen(0, '127.0.0.1');
	await new Promise((r) => server.once('listening', r));
	const { port } = /** @type {any} */ (server.address());
	return { base: `http://127.0.0.1:${port}`, close: () => server.close() };
}

test('the directories follow the registration file: an 8004scan entry per ERC-8004 entry, then ENS, market, x402scan', () => {
	const file = agentRegistration({ base: 'https://books.example.org', payment: { mode: 'none' }, ens: ens.info, registrations, market, x402scan, pilot: 'Test phase.' });
	assert.deepEqual(file.services.find((s) => s.name === 'x402scan'), { name: 'x402scan', endpoint: x402scan });
	assert.deepEqual(listingsFrom(file), [
		{ key: 'erc8004:ethereum', name: '8004scan', detail: 'ERC-8004 · Ethereum · Agent 101', url: 'https://8004scan.io/agents/ethereum/101' },
		{ key: 'erc8004:base', name: '8004scan', detail: 'ERC-8004 · Base · Agent 202', url: 'https://8004scan.io/agents/base/202' },
		{ key: 'ens', name: 'ENS', detail: 'books.eth', url: 'https://app.ens.domains/books.eth' },
		{ key: 'market', name: 'NEAR AI Agent Market', detail: 'NEAR', url: market },
		{ key: 'x402scan', name: 'x402scan', detail: 'x402', url: x402scan }
	]);
	// Nothing named, nothing listed; a chain 8004scan does not show, or a non-https page, is left out.
	assert.deepEqual(listingsFrom({}), []);
	assert.deepEqual(listingsFrom({ registrations: [{ agentId: 1, agentRegistry: `eip155:999:${REGISTRY}` }], services: [{ name: 'x402scan', endpoint: 'javascript:alert(1)' }] }), []);
});

test('the list items are text only: names and links are escaped', () => {
	const html = listingsHtml([{ key: 'x', name: '<b>"a"</b>', detail: "it's", url: 'https://example.org/?a=1&b=2' }]);
	assert.equal(html, '<li data-listing="x"><a href="https://example.org/?a=1&amp;b=2" rel="noopener noreferrer"><strong>&lt;b&gt;&quot;a&quot;&lt;/b&gt;</strong><span>it&#39;s</span></a></li>');
});

test("the page's list of directories is the registration file's: same links, every ERC-8004 entry; hidden without any", async () => {
	// The block as the web app's markup has it.
	const source = await readFile(new URL('../../web/index.html', import.meta.url), 'utf8');
	const block = source.match(/<section id="directories"[\s\S]*?<\/section>/)?.[0];
	assert.ok(block, 'apps/web/index.html has the #directories block');
	assert.match(block, /class="directories landing" hidden/);
	assert.match(block, /<ul><!--directories--><\/ul>/);
	const dir = await mkdtemp(join(tmpdir(), 'eb-directories-'));
	try {
		await writeFile(join(dir, 'index.html'), `<main>${block}</main>`);
		const { base, close } = await serve(createApp({ paywall: { middleware: null, info: { mode: 'none' } }, deps: {}, log: () => {}, web: dir, ens: /** @type {any} */ (ens), registrations, marketUrl: market, x402scanUrl: x402scan, publicUrl: 'https://books.example.org' }));
		try {
			const page = await (await fetch(`${base}/ui/`)).text();
			const file = await (await fetch(`${base}/.well-known/agent-registration.json`)).json();
			assert.match(page, /<section id="directories" class="directories landing" aria-labelledby/);
			const shown = [...page.matchAll(/<li data-listing="[^"]+"><a href="([^"]+)"/g)].map((m) => m[1]);
			assert.deepEqual(shown, listingsFrom(file).map((l) => l.url));
			for (const r of file.registrations) assert.ok(shown.some((u) => u.endsWith(`/${r.agentId}`)), `entry ${r.agentId} is on the page`);
		} finally {
			close();
		}
		const bare = await serve(createApp({ paywall: { middleware: null, info: { mode: 'none' } }, deps: {}, log: () => {}, web: dir }));
		try {
			const page = await (await fetch(`${bare.base}/ui/`)).text();
			assert.match(page, /class="directories landing" hidden/);
			assert.doesNotMatch(page, /data-listing/);
		} finally {
			bare.close();
		}
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});
