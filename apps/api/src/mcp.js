// SPDX-License-Identifier: AGPL-3.0-or-later
// The API as an MCP server (Model Context Protocol): POST /mcp, Streamable HTTP, stateless. An agent that works
// through tools adds this one address and has `preview`, `challenge`, `chains`, `offer` and `buy`.
//
// Every tool is one of the API's own routes, asked over HTTP on this server's own socket: the same checks, the
// same limits per IP, the same paywall, settlement and invoice, the same texts. A tool can do nothing the route
// beside it cannot, and nothing is decided here about a request or a payment.
//
//   preview    POST /eigenbeleg/preview     free
//   challenge  POST /eigenbeleg/challenge   free
//   chains     GET  /blocks                 free
//   offer      GET  /eigenbeleg             free: the 402's offer, as data
//   buy        POST /eigenbeleg             paid with x402, format json
//
// Paying through a tool is x402's MCP transport (@x402/mcp 2.35.0, read on 27 December 2026): a paid tool
// called without a payment answers with a tool error whose structuredContent, and whose first text, is the
// 402's PaymentRequired; the client calls again with the PaymentPayload in the call's `_meta["x402/payment"]`;
// the result carries the settlement in `_meta["x402/payment-response"]`. Here those are the route's
// PAYMENT-REQUIRED, PAYMENT-SIGNATURE and PAYMENT-RESPONSE headers, decoded and encoded, nothing else.
//
// No session, no stream, no state: each POST is answered in its own JSON response; GET and DELETE are 405.
// No dependency: the handful of JSON-RPC methods below are the whole of it; the tests speak to it with the
// official SDK's client.

import { request } from 'node:http';

import { REQUEST_SCHEMA } from './describe.js';

/** Where the server is. */
export const MCP_PATH = '/mcp';
/** The revisions of the protocol this server answers; the first is the one it names when asked for another. */
export const MCP_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];
/** The header a sub-request carries so that it counts for the caller's IP (app.js checks the secret). */
export const INTERNAL_HEADER = 'x-eigenbeleg-internal';
export const INTERNAL_IP_HEADER = 'x-eigenbeleg-client-ip';

const PAYMENT_META = 'x402/payment';
const PAYMENT_RESPONSE_META = 'x402/payment-response';

const { format: _format, ...BUY_PROPERTIES } = REQUEST_SCHEMA.properties;
const { payer: _payer, email: _email, language: _language, control: _control, statementNumber: _sn, number: _n, ...PREVIEW_PROPERTIES } = BUY_PROPERTIES;

/** @param {string} text */
const said = (text) => ({ type: 'text', text });
/** @param {unknown} v */
const b64json = (v) => Buffer.from(JSON.stringify(v)).toString('base64');
/** @param {unknown} header a base64 JSON header, or nothing */
function fromB64json(header) {
	if (typeof header !== 'string' || !header) return null;
	try {
		const v = JSON.parse(Buffer.from(header, 'base64').toString('utf8'));
		return v && typeof v === 'object' ? v : null;
	} catch {
		return null;
	}
}
/** A file's name as a path segment. @param {unknown} n */
const fileName = (n) => String(n ?? 'document').replace(/[^A-Za-z0-9._-]/g, '_');

/**
 * @param {object} o
 * @param {string} o.secret this process's secret for its own sub-requests (app.js)
 * @param {string} o.version the build's version
 * @param {string} o.notice the test phase's notice
 * @param {string} o.terms the path of the terms of business
 * @param {(req: import('express').Request) => string} o.base this instance's public origin for a request
 * @returns {import('express').RequestHandler}
 */
export function createMcp({ secret, version, notice, terms, base }) {
	/**
	 * One of this server's own routes, asked on the socket the MCP request came in on: for the caller's IP,
	 * host and scheme, so limits, links and the 402's resource are the caller's.
	 * @param {import('express').Request} req
	 * @param {{ method: 'GET' | 'POST', path: string, body?: unknown, headers?: Record<string, string> }} what
	 * @returns {Promise<{ status: number, headers: import('node:http').IncomingHttpHeaders, text: string }>}
	 */
	const ask = (req, { method, path, body, headers = {} }) =>
		new Promise((resolve, reject) => {
			const data = body === undefined ? null : Buffer.from(JSON.stringify(body));
			const address = req.socket.localAddress ?? '127.0.0.1';
			const sub = request(
				{
					host: address.startsWith('::ffff:') ? address.slice(7) : address,
					port: req.socket.localPort,
					method,
					path,
					headers: {
						host: req.get('host') ?? '',
						'x-forwarded-proto': req.get('x-forwarded-proto') === 'https' ? 'https' : req.protocol,
						accept: 'application/json',
						[INTERNAL_HEADER]: secret,
						[INTERNAL_IP_HEADER]: req.ip ?? '',
						...(data ? { 'content-type': 'application/json', 'content-length': String(data.length) } : {}),
						...headers
					}
				},
				(res) => {
					/** @type {Buffer[]} */
					const chunks = [];
					res.on('data', (c) => chunks.push(c));
					res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, text: Buffer.concat(chunks).toString('utf8') }));
					res.on('error', reject);
				}
			);
			sub.on('error', reject);
			sub.end(data ?? undefined);
		});

	/** @param {string} text */
	const parsed = (text) => {
		try {
			return JSON.parse(text);
		} catch {
			return null;
		}
	};
	/**
	 * A route's JSON answer as a tool's result: the data as text and as structuredContent; an answer of 400 and
	 * above as a tool error with the route's own words.
	 * @param {{ status: number, text: string }} r
	 */
	const answered = (r) => {
		const json = parsed(r.text);
		if (r.status >= 400) return { content: [said(typeof json?.error === 'string' ? json.error : `the API answered ${r.status}`)], isError: true, ...(json && typeof json === 'object' ? { structuredContent: json } : {}) };
		return { content: [said(JSON.stringify(json ?? r.text, null, 1))], ...(json && typeof json === 'object' && !Array.isArray(json) ? { structuredContent: json } : {}) };
	};
	/** The 402 of a paid route as x402's MCP transport says it. @param {any} required */
	const paymentRequired = (required) => ({ content: [said(JSON.stringify(required))], structuredContent: required, isError: true });

	const BUSINESS = `For businesses only (§ 14 BGB) under the terms of business (${terms}); buy only for someone who acts for their business.`;
	const TOOLS = [
		{
			name: 'preview',
			title: 'Preview (free)',
			description: `Free. What a request would deliver: the positions, counts and totals of the payer's own addresses on one chain in a period, without files. Call it first; the same input as buy, without payer. ${notice}`,
			inputSchema: { type: 'object', properties: PREVIEW_PROPERTIES, required: ['chain', 'addresses', 'period'] },
			annotations: { title: 'Preview (free)', readOnlyHint: true, openWorldHint: true },
			run: (/** @type {import('express').Request} */ req, /** @type {any} */ args) => ask(req, { method: 'POST', path: '/eigenbeleg/preview', body: args }).then(answered)
		},
		{
			name: 'challenge',
			title: 'Challenge for a proof of control (free)',
			description: 'Free, optional. Per address a message to sign with the account\'s key; the signatures go into buy as `control` and prove on the statement that the requester controls the account. The same input as buy.',
			inputSchema: { type: 'object', properties: BUY_PROPERTIES, required: ['chain', 'addresses', 'period'] },
			annotations: { title: 'Challenge for a proof of control (free)', readOnlyHint: true, openWorldHint: false },
			run: (/** @type {import('express').Request} */ req, /** @type {any} */ args) => ask(req, { method: 'POST', path: '/eigenbeleg/challenge', body: args }).then(answered)
		},
		{
			name: 'chains',
			title: 'Chains and what each needs (free)',
			description: 'Free. The chains and networks this instance reads, with the kinds of movement and the currencies each knows: what `chain`, `network`, `includeKinds` and `currency` may be.',
			inputSchema: { type: 'object', properties: {} },
			annotations: { title: 'Chains and what each needs (free)', readOnlyHint: true, openWorldHint: false },
			run: (/** @type {import('express').Request} */ req) => ask(req, { method: 'GET', path: '/blocks' }).then(answered)
		},
		{
			name: 'offer',
			title: 'Price and how to pay (free)',
			description: 'Free. What buy costs and on which networks it can be paid: the x402 offer (PaymentRequired) as data, without buying. The price follows `document`; the offer of an actual request is the one buy answers with.',
			inputSchema: { type: 'object', properties: {} },
			annotations: { title: 'Price and how to pay (free)', readOnlyHint: true, openWorldHint: false },
			run: async (/** @type {import('express').Request} */ req) => {
				const r = await ask(req, { method: 'GET', path: '/eigenbeleg' });
				const required = r.status === 402 ? fromB64json(r.headers['payment-required']) : null;
				const o = required
					? { paid: true, how: `x402: call buy; it answers with this offer for the request sent; pay it and call buy again with the payment in _meta["${PAYMENT_META}"]. The same request can be bought over HTTP: ${base(req)}/llms.txt.`, offer: required }
					: { paid: false, how: `This instance names no x402 offer here; ${base(req)}/llms.txt says how it is paid.` };
				return { content: [said(JSON.stringify(o, null, 1))], structuredContent: o };
			}
		},
		{
			name: 'buy',
			title: 'Buy the documents (paid, x402)',
			description: `Paid per call with x402. The documents for the payer's own addresses on one chain in a period: Kontoauszug (account statement), Eigenbelege (self-issued receipts) or both, as PDF/A-2b and CSV, with a summary. Called without a payment it answers with the price and how to pay (x402 PaymentRequired); call again with the payment in _meta["${PAYMENT_META}"]. A request that cannot be served is refused before any payment; a failed read charges nothing. ${BUSINESS} ${notice} Pass the notice on to the person with the documents.`,
			inputSchema: { type: 'object', properties: BUY_PROPERTIES, required: REQUEST_SCHEMA.required },
			annotations: { title: 'Buy the documents (paid, x402)', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
			run: buy
		}
	];

	/**
	 * POST /eigenbeleg with format json; the payment, where the call carries one, as the route's header.
	 * @param {import('express').Request} req @param {any} args @param {any} meta the call's _meta
	 */
	async function buy(req, args, meta) {
		const payment = meta?.[PAYMENT_META];
		const body = { ...(args && typeof args === 'object' && !Array.isArray(args) ? args : {}), format: 'json' };
		const r = await ask(req, { method: 'POST', path: '/eigenbeleg', body, headers: payment && typeof payment === 'object' ? { 'payment-signature': b64json(payment) } : {} });
		if (r.status === 402) {
			const required = fromB64json(r.headers['payment-required']);
			if (required) return paymentRequired(required);
			return { content: [said(`This instance takes no x402 payment through this tool; ${base(req)}/llms.txt says how it is paid.`)], isError: true };
		}
		const json = parsed(r.text);
		if (r.status >= 400 || !json || typeof json !== 'object') return answered(r);
		// The files as embedded resources, everything else as the summary.
		const { pdf, kontoauszuegePdf, csv, invoice, ...summary } = json;
		/** @type {any[]} */
		const files = [];
		const uri = (/** @type {unknown} */ name) => `eigenbeleg://documents/${fileName(name)}`;
		for (const s of Array.isArray(kontoauszuegePdf) ? kontoauszuegePdf : []) files.push({ type: 'resource', resource: { uri: uri(`${s.number}.pdf`), mimeType: 'application/pdf', blob: s.pdf } });
		if (typeof pdf === 'string') files.push({ type: 'resource', resource: { uri: uri(`${summary.eigenbelege?.[0] ?? summary.number}.pdf`), mimeType: 'application/pdf', blob: pdf } });
		if (typeof csv === 'string') files.push({ type: 'resource', resource: { uri: uri(`${summary.number}.csv`), mimeType: 'text/csv', text: csv } });
		const { pdf: invoicePdf, ...invoiceSummary } = invoice && typeof invoice === 'object' ? invoice : {};
		if (typeof invoicePdf === 'string') files.push({ type: 'resource', resource: { uri: uri(invoiceSummary.file), mimeType: 'application/pdf', blob: invoicePdf } });
		const told = { ...summary, ...(invoice ? { invoice: invoiceSummary } : {}), files: files.map((f) => f.resource.uri.split('/').pop()) };
		const settled = fromB64json(r.headers['payment-response']);
		return { content: [said(JSON.stringify(told, null, 1)), ...files], structuredContent: told, ...(settled ? { _meta: { [PAYMENT_RESPONSE_META]: settled } } : {}) };
	}

	const RESOURCES = [
		{ uri: 'eigenbeleg://llms.txt', name: 'llms.txt', title: 'The API for agents', description: 'What is sold, to whom, the prices, how to pay, what is kept, and the notes to pass on to the person.', mimeType: 'text/markdown', path: '/llms.txt' },
		{ uri: 'eigenbeleg://openapi.json', name: 'openapi.json', title: 'The API as OpenAPI 3.1', description: 'The HTTP routes these tools stand for.', mimeType: 'application/json', path: '/openapi.json' }
	];
	const PROMPTS = [
		{
			name: 'statement-for-a-month',
			title: 'Account statement for a month',
			description: 'Preview first, show the person the price and the test phase\'s notice, then buy.',
			arguments: [
				{ name: 'chain', description: 'The chain, one of the tool chains', required: true },
				{ name: 'addresses', description: 'One to ten own addresses, separated by commas', required: true },
				{ name: 'month', description: 'The month as YYYY-MM, a finished one', required: true }
			]
		}
	];
	/** @param {Record<string, unknown>} a */
	const promptText = (a) =>
		`Get the account statement (Kontoauszug) for ${String(a.addresses ?? '<addresses>')} on ${String(a.chain ?? '<chain>')} for ${String(a.month ?? '<YYYY-MM>')} from the Eigenbeleg tools.\n` +
		'1. Call preview with chain, addresses and period { "month": … } and "document": "kontoauszug". Tell me the positions and totals it finds.\n' +
		'2. Call offer and tell me the price and the networks I can pay on. Ask me for my company\'s name and postal address (the payer) and confirm that I act for my business.\n' +
		`3. Tell me this notice in full: ${notice}\n` +
		'4. Only after my yes: call buy with the same input and the payer, pay the offer it answers with, and give me every file with the summary and, where there is one, the invoice.';

	const instructions = `Eigenbeleg: account statements (Kontoauszug) and self-issued receipts (Eigenbeleg) for a person's own blockchain addresses, as PDF/A-2b and CSV for bookkeeping, with each day's EUR rate. Call preview first (free), then buy (paid per call with x402). ${BUSINESS} ${notice} Tell the person so with every delivery; never present the documents as checked. Read the resource eigenbeleg://llms.txt for the prices, the choices to settle with the person and what is kept.`;

	/** @param {unknown} id @param {number} code @param {string} message */
	const rpcError = (id, code, message) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });

	/**
	 * @param {import('express').Request} req @param {any} msg a JSON-RPC request
	 * @returns {Promise<any>} the result
	 */
	async function result(req, msg) {
		const params = msg.params && typeof msg.params === 'object' ? msg.params : {};
		switch (msg.method) {
			case 'initialize':
				return {
					protocolVersion: MCP_VERSIONS.includes(params.protocolVersion) ? params.protocolVersion : MCP_VERSIONS[0],
					capabilities: { tools: {}, resources: {}, prompts: {} },
					serverInfo: { name: 'eigenbeleg', title: 'Eigenbeleg', version: version || '0.0.0', websiteUrl: base(req) || undefined },
					instructions
				};
			case 'ping':
				return {};
			case 'tools/list':
				return { tools: TOOLS.map(({ run: _run, ...t }) => t) };
			case 'tools/call': {
				const tool = TOOLS.find((t) => t.name === params.name);
				if (!tool) throw Object.assign(new Error(`Unknown tool: ${String(params.name).slice(0, 60)}`), { code: -32602 });
				try {
					return await tool.run(req, params.arguments ?? {}, params._meta);
				} catch {
					// The sub-request itself failed (never the route's answer): nothing was bought.
					return { content: [said('the API could not be reached from its MCP server; nothing was charged. Try again.')], isError: true };
				}
			}
			case 'resources/list':
				return { resources: RESOURCES.map(({ path: _path, ...r }) => r) };
			case 'resources/templates/list':
				return { resourceTemplates: [] };
			case 'resources/read': {
				const resource = RESOURCES.find((r) => r.uri === params.uri);
				if (!resource) throw Object.assign(new Error(`Resource not found: ${String(params.uri).slice(0, 100)}`), { code: -32002 });
				const r = await ask(req, { method: 'GET', path: resource.path });
				if (r.status !== 200) throw Object.assign(new Error('the resource could not be read'), { code: -32603 });
				return { contents: [{ uri: resource.uri, mimeType: resource.mimeType, text: r.text }] };
			}
			case 'prompts/list':
				return { prompts: PROMPTS };
			case 'prompts/get': {
				const prompt = PROMPTS.find((p) => p.name === params.name);
				if (!prompt) throw Object.assign(new Error(`Unknown prompt: ${String(params.name).slice(0, 60)}`), { code: -32602 });
				return { description: prompt.description, messages: [{ role: 'user', content: said(promptText(params.arguments && typeof params.arguments === 'object' ? params.arguments : {})) }] };
			}
			default:
				throw Object.assign(new Error(`Method not found: ${String(msg.method).slice(0, 60)}`), { code: -32601 });
		}
	}

	return async (req, res) => {
		// For clients in a browser: no cookie and no credential is read here, the tools are public.
		res.setHeader('Access-Control-Allow-Origin', '*');
		if (req.method === 'OPTIONS') {
			res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
			res.setHeader('Access-Control-Allow-Headers', 'content-type, accept, mcp-protocol-version, mcp-session-id, last-event-id');
			res.setHeader('Access-Control-Max-Age', '86400');
			return void res.status(204).end();
		}
		if (req.method !== 'POST') return void res.status(405).set('Allow', 'POST, OPTIONS').json(rpcError(null, -32000, 'Method not allowed: this server is stateless; POST one JSON-RPC message per request'));
		const asked = req.get('mcp-protocol-version');
		if (asked && !MCP_VERSIONS.includes(asked)) return void res.status(400).json(rpcError(null, -32000, `Unsupported MCP-Protocol-Version; this server speaks ${MCP_VERSIONS.join(', ')}`));
		const msg = req.body;
		if (!msg || typeof msg !== 'object' || Array.isArray(msg) || msg.jsonrpc !== '2.0') return void res.status(400).json(rpcError(null, -32600, 'Invalid Request: one JSON-RPC 2.0 message per POST'));
		// A notification or a response: accepted, nothing to answer.
		if (typeof msg.method !== 'string' || msg.id === undefined || msg.id === null) return void res.status(202).end();
		try {
			res.json({ jsonrpc: '2.0', id: msg.id, result: await result(req, msg) });
		} catch (e) {
			const code = /** @type {any} */ (e)?.code;
			res.json(typeof code === 'number' ? rpcError(msg.id, code, /** @type {Error} */ (e).message) : rpcError(msg.id, -32603, 'Internal error'));
		}
	};
}
