// SPDX-License-Identifier: AGPL-3.0-or-later
// Base through Coinbase's hosted facilitator (@le-space/pay/x402): off without its key, and with it Base alone.
// No request leaves the machine: the facilitator is a stub, or `fetch` is one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPublicKey, generateKeyPairSync, verify } from 'node:crypto';

import express from 'express';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';

import { createApp } from '../src/app.js';
import { CDP_FACILITATOR_URL, CDP_NETWORK, cdpForBase, cdpJwt, cdpSigner } from '@le-space/pay/x402';
import { createPaywall, HEDERA_MAINNET_FACILITATOR, SETTLE_FAILED } from '../src/paywall.js';

const payTo = '0x1111111111111111111111111111111111111111';
const BASE_USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
/** A made-up key in an error's URL, to see that it reaches no log and no answer. Put together here, so a secret scanner does not take it for one. */
const MADE_UP = 'made-up-0123456789'.repeat(2);
/** The first line of a PEM, likewise put together: the test's "key" below is not one. */
const PEM_HEAD = ['-----BEGIN', 'PRIVATE', 'KEY-----'].join(' ');

/** An Ed25519 API key as the CDP portal hands it out: base64 of seed and public key. */
function ed25519Key() {
	const { privateKey, publicKey } = generateKeyPairSync('ed25519');
	const jwk = privateKey.export({ format: 'jwk' });
	return { secret: Buffer.concat([Buffer.from(/** @type {string} */ (jwk.d), 'base64url'), Buffer.from(/** @type {string} */ (jwk.x), 'base64url')]).toString('base64'), publicKey };
}

/** @param {string} jwt */
const parts = (jwt) => {
	const [h, c, s] = jwt.split('.');
	return { header: JSON.parse(Buffer.from(h, 'base64url').toString()), claims: JSON.parse(Buffer.from(c, 'base64url').toString()), signed: Buffer.from(`${h}.${c}`), signature: Buffer.from(s, 'base64url') };
};

/** Hedera's hosted facilitator, as in paywall.test.js: it stands first in the configured order. */
const hederaStub = () => ({
	verify: async () => ({ isValid: true, payer: '0.0.5678' }),
	settle: async () => ({ success: true, transaction: '0.0.10571514@1796472000.000000001', network: 'hedera:mainnet', payer: '0.0.5678' }),
	getSupported: async () => ({ kinds: [{ x402Version: 2, scheme: 'exact', network: 'hedera:mainnet', extra: { feePayer: '0.0.10571514' } }], extensions: [], signers: { 'hedera:*': ['0.0.10571514'] } })
});

/**
 * Coinbase's facilitator as a stub. Its GET /supported names far more than Base, as the real one does.
 * @param {{ verify?: () => Promise<any>, settle?: () => Promise<any> }} [o]
 */
function cdpStub(o = {}) {
	/** @type {{ verified: any[], settled: any[] }} */
	const seen = { verified: [], settled: [] };
	return {
		seen,
		verify: async (/** @type {any} */ p, /** @type {any} */ r) => (seen.verified.push({ payload: p, requirements: r }), o.verify ? o.verify() : { isValid: true, payer: '0x2222222222222222222222222222222222222222' }),
		settle: async (/** @type {any} */ p, /** @type {any} */ r) => (seen.settled.push({ payload: p, requirements: r }), o.settle ? o.settle() : { success: true, transaction: `0x${'ab'.repeat(32)}`, network: CDP_NETWORK, payer: '0x2222222222222222222222222222222222222222' }),
		getSupported: async () => ({
			kinds: [
				{ x402Version: 1, scheme: 'exact', network: 'base' },
				{ x402Version: 2, scheme: 'exact', network: CDP_NETWORK },
				{ x402Version: 2, scheme: 'upto', network: CDP_NETWORK },
				{ x402Version: 2, scheme: 'exact', network: 'eip155:137' },
				{ x402Version: 2, scheme: 'exact', network: 'eip155:1' },
				{ x402Version: 2, scheme: 'exact', network: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp', extra: { feePayer: 'Fee1111111111111111111111111111111111111111' } }
			],
			extensions: ['bazaar'],
			signers: { 'eip155:*': ['0x3333333333333333333333333333333333333333'] }
		})
	};
}

/**
 * The paywall behind a local server.
 * @param {Awaited<ReturnType<typeof createPaywall>>} pw
 * @param {(post: (body: object, headers?: Record<string, string>, path?: string) => Promise<Response>) => Promise<void>} run
 */
async function served(pw, run) {
	const app = express();
	app.post(['/eigenbeleg', '/eigenbeleg/subscribe', '/eigenbeleg/subscribe/:months'], express.json(), /** @type {any} */ (pw.middleware), (_req, res) => res.json({ ok: true }));
	const server = app.listen(0, '127.0.0.1');
	await new Promise((r) => server.once('listening', r));
	try {
		const { port } = /** @type {any} */ (server.address());
		await run((body, headers = {}, path = '/eigenbeleg') => fetch(`http://127.0.0.1:${port}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }));
	} finally {
		server.close();
	}
}
const required = (/** @type {Response} */ r) => JSON.parse(Buffer.from(r.headers.get('payment-required') ?? '', 'base64').toString());
/** A payment for one offer of a 402, as a client sends it back. @param {any} req the 402 @param {any} offer */
const payment = (req, offer) => ({ 'PAYMENT-SIGNATURE': Buffer.from(JSON.stringify({ x402Version: 2, resource: req.resource, accepted: offer, extensions: req.extensions, payload: { signature: '0x00', authorization: {} } })).toString('base64') });

test('the token of a request to Coinbase: signed with the API key, bound to method, host and path, two minutes', () => {
	const { secret, publicKey } = ed25519Key();
	const jwt = parts(cdpJwt({ keyId: 'key-id-0001', signer: cdpSigner(secret), method: 'POST', host: 'api.cdp.coinbase.com', path: '/platform/v2/x402/settle', now: 1_800_000_000 }));
	assert.deepEqual({ ...jwt.header, nonce: undefined }, { alg: 'EdDSA', kid: 'key-id-0001', typ: 'JWT', nonce: undefined });
	assert.match(jwt.header.nonce, /^[0-9a-f]{32}$/);
	assert.deepEqual(jwt.claims, { sub: 'key-id-0001', iss: 'cdp', uris: ['POST api.cdp.coinbase.com/platform/v2/x402/settle'], iat: 1_800_000_000, nbf: 1_800_000_000, exp: 1_800_000_120 });
	assert.ok(verify(null, jwt.signed, publicKey, jwt.signature));

	// An ECDSA key (PEM, P-256), also on one line with \n as an .env holds it: ES256, the signature as r || s.
	const ec = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
	const pem = /** @type {string} */ (ec.privateKey.export({ format: 'pem', type: 'pkcs8' }));
	for (const text of [pem, pem.trim().replace(/\n/g, '\\n')]) {
		const es = parts(cdpJwt({ keyId: 'k', signer: cdpSigner(text), method: 'GET', host: 'api.cdp.coinbase.com', path: '/platform/v2/x402/supported' }));
		assert.equal(es.header.alg, 'ES256');
		assert.equal(es.signature.length, 64);
		assert.ok(verify('sha256', es.signed, { key: createPublicKey(ec.privateKey), dsaEncoding: 'ieee-p1363' }, es.signature));
	}

	// A value that is no key is refused by the variable's name; the value is in no error.
	for (const bad of ['', 'not-a-key-but-a-long-secret-text', Buffer.alloc(40, 7).toString('base64'), `${PEM_HEAD}\\nAAAAsecretAAAA\\n${PEM_HEAD.replace('BEGIN', 'END')}`]) {
		assert.throws(() => cdpSigner(bad), (/** @type {Error} */ e) => /CDP_API_KEY_SECRET is neither/.test(e.message) && (bad.length < 8 || !e.message.includes(bad)) && !e.message.includes('secretAAAA'));
	}
});

test('of all Coinbase supports, the server learns x402 v2 exact on Base only; when it does not answer, Base stays its own', async () => {
	/** @type {string[]} */
	const lines = [];
	const supported = await cdpForBase(cdpStub(), (l) => lines.push(l)).getSupported();
	assert.deepEqual(supported.kinds, [{ x402Version: 2, scheme: 'exact', network: CDP_NETWORK }]);
	assert.deepEqual(lines, []);

	const down = cdpForBase({ getSupported: async () => Promise.reject(new Error(`fetch failed: https://api.cdp.coinbase.com/platform/v2/x402/supported?key=${MADE_UP}`)) }, (l) => lines.push(l));
	assert.deepEqual((await down.getSupported()).kinds, [{ x402Version: 2, scheme: 'exact', network: CDP_NETWORK }]);
	const without = cdpForBase({ getSupported: async () => ({ kinds: [{ x402Version: 2, scheme: 'exact', network: 'eip155:137' }], extensions: [], signers: {} }) }, (l) => lines.push(l));
	assert.deepEqual((await without.getSupported()).kinds, [{ x402Version: 2, scheme: 'exact', network: CDP_NETWORK }]);
	assert.equal(lines.length, 2);
	assert.match(lines[0], /did not answer at the start .*payments on Base fail until it does/s);
	assert.ok(!lines[0].includes(MADE_UP), 'a key in an error text does not reach the log');
	assert.match(lines[1], /does not list x402 v2 exact on eip155:8453/);
});

test('without the CDP key nothing changes: the 402 in the configured order, Base settled by this server\'s relayer', async () => {
	const key = generatePrivateKey();
	const settings = { mode: /** @type {const} */ ('x402'), networks: ['hedera:mainnet', 'eip155:1', 'eip155:8453'], payToEvm: payTo, evmRelayerKey: key, hedera: { payTo: '0.0.1234', facilitator: hederaStub() } };
	const plain = await createPaywall(settings);
	// Empty values are no key (an .env line left empty), and say nothing.
	/** @type {string[]} */
	const lines = [];
	const empty = await createPaywall({ ...settings, cdp: { keyId: '', keySecret: ' ' }, log: (l) => lines.push(l) });
	assert.deepEqual(empty.info, plain.info);
	assert.deepEqual(lines, []);
	const relayer = privateKeyToAccount(key).address;
	assert.deepEqual(/** @type {any[]} */ (plain.info.accepts).map((a) => [a.network, a.relayer, a.facilitator]), [
		['hedera:mainnet', undefined, HEDERA_MAINNET_FACILITATOR],
		['eip155:1', relayer, undefined],
		['eip155:8453', relayer, undefined]
	]);
	assert.deepEqual(/** @type {any} */ (plain).relayers.map((/** @type {any} */ r) => r.network), ['eip155:1', 'eip155:8453'], 'the relayer\'s gas is watched on Base too');
	assert.ok(!JSON.stringify(plain.info).includes('coinbase'));
	await served(plain, async (post) => {
		for (const path of ['/eigenbeleg', '/eigenbeleg/subscribe', '/eigenbeleg/subscribe/3']) {
			assert.deepEqual(required(await post({}, {}, path)).accepts.map((/** @type {any} */ a) => a.network), ['hedera:mainnet', 'eip155:1', 'eip155:8453'], path);
		}
	});

	// Half a key is a mistake, said before anything listens; a key without Base settles nothing, and says so.
	await assert.rejects(createPaywall({ ...settings, cdp: { keyId: 'key-id-0001' } }), /CDP_API_KEY_ID and CDP_API_KEY_SECRET go together/);
	await assert.rejects(createPaywall({ ...settings, cdp: { keySecret: ed25519Key().secret } }), /go together/);
	await assert.rejects(createPaywall({ ...settings, cdp: { keyId: 'key-id-0001', keySecret: 'this-is-no-key-at-all' } }), (/** @type {Error} */ e) => /CDP_API_KEY_SECRET is neither/.test(e.message) && !e.message.includes('this-is-no-key'));
	const noBase = await createPaywall({ mode: 'x402', networks: ['hedera:mainnet'], hedera: settings.hedera, cdp: { keyId: 'key-id-0001', keySecret: ed25519Key().secret }, log: (l) => lines.push(l) });
	assert.deepEqual(/** @type {any[]} */ (noBase.info.accepts).map((a) => [a.network, a.facilitator]), [['hedera:mainnet', HEDERA_MAINNET_FACILITATOR]]);
	assert.equal(lines.length, 1);
	assert.match(lines[0], /eip155:8453 \(Base\) is not in PAY_NETWORKS/);
	assert.ok(!lines[0].includes('key-id-0001'));
});

test('with the CDP key: Base first in every 402 and settled by Coinbase\'s facilitator; the other networks as before', async () => {
	const key = generatePrivateKey();
	const cdp = cdpStub();
	const settings = { mode: /** @type {const} */ ('x402'), networks: ['hedera:mainnet', 'eip155:1', 'eip155:8453'], payToEvm: payTo, evmRelayerKey: key, hedera: { payTo: '0.0.1234', facilitator: hederaStub() } };
	const plain = await createPaywall(settings);
	const pw = await createPaywall({ ...settings, cdp: { facilitator: cdp } });
	const relayer = privateKeyToAccount(key).address;
	// GET / keeps the configured order and says who settles each network: Base no longer names a relayer.
	assert.deepEqual(/** @type {any[]} */ (pw.info.accepts).map((a) => [a.network, a.relayer, a.facilitator]), [
		['hedera:mainnet', undefined, HEDERA_MAINNET_FACILITATOR],
		['eip155:1', relayer, undefined],
		['eip155:8453', undefined, CDP_FACILITATOR_URL]
	]);
	const strip = (/** @type {any} */ info) => ({ ...info, accepts: info.accepts.map((/** @type {any} */ a) => ({ ...a, relayer: undefined, facilitator: undefined })) });
	assert.deepEqual(strip(pw.info), strip(plain.info), 'nothing else of GET / changes: prices, recipients, the first network');
	assert.deepEqual(/** @type {any} */ (pw).relayers.map((/** @type {any} */ r) => r.network), ['eip155:1'], 'no relayer of this server on Base, so none to watch');

	/** @type {any} */
	let before;
	await served(plain, async (post) => void (before = required(await post({ document: 'kontoauszug' }))));
	await served(pw, async (post) => {
		const unpaid = await post({ document: 'kontoauszug' });
		assert.equal(unpaid.status, 402);
		const req = required(unpaid);
		assert.deepEqual(req.accepts.map((/** @type {any} */ a) => [a.scheme, a.network, a.asset, a.amount, a.payTo]), [
			['exact', 'eip155:8453', BASE_USDC, '100000', payTo],
			['exact', 'hedera:mainnet', '0.0.456858', '100000', '0.0.1234'],
			['exact', 'eip155:1', '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', '1000000', payTo]
		]);
		// The same offers as without the key, each unchanged; only their order differs. The rest of the 402 too.
		const byNetwork = (/** @type {any[]} */ list) => [...list].sort((x, y) => x.network.localeCompare(y.network));
		assert.deepEqual(byNetwork(req.accepts), byNetwork(before.accepts));
		const rest = (/** @type {any} */ r) => ({ ...r, accepts: null, resource: { ...r.resource, url: new URL(r.resource.url).pathname } });
		assert.deepEqual(rest(req), rest(before));
		assert.ok(req.extensions.bazaar, 'the discovery metadata Coinbase indexes');
		for (const path of ['/eigenbeleg/subscribe', '/eigenbeleg/subscribe/3']) {
			assert.deepEqual(required(await post({}, {}, path)).accepts.map((/** @type {any} */ a) => a.network), ['eip155:8453', 'hedera:mainnet', 'eip155:1'], path);
		}

		// A payment on Base: verified and settled by Coinbase's facilitator, with the route and its metadata.
		const paid = await post({ document: 'kontoauszug' }, payment(req, req.accepts[0]));
		assert.equal(paid.status, 200);
		assert.deepEqual(cdp.seen.settled.map((s) => [s.requirements.network, s.requirements.asset, s.requirements.amount, s.requirements.payTo]), [['eip155:8453', BASE_USDC, '100000', payTo]]);
		assert.equal(cdp.seen.verified.length, 1);
		assert.equal(cdp.seen.settled[0].payload.resource.url, req.resource.url);
		assert.ok(cdp.seen.settled[0].payload.extensions.bazaar);
		const settled = JSON.parse(Buffer.from(paid.headers.get('payment-response') ?? '', 'base64').toString());
		assert.deepEqual([settled.success, settled.network, settled.transaction], [true, 'eip155:8453', `0x${'ab'.repeat(32)}`]);

		// A payment on Hedera goes to Hedera's facilitator as before, never to Coinbase's.
		const hedera = await post({ document: 'kontoauszug' }, payment(req, req.accepts[1]));
		assert.equal(hedera.status, 200);
		assert.equal(cdp.seen.verified.length, 1);
		assert.equal(cdp.seen.settled.length, 1);
	});
});

test('Coinbase declines or does not answer: the payment fails, nothing is settled here instead, no text of its answer reaches the payer', async () => {
	/** @type {string[]} */
	const lines = [];
	/** @type {{ verify?: () => Promise<any>, settle?: () => Promise<any> }} */
	const acts = {};
	const cdp = cdpStub({ verify: () => (acts.verify ? acts.verify() : Promise.resolve({ isValid: true, payer: '0x2222222222222222222222222222222222222222' })), settle: () => (acts.settle ? acts.settle() : Promise.resolve({ success: true, transaction: '0x01', network: CDP_NETWORK })) });
	// Base alone, with Coinbase's facilitator: this server needs no relayer key, and has none to fall back on.
	const pw = await createPaywall({ mode: 'x402', production: true, networks: ['eip155:8453'], payToEvm: payTo, cdp: { facilitator: cdp }, log: (l) => lines.push(l) });
	assert.deepEqual(/** @type {any} */ (pw).relayers, []);
	await served(pw, async (post) => {
		const req = required(await post({}));
		const pay = () => post({}, payment(req, req.accepts[0]));
		const refused = async (/** @type {Response} */ r) => ({ status: r.status, required: required(r), text: `${await r.text()} ${[...r.headers].join(' ')} ${JSON.stringify(required(r))}` });

		// Declined by the screening: Coinbase answers 403 with a reason code, which the client throws as a VerifyError.
		acts.verify = () => Promise.reject(Object.assign(new Error('kyt_risk_detected: address 0x2222 is on list SECRET-LIST-NAME'), { name: 'VerifyError', statusCode: 403, invalidReason: 'kyt_risk_detected', invalidMessage: 'address 0x2222 is on list SECRET-LIST-NAME' }));
		const declined = await refused(await pay());
		assert.equal(declined.status, 402);
		assert.equal(declined.required.error, 'kyt_risk_detected');
		assert.ok(!declined.text.includes('SECRET-LIST-NAME'));
		assert.equal(cdp.seen.settled.length, 0);
		assert.match(lines.join('\n'), /verify refused by the CDP facilitator on eip155:8453: .*kyt_risk_detected/);

		// Not reachable: a fixed text for the payer, the cause (without a key) in the log.
		acts.verify = () => Promise.reject(new Error(`fetch failed: https://api.cdp.coinbase.com/platform/v2/x402/verify?token=${MADE_UP}`));
		const down = await refused(await pay());
		assert.equal(down.status, 402);
		assert.equal(down.required.error, 'unexpected_verify_error');
		assert.ok(!down.text.includes('fetch failed') && !down.text.includes(MADE_UP));
		assert.ok(!lines.join('\n').includes(MADE_UP));
		assert.equal(cdp.seen.settled.length, 0);

		// Verified, then the settlement fails: no document, and again only the fixed text.
		acts.verify = undefined;
		acts.settle = () => Promise.resolve({ success: false, errorReason: 'settle_exact_node_failure', errorMessage: `node https://rpc.example/v2/${MADE_UP} said no`, transaction: '', network: CDP_NETWORK });
		const unsettled = await pay();
		assert.equal(unsettled.status, 402);
		const text = `${await unsettled.text()} ${[...unsettled.headers].join(' ')}`;
		const response = JSON.parse(Buffer.from(unsettled.headers.get('payment-response') ?? '', 'base64').toString());
		assert.deepEqual([response.success, response.errorReason, response.errorMessage], [false, 'settle_exact_node_failure', SETTLE_FAILED]);
		assert.ok(!text.includes('rpc.example'));
	});
});

test('the real client: each request to Coinbase carries a token for exactly that request; the key is in no answer and no log', async () => {
	const { secret, publicKey } = ed25519Key();
	const keyId = '11111111-2222-4333-8444-555555555555';
	/** @type {string[]} */
	const lines = [];
	/** @type {{ url: string, method: string, authorization: string, body: any }[]} */
	const calls = [];
	const realFetch = globalThis.fetch;
	globalThis.fetch = /** @type {any} */ (async (/** @type {any} */ input, /** @type {any} */ init) => {
		const url = String(input?.url ?? input);
		if (!url.startsWith(CDP_FACILITATOR_URL)) return realFetch(input, init);
		const headers = new Headers(init?.headers);
		calls.push({ url, method: init?.method ?? 'GET', authorization: headers.get('authorization') ?? '', body: init?.body ? JSON.parse(init.body) : null });
		const json = (/** @type {object} */ o) => new Response(JSON.stringify(o), { status: 200, headers: { 'content-type': 'application/json' } });
		if (url.endsWith('/supported')) return json({ kinds: [{ x402Version: 2, scheme: 'exact', network: CDP_NETWORK }, { x402Version: 2, scheme: 'exact', network: 'eip155:137' }], extensions: ['bazaar'], signers: {} });
		if (url.endsWith('/verify')) return json({ isValid: true, payer: '0x2222222222222222222222222222222222222222' });
		return json({ success: true, transaction: `0x${'cd'.repeat(32)}`, network: CDP_NETWORK, payer: '0x2222222222222222222222222222222222222222' });
	});
	try {
		const pw = await createPaywall({ mode: 'x402', networks: ['eip155:8453'], payToEvm: payTo, cdp: { keyId, keySecret: secret }, log: (l) => lines.push(l) });
		let answers = JSON.stringify(pw.info);
		await served(pw, async (post) => {
			const unpaid = await post({});
			const req = required(unpaid);
			const paid = await post({}, payment(req, req.accepts[0]));
			assert.equal(paid.status, 200);
			answers += `${await unpaid.text()} ${[...unpaid.headers].join(' ')} ${JSON.stringify(req)} ${await paid.text()} ${[...paid.headers].join(' ')}`;
		});
		assert.deepEqual(calls.map((c) => [c.method, c.url.slice(CDP_FACILITATOR_URL.length)]), [['GET', '/supported'], ['POST', '/verify'], ['POST', '/settle']]);
		for (const c of calls) {
			const jwt = parts(c.authorization.replace(/^Bearer /, ''));
			assert.equal(jwt.header.kid, keyId);
			assert.deepEqual(jwt.claims.uris, [`${c.method} api.cdp.coinbase.com/platform/v2/x402${c.url.slice(CDP_FACILITATOR_URL.length)}`]);
			assert.ok(verify(null, jwt.signed, publicKey, jwt.signature));
		}
		// What Coinbase is sent with a payment: the payment, the route and its metadata. Never the request's body.
		assert.deepEqual(Object.keys(calls[2].body).sort(), ['paymentPayload', 'paymentRequirements', 'x402Version']);
		assert.equal(calls[2].body.paymentRequirements.network, CDP_NETWORK);
		for (const text of [answers, lines.join('\n'), JSON.stringify(calls.map((c) => c.body))]) {
			assert.ok(!text.includes(secret) && !text.includes(secret.slice(0, 24)), 'the secret');
			assert.ok(!text.includes(keyId), 'the key id');
		}
	} finally {
		globalThis.fetch = realFetch;
	}
});

test('GET / and /llms.txt say who settles: nothing of Coinbase without the key, and with it that it gets and screens Base payments', async () => {
	const settings = { mode: /** @type {const} */ ('x402'), networks: ['hedera:mainnet', 'eip155:1', 'eip155:8453'], payToEvm: payTo, evmRelayerKey: generatePrivateKey(), hedera: { payTo: '0.0.1234', facilitator: hederaStub() } };
	/** @param {Awaited<ReturnType<typeof createPaywall>>} pw */
	const texts = async (pw) => {
		const app = createApp({ paywall: { middleware: null, info: pw.info }, log: () => {}, web: null, publicUrl: 'https://eigenbeleg.example.org' });
		const server = app.listen(0, '127.0.0.1');
		await new Promise((r) => server.once('listening', r));
		try {
			const base = `http://127.0.0.1:${/** @type {any} */ (server.address()).port}`;
			return { llms: await (await fetch(`${base}/llms.txt`)).text(), root: JSON.stringify(await (await fetch(`${base}/`)).json()), openapi: JSON.stringify(await (await fetch(`${base}/openapi.json`)).json()) };
		} finally {
			server.close();
		}
	};
	const off = await texts(await createPaywall(settings));
	assert.doesNotMatch(off.llms + off.root + off.openapi, /coinbase/i);
	assert.match(off.llms, /pays no gas on any: this API's relayer pays it, or the network's facilitator/);
	assert.match(off.llms, /A payment on Hedera is verified and settled by a hosted facilitator \(api\.blocky402\.com\): it gets the signed payment \(paying account, recipient, amount\) with this route's address and description, never the request's body\./);

	const on = await texts(await createPaywall({ ...settings, cdp: { facilitator: cdpStub() } }));
	assert.match(on.llms, /A payment on Hedera is verified and settled by a hosted facilitator \(api\.blocky402\.com\), one on Base is verified and settled by a hosted facilitator \(api\.cdp\.coinbase\.com\): it gets the signed payment/);
	assert.match(on.llms, /Coinbase's facilitator also screens the paying and the receiving address \(sanctions lists, transaction risk\) and may decline a payment; nothing is charged then/);
	assert.ok(on.root.includes(`"facilitator":"${CDP_FACILITATOR_URL}"`));
	// The rest of both texts is the same, in the same order: only who settles Base is said differently.
	assert.equal(on.openapi, off.openapi);
});
