import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { x402Client } from '@x402/core/client';
import { paymentMiddleware, x402ResourceServer } from '@x402/express';
import { wrapMCPClientWithPayment } from '@x402/mcp';
import { ExactNearScheme } from '@x402/near/exact/server';
import { fixedRates } from '@le-space/eigenbeleg';

import { createApp } from '../src/app.js';
import { REGISTRATION_PATH } from '../src/agent-registration.js';
import { INTERNAL_HEADER, INTERNAL_IP_HEADER, MCP_PATH, MCP_VERSIONS } from '../src/mcp.js';
import { recordedNear } from '../../agent/src/recorded.js';

const raw = JSON.parse(await readFile(new URL('../../../packages/pipeline/test/fixtures/relay-aurora-2026-11-01.json', import.meta.url), 'utf8'));
const deps = { fetch: recordedNear(raw), rates: fixedRates({ NEAR: '2' }), now: () => new Date('2026-11-06T10:00:00Z') };
const job = {
	chain: 'near',
	network: 'mainnet',
	addresses: ['relay.aurora'],
	period: { from: '2026-11-01', to: '2026-11-01' },
	payer: { name: 'Wolkenfabrik Hosting GmbH', address: 'Musterstraße 1\n12345 Beispielstadt' },
	number: 'EB-2026-042',
	includeKinds: ['fee', 'storage']
};
const { payer: _payer, number: _number, ...look } = job;

/** @param {import('express').Express} app */
async function serve(app) {
	const server = app.listen(0, '127.0.0.1');
	await new Promise((r) => server.once('listening', r));
	const { port } = /** @type {any} */ (server.address());
	return { base: `http://127.0.0.1:${port}`, close: () => server.close() };
}
/** The official SDK's client, over Streamable HTTP. @param {string} base */
async function connect(base) {
	const client = new Client({ name: 'test', version: '1.0.0' });
	await client.connect(new StreamableHTTPClientTransport(new URL(base + MCP_PATH)));
	return client;
}
/** One JSON-RPC message by hand. @param {string} base @param {unknown} body @param {Record<string, string>} [headers] */
const rpc = (base, body, headers = {}) => globalThis.fetch(base + MCP_PATH, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });

/** A paywall as api.test.js makes it: x402 exact on NEAR, a facilitator that says yes and counts. */
function paywall() {
	/** @type {any[]} */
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
	const middleware = paymentMiddleware(/** @type {any} */ ({ 'POST /eigenbeleg': { accepts: [{ scheme: 'exact', price: '$0.10', network: 'near:testnet', payTo: 'eigenbeleg.testnet', maxTimeoutSeconds: 120 }], description: 'Eigenbeleg' } }), server);
	return { settled, paywall: { middleware, info: { mode: 'x402', scheme: 'exact', accepts: [{ network: 'near:testnet', name: 'NEAR', asset: 'USDC', price: '$0.10', payTo: 'eigenbeleg.testnet' }] } } };
}

test('off unless asked for: no route, and no directory, text or file names it', async () => {
	const { base, close } = await serve(createApp({ paywall: { middleware: null, info: { mode: 'none' } }, deps, log: () => {}, web: null }));
	try {
		for (const method of ['POST', 'GET']) assert.equal((await globalThis.fetch(base + MCP_PATH, { method })).status, 404, method);
		const file = await (await globalThis.fetch(base + REGISTRATION_PATH)).json();
		assert.ok(!file.services.some((/** @type {any} */ s) => s.name === 'MCP'));
		assert.doesNotMatch(await (await globalThis.fetch(base + '/llms.txt')).text(), /MCP/);
		assert.ok(!('mcp' in (await (await globalThis.fetch(base + '/', { headers: { accept: 'application/json' } })).json())));
	} finally {
		close();
	}
});

test('the SDK\'s client: the server, its five tools, the free ones, the resources and the prompt', async () => {
	/** @type {string[]} */
	const lines = [];
	const { base, close } = await serve(createApp({ paywall: { middleware: null, info: { mode: 'none' } }, deps, log: (l) => lines.push(l), web: null, mcp: true, build: { version: '9.9.9', commit: '', date: '' } }));
	try {
		const client = await connect(base);
		assert.deepEqual(client.getServerVersion()?.name, 'eigenbeleg');
		assert.equal(client.getServerVersion()?.version, '9.9.9');
		assert.match(client.getInstructions() ?? '', /preview first[\s\S]*businesses only[\s\S]*Test phase \(pilot\)/i);
		assert.deepEqual(Object.keys(client.getServerCapabilities() ?? {}).sort(), ['prompts', 'resources', 'tools']);

		const { tools } = await client.listTools();
		assert.deepEqual(tools.map((t) => t.name), ['preview', 'challenge', 'chains', 'offer', 'buy']);
		for (const t of tools) assert.ok(t.title && t.description && t.inputSchema.type === 'object' && t.annotations, t.name);
		const buy = /** @type {any} */ (tools.find((t) => t.name === 'buy'));
		assert.deepEqual(buy.inputSchema.required, ['chain', 'addresses', 'period', 'payer']);
		assert.ok(!('format' in buy.inputSchema.properties), 'the tool answers with every file; no format to choose');
		assert.match(buy.description, /x402[\s\S]*businesses only[\s\S]*Test phase \(pilot\)/i);
		assert.equal(buy.annotations.readOnlyHint, false);
		assert.ok(tools.filter((t) => t.name !== 'buy').every((t) => t.annotations?.readOnlyHint === true));
		assert.ok(!('payer' in /** @type {any} */ (tools[0].inputSchema.properties)), 'the preview takes no payer');

		const chains = /** @type {any} */ (await client.callTool({ name: 'chains', arguments: {} }));
		assert.ok(chains.structuredContent.blocks.some((/** @type {any} */ b) => b.chain === 'near'));
		assert.ok(chains.structuredContent.currencies.includes('EUR'));

		// The preview is the route's: the same counts, the notice, and the same refusal in the route's words.
		const preview = /** @type {any} */ (await client.callTool({ name: 'preview', arguments: look }));
		const direct = await (await globalThis.fetch(`${base}/eigenbeleg/preview`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(look) })).json();
		assert.ok(!preview.isError);
		assert.deepEqual(preview.structuredContent, direct);
		assert.equal(preview.structuredContent.positions, raw.txns.length);
		assert.match(preview.structuredContent.notice, /Test phase \(pilot\)/);
		assert.deepEqual(JSON.parse(preview.content[0].text), direct);
		const refused = /** @type {any} */ (await client.callTool({ name: 'preview', arguments: { ...look, chain: 'dogecoin' } }));
		assert.equal(refused.isError, true);
		assert.match(refused.content[0].text, /chain/);

		const challenge = /** @type {any} */ (await client.callTool({ name: 'challenge', arguments: { ...job, document: 'kontoauszug' } }));
		assert.ok(!challenge.isError && Array.isArray(challenge.structuredContent.challenges));
		// The host a challenge names is the one the client reached, not the socket the tool asked on.
		assert.ok(JSON.stringify(challenge.structuredContent).includes(new URL(base).host));

		// Without an x402 paywall there is no offer to show.
		const offer = /** @type {any} */ (await client.callTool({ name: 'offer', arguments: {} }));
		assert.equal(offer.structuredContent.paid, false);

		await assert.rejects(client.callTool({ name: 'subscribe', arguments: {} }), /Unknown tool/);

		const { resources } = await client.listResources();
		assert.deepEqual(resources.map((r) => r.uri), ['eigenbeleg://llms.txt', 'eigenbeleg://openapi.json']);
		const llms = /** @type {any} */ (await client.readResource({ uri: 'eigenbeleg://llms.txt' }));
		assert.equal(llms.contents[0].text, await (await globalThis.fetch(base + '/llms.txt')).text());
		assert.equal(JSON.parse(/** @type {any} */ (await client.readResource({ uri: 'eigenbeleg://openapi.json' })).contents[0].text).openapi, '3.1.0');
		await assert.rejects(client.readResource({ uri: 'eigenbeleg://nothing' }), /not found/i);

		const { prompts } = await client.listPrompts();
		assert.deepEqual(prompts.map((p) => p.name), ['statement-for-a-month']);
		const prompt = /** @type {any} */ (await client.getPrompt({ name: 'statement-for-a-month', arguments: { chain: 'near', addresses: 'relay.aurora', month: '2026-10' } }));
		assert.match(prompt.messages[0].content.text, /relay\.aurora on near for 2026-10[\s\S]*preview[\s\S]*Test phase \(pilot\)[\s\S]*Only after my yes[\s\S]*buy/);
		await client.ping();
		await client.close();

		// The log holds paths only, for the tool's request as for any other.
		assert.ok(lines.some((l) => / POST \/mcp 200 /.test(l)) && lines.some((l) => / POST \/eigenbeleg\/preview 200 /.test(l)));
		assert.ok(lines.every((l) => !/relay\.aurora|Wolkenfabrik/.test(l)));

		// Where it is on, it is named: the registration file, GET / and /llms.txt.
		const file = await (await globalThis.fetch(base + REGISTRATION_PATH)).json();
		assert.deepEqual(file.services.find((/** @type {any} */ s) => s.name === 'MCP'), { name: 'MCP', endpoint: `${base}/mcp`, version: MCP_VERSIONS[0] });
		assert.match(await (await globalThis.fetch(base + '/llms.txt')).text(), new RegExp(`the MCP server at POST ${base}/mcp \\(Streamable HTTP, stateless\\)`));
		assert.match((await (await globalThis.fetch(base + '/', { headers: { accept: 'application/json' } })).json()).mcp, /^POST \/mcp /);
	} finally {
		close();
	}
});

test('the transport by hand: stateless JSON, one message per POST, and what is refused', async () => {
	const { base, close } = await serve(createApp({ paywall: { middleware: null, info: { mode: 'none' } }, deps, log: () => {}, web: null, mcp: true }));
	try {
		const init = await rpc(base, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2099-01-01', capabilities: {}, clientInfo: { name: 't', version: '1' } } });
		assert.equal(init.status, 200);
		assert.match(init.headers.get('content-type') ?? '', /application\/json/);
		assert.equal(init.headers.get('mcp-session-id'), null, 'no session');
		assert.equal(init.headers.get('access-control-allow-origin'), '*');
		assert.equal((await init.json()).result.protocolVersion, MCP_VERSIONS[0], 'an unknown revision gets this server\'s own');
		for (const v of MCP_VERSIONS) assert.equal((await (await rpc(base, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: v } })).json()).result.protocolVersion, v);

		assert.equal((await rpc(base, { jsonrpc: '2.0', method: 'notifications/initialized' })).status, 202);
		assert.deepEqual(await (await rpc(base, { jsonrpc: '2.0', id: 'a', method: 'ping' })).json(), { jsonrpc: '2.0', id: 'a', result: {} });
		assert.equal((await (await rpc(base, { jsonrpc: '2.0', id: 2, method: 'sampling/createMessage' })).json()).error.code, -32601);
		assert.equal((await (await rpc(base, { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'nope' } })).json()).error.code, -32602);

		const batch = await rpc(base, [{ jsonrpc: '2.0', id: 1, method: 'ping' }]);
		assert.equal(batch.status, 400);
		assert.equal((await batch.json()).error.code, -32600);
		const broken = await rpc(base, '{"jsonrpc":');
		assert.equal(broken.status, 400);
		assert.equal((await broken.json()).error.code, -32700);
		assert.equal((await rpc(base, { jsonrpc: '2.0', id: 1, method: 'ping' }, { 'mcp-protocol-version': '1999-01-01' })).status, 400);
		assert.equal((await rpc(base, { jsonrpc: '2.0', id: 1, method: 'ping' }, { 'mcp-protocol-version': MCP_VERSIONS[0] })).status, 200);

		for (const method of ['GET', 'DELETE']) {
			const r = await globalThis.fetch(base + MCP_PATH, { method });
			assert.equal(r.status, 405, method);
			assert.equal(r.headers.get('allow'), 'POST, OPTIONS');
		}
		const options = await globalThis.fetch(base + MCP_PATH, { method: 'OPTIONS' });
		assert.equal(options.status, 204);
		assert.match(options.headers.get('access-control-allow-headers') ?? '', /mcp-protocol-version/);
	} finally {
		close();
	}
});

test('a tool\'s request counts for its caller: the preview\'s limit per IP holds across the route and the tool', async () => {
	const { base, close } = await serve(createApp({ paywall: { middleware: null, info: { mode: 'none' } }, deps, log: () => {}, web: null, mcp: true, previewLimit: { max: 2, windowMs: 60_000 } }));
	try {
		const call = async () => (await (await rpc(base, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'preview', arguments: look } })).json()).result;
		const direct = (/** @type {Record<string, string>} */ headers = {}) => globalThis.fetch(`${base}/eigenbeleg/preview`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(look) });
		assert.ok(!(await call()).isError);
		assert.equal((await direct()).status, 200);
		const third = await call();
		assert.equal(third.isError, true);
		assert.match(third.content[0].text, /too many previews/);
		// The two headers of a tool's own request mean nothing from outside: no other IP, no way round the limit.
		assert.equal((await direct({ [INTERNAL_HEADER]: '00'.repeat(32), [INTERNAL_IP_HEADER]: '203.0.113.9' })).status, 429);
		assert.equal((await direct({ [INTERNAL_IP_HEADER]: '203.0.113.9' })).status, 429);
	} finally {
		close();
	}
});

test('buy with x402 over MCP: the offer as a tool error, then the files once settled; x402\'s own MCP client pays', async () => {
	const { settled, paywall: wall } = paywall();
	const { base, close } = await serve(createApp({ paywall: wall, deps, log: () => {}, web: null, mcp: true }));
	try {
		const client = await connect(base);

		// offer: the 402 as data, the same as the route's.
		const offer = /** @type {any} */ (await client.callTool({ name: 'offer', arguments: {} }));
		assert.equal(offer.structuredContent.paid, true);
		assert.deepEqual([offer.structuredContent.offer.x402Version, offer.structuredContent.offer.accepts[0].network, offer.structuredContent.offer.accepts[0].payTo], [2, 'near:testnet', 'eigenbeleg.testnet']);

		// A request that cannot be served is refused before a price is named, as on the route.
		const bad = /** @type {any} */ (await client.callTool({ name: 'buy', arguments: { ...job, chain: 'x' } }));
		assert.equal(bad.isError, true);
		assert.ok(!bad.structuredContent?.accepts);
		assert.match(bad.content[0].text, /chain/);

		// Without a payment: x402's PaymentRequired as structuredContent and as the first text, the route's own.
		const unpaid = /** @type {any} */ (await client.callTool({ name: 'buy', arguments: job }));
		assert.equal(unpaid.isError, true);
		const required = unpaid.structuredContent;
		assert.equal(required.x402Version, 2);
		assert.deepEqual(JSON.parse(unpaid.content[0].text), required);
		const direct = await globalThis.fetch(`${base}/eigenbeleg`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(job) });
		assert.deepEqual(required, JSON.parse(Buffer.from(direct.headers.get('payment-required') ?? '', 'base64').toString()));
		assert.equal(required.resource.url, `${base}/eigenbeleg`, 'the resource is the route the payment is settled for');
		assert.equal(settled.length, 0);

		// x402's MCP client: it reads the offer from the tool error and sends the payment in _meta["x402/payment"].
		const paying = wrapMCPClientWithPayment(/** @type {any} */ (client), new x402Client(), { autoPayment: false });
		/** @type {any} */
		let asked = null;
		paying.onPaymentRequired(async ({ paymentRequired }) => {
			asked = paymentRequired;
			return { payment: /** @type {any} */ ({ x402Version: 2, resource: paymentRequired.resource, accepted: paymentRequired.accepts[0], payload: { signedDelegateAction: 'AAAA' } }) };
		});
		const paid = /** @type {any} */ (await paying.callTool('buy', { ...job, document: 'beide' }));
		assert.deepEqual(asked.accepts, required.accepts);
		assert.equal(paid.paymentMade, true);
		assert.ok(!paid.isError);
		assert.equal(paid.paymentResponse.transaction, 'TXHASH');
		assert.equal(settled.length, 1);
		// The summary as text and data; the files as embedded resources, none of them in the summary.
		const summary = paid.structuredContent;
		assert.deepEqual(JSON.parse(paid.content[0].text), summary);
		assert.equal(summary.eigenbelege[0], 'EB-2026-042');
		assert.match(summary.notice, /Test phase \(pilot\)/);
		assert.ok(!('pdf' in summary) && !('csv' in summary) && !('kontoauszuegePdf' in summary));
		const files = paid.content.slice(1);
		assert.deepEqual(files.map((/** @type {any} */ f) => [f.type, f.resource.mimeType]), [['resource', 'application/pdf'], ['resource', 'application/pdf'], ['resource', 'text/csv']]);
		assert.deepEqual(summary.files, files.map((/** @type {any} */ f) => f.resource.uri.replace('eigenbeleg://documents/', '')));
		// Named as the route names its downloads: the receipts' PDF by the first number, the CSV by the range.
		assert.ok(summary.files.includes('EB-2026-042.pdf') && summary.files.some((/** @type {string} */ f) => /^EB-2026-042_.*\.csv$/.test(f)));
		for (const f of files.slice(0, 2)) assert.equal(Buffer.from(f.resource.blob, 'base64').subarray(0, 8).toString(), '%PDF-1.7');
		assert.match(files[2].resource.text, /^\uFEFFBelegnummer;/);
		// The same files as the route gives for the same request.
		const same = await (await globalThis.fetch(`${base}/eigenbeleg`, { method: 'POST', headers: { 'content-type': 'application/json', 'PAYMENT-SIGNATURE': Buffer.from(JSON.stringify({ x402Version: 2, resource: required.resource, accepted: required.accepts[0], payload: { signedDelegateAction: 'AAAA' } })).toString('base64') }, body: JSON.stringify({ ...job, document: 'beide', format: 'json' }) })).json();
		assert.equal(files[2].resource.text, same.csv);
		assert.equal(summary.positions, same.positions);

		// A format asked for through the tool changes nothing: the tool answers with every file.
		const zip = /** @type {any} */ (await paying.callTool('buy', { ...job, format: 'zip' }));
		assert.ok(!zip.isError && zip.content.length === 3);
		await client.close();
	} finally {
		close();
	}
});

test('a failed read through the tool is not charged; without a paywall buy delivers as the route does', async () => {
	const { settled, paywall: wall } = paywall();
	const failing = { ...deps, fetch: async () => { throw new Error('upstream down'); } };
	const a = await serve(createApp({ paywall: wall, deps: /** @type {any} */ (failing), log: () => {}, web: null, mcp: true }));
	try {
		const required = (await (await rpc(a.base, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'buy', arguments: job } })).json()).result.structuredContent;
		const paid = (await (await rpc(a.base, { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'buy', arguments: job, _meta: { 'x402/payment': { x402Version: 2, resource: required.resource, accepted: required.accepts[0], payload: { signedDelegateAction: 'AAAA' } } } } })).json()).result;
		assert.equal(paid.isError, true);
		assert.match(paid.content[0].text, /could not read the chain/);
		assert.ok(!paid._meta);
		assert.equal(settled.length, 0);
	} finally {
		a.close();
	}
	const b = await serve(createApp({ paywall: { middleware: null, info: { mode: 'none' } }, deps, log: () => {}, web: null, mcp: true }));
	try {
		const free = (await (await rpc(b.base, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'buy', arguments: job } })).json()).result;
		assert.ok(!free.isError && !free._meta);
		assert.deepEqual(free.structuredContent.files.map((/** @type {string} */ f) => f.split('.').pop()), ['pdf', 'csv']);
		assert.equal(free.structuredContent.files[0], 'EB-2026-042.pdf');
	} finally {
		b.close();
	}
});
