// SPDX-License-Identifier: AGPL-3.0-or-later
// The proof of control on a Kontoauszug (#145): a challenge for the body that
// is to be paid, the signature checked before anything is paid, the statement
// saying what was shown or that nothing was. Keys are made up; NEAR's RPC
// answer for the made-up key is faked, the rest comes from the recorded fixture.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import { ed25519 } from '@noble/curves/ed25519.js';
import { secp256k1 } from '@noble/curves/secp256k1.js';
import { keccak_256 } from '@noble/hashes/sha3.js';
import { base58, base64 } from '@scure/base';
import { fixedRates } from '@le-space/eigenbeleg';
import { nep413Digest } from '@le-space/control/near';
import { eip191Digest, evmAddressOf } from '@le-space/control/evm';
import { hederaMessageBytes } from '@le-space/control/hedera';

import { createApp } from '../src/app.js';
import { createControl, controlSecret } from '../src/control.js';
import { subscriptionJob } from '../src/subscriptions.js';
import { recordedNear } from '../../agent/src/recorded.js';

const raw = JSON.parse(await readFile(new URL('../../../packages/pipeline/test/fixtures/relay-aurora-2026-11-01.json', import.meta.url), 'utf8'));
const seed = new Uint8Array(32).fill(0x22);
const publicKey = `ed25519:${base58.encode(ed25519.getPublicKey(seed))}`;
const job = {
	chain: 'near',
	network: 'mainnet',
	addresses: ['relay.aurora'],
	period: { from: '2026-11-01', to: '2026-11-01' },
	payer: { name: 'Wolkenfabrik Hosting GmbH – Süd', address: 'Musterstraße 1\n12345 Beispielstadt' },
	document: 'kontoauszug',
	format: 'json'
};

/**
 * NearBlocks and the archival RPC as the fixture has them; the access key asked for answered as
 * `permission` says, or the RPC down.
 * @param {{ permission?: unknown, down?: boolean }} [o]
 */
function chainFetch({ permission = 'FullAccess', down = false } = {}) {
	const recorded = recordedNear(raw);
	/** @type {typeof globalThis.fetch} */
	return async (input, init) => {
		const body = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
		if (body?.params?.request_type === 'view_access_key') {
			if (down) return new Response('busy', { status: 503 });
			const answer = permission === null ? { error: { name: 'HANDLER_ERROR', cause: { name: 'UNKNOWN_ACCESS_KEY' } } } : { result: { nonce: 1, permission } };
			return new Response(JSON.stringify(answer), { headers: { 'content-type': 'application/json' } });
		}
		return recorded(input, init);
	};
}

/** @param {import('express').Express} app */
async function serve(app) {
	const server = app.listen(0, '127.0.0.1');
	await new Promise((r) => server.once('listening', r));
	const { port } = /** @type {any} */ (server.address());
	return { base: `http://127.0.0.1:${port}`, host: `127.0.0.1:${port}`, close: () => server.close() };
}
/** @param {string} base @param {string} path @param {unknown} body */
const post = (base, path, body) => globalThis.fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

/** A NEP-413 signature of a challenge, as a NEAR wallet returns it. @param {any} c the challenge's answer @param {Uint8Array} [key] */
const signNear = (c, key = seed) => ({
	message: c.message,
	signature: base64.encode(ed25519.sign(nep413Digest({ message: c.message, nonce: Uint8Array.from(Buffer.from(c.nep413.nonce, 'hex')), recipient: c.nep413.recipient }), key)),
	publicKey: `ed25519:${base58.encode(ed25519.getPublicKey(key))}`
});

/** @param {{ permission?: unknown, down?: boolean, now?: () => Date, paywall?: any }} [o] */
const app = ({ permission, down, now = () => new Date('2026-11-06T10:00:00Z'), paywall = { middleware: null, info: { mode: 'none' } } } = {}) =>
	createApp({ paywall, deps: { fetch: chainFetch({ permission, down }), rates: fixedRates({ NEAR: '2' }), now }, log: () => {}, web: null });

test('the challenge names account, chain, period and holder (in ASCII), this host, and how to sign', async () => {
	const { base, host, close } = await serve(app());
	try {
		const r = await post(base, '/eigenbeleg/challenge', job);
		assert.equal(r.status, 200);
		const { challenges, next } = await r.json();
		assert.equal(challenges.length, 1);
		const [c] = challenges;
		assert.equal(c.account, 'relay.aurora');
		assert.equal(c.standard, 'NEP-413 (signMessage)');
		assert.match(c.message, new RegExp(`^${host.replace(/\./g, '\\.')} asks you to sign this message`));
		assert.match(c.message, /\nPurpose: Kontoauszug \(account statement\)\nAccount: relay\.aurora\nChain: near \(mainnet\)\nPeriod: 2026-11-01 to 2026-11-01\nAccount holder: Wolkenfabrik Hosting GmbH - Sued\nIssued at: 2026-11-06T10:00:00\.000Z\nExpires at: 2026-11-06T10:10:00\.000Z\nNonce: [0-9a-f]{64}$/);
		assert.equal(c.expiresAt, '2026-11-06T10:10:00.000Z');
		assert.deepEqual(Object.keys(c.nep413), ['recipient', 'nonce', 'nonceBase64']);
		assert.equal(c.nep413.recipient, host);
		assert.equal(Buffer.from(c.nep413.nonceBase64, 'base64').toString('hex'), c.nep413.nonce);
		assert.match(c.how, /full-access key/);
		assert.match(next, /"control"/);
		// Asked for the Eigenbelege alone, or with a broken body: 400, as the paid request would be.
		assert.equal((await post(base, '/eigenbeleg/challenge', { ...job, document: 'eigenbelege', includeKinds: ['fee'] })).status, 400);
		assert.equal((await post(base, '/eigenbeleg/challenge', { ...job, payer: { name: 'X' } })).status, 400);
	} finally {
		close();
	}
});

test('a valid proof goes onto the statement; without one it says "not shown"', async () => {
	const { base, close } = await serve(app());
	try {
		const [c] = (await (await post(base, '/eigenbeleg/challenge', job)).json()).challenges;
		const r = await post(base, '/eigenbeleg', { ...job, control: { 'relay.aurora': signNear(c) } });
		assert.equal(r.status, 200, await r.clone().text());
		const out = await r.json();
		assert.deepEqual(Object.keys(out.kontoauszuege[0].control), ['shown', 'standard', 'publicKey', 'at', 'challengeHash']);
		assert.equal(out.kontoauszuege[0].control.shown, true);
		assert.equal(out.kontoauszuege[0].control.standard, 'NEP-413');
		assert.equal(out.kontoauszuege[0].control.publicKey, publicKey);
		assert.match(out.kontoauszuege[0].control.challengeHash, /^[0-9a-f]{64}$/);
		const withProof = Buffer.from(out.kontoauszuegePdf[0].pdf, 'base64');
		const none = await (await post(base, '/eigenbeleg', job)).json();
		assert.deepEqual(none.kontoauszuege[0].control, { shown: false });
		// The QR code and the lines about it make the statement with the proof the larger file.
		assert.ok(withProof.length > Buffer.from(none.kontoauszuegePdf[0].pdf, 'base64').length);
		// The same challenge signed again, within its ten minutes, for the same statement: the same proof.
		assert.equal((await post(base, '/eigenbeleg', { ...job, control: { 'relay.aurora': signNear(c) } })).status, 200);
	} finally {
		close();
	}
});

test('a proof for another holder or period, another key, a function-call key or a changed challenge is refused (400 with a code)', async () => {
	const { base, close } = await serve(app());
	try {
		const [c] = (await (await post(base, '/eigenbeleg/challenge', job)).json()).challenges;
		const proof = signNear(c);
		/** @param {any} body */
		const code = async (body) => {
			const r = await post(base, '/eigenbeleg', body);
			return [r.status, (await r.json()).code];
		};
		assert.deepEqual(await code({ ...job, payer: { ...job.payer, name: 'Stromwerk Test AG' }, control: { 'relay.aurora': proof } }), [400, 'control-challenge-invalid']);
		assert.deepEqual(await code({ ...job, period: { from: '2026-10-31', to: '2026-11-01' }, control: { 'relay.aurora': proof } }), [400, 'control-challenge-invalid']);
		assert.deepEqual(await code({ ...job, control: { 'relay.aurora': { ...proof, message: proof.message.replace('Sued', 'Nord') } } }), [400, 'control-challenge-invalid']);
		assert.deepEqual(await code({ ...job, control: { 'relay.aurora': { ...signNear(c, new Uint8Array(32).fill(0x23)), publicKey } } }), [400, 'control-signature-invalid']);
		assert.deepEqual(await code({ ...job, control: { 'relay.aurora': { ...proof, signature: 'AAAA' } } }), [400, 'control-signature-invalid']);
		// Shape: an address the request does not name, the Eigenbelege alone, the preview.
		assert.equal((await post(base, '/eigenbeleg', { ...job, control: { 'aurora': proof } })).status, 400);
		assert.equal((await post(base, '/eigenbeleg', { ...job, document: 'eigenbelege', includeKinds: ['fee'], control: { 'relay.aurora': proof } })).status, 400);
		const { payer: _payer, format: _format, ...previewBody } = job;
		assert.equal((await post(base, '/eigenbeleg/preview', { ...previewBody, control: { 'relay.aurora': proof } })).status, 400);
	} finally {
		close();
	}
	const fc = await serve(app({ permission: { FunctionCall: { allowance: null, receiver_id: 'example.near', method_names: [] } } }));
	try {
		const [c] = (await (await post(fc.base, '/eigenbeleg/challenge', job)).json()).challenges;
		const r = await post(fc.base, '/eigenbeleg', { ...job, control: { 'relay.aurora': signNear(c) } });
		assert.deepEqual([r.status, (await r.json()).code], [400, 'control-key-not-of-account']);
	} finally {
		fc.close();
	}
	const down = await serve(app({ down: true }));
	try {
		const [c] = (await (await post(down.base, '/eigenbeleg/challenge', job)).json()).challenges;
		const r = await post(down.base, '/eigenbeleg', { ...job, control: { 'relay.aurora': signNear(c) } });
		assert.deepEqual([r.status, (await r.json()).code], [502, 'control-lookup-failed'], 'the RPC down is no refusal of the proof');
	} finally {
		down.close();
	}
});

test('a challenge expires after ten minutes; a proof is checked before the 402, so a bad one costs nothing', async () => {
	let t = Date.parse('2026-11-06T10:00:00Z');
	const paywall = { middleware: /** @type {import('express').RequestHandler} */ ((_req, res) => void res.status(402).json({ error: 'payment required' })), info: { mode: 'x402' } };
	const { base, close } = await serve(app({ now: () => new Date(t), paywall }));
	try {
		const [c] = (await (await post(base, '/eigenbeleg/challenge', job)).json()).challenges;
		const proof = signNear(c);
		assert.equal((await post(base, '/eigenbeleg', { ...job, control: { 'relay.aurora': proof } })).status, 402, 'a valid proof reaches the paywall');
		assert.equal((await post(base, '/eigenbeleg', { ...job, control: { 'relay.aurora': { ...proof, signature: 'AAAA' } } })).status, 400, 'a bad one never does');
		t += 10 * 60_000;
		const r = await post(base, '/eigenbeleg', { ...job, control: { 'relay.aurora': proof } });
		assert.deepEqual([r.status, (await r.json()).code], [400, 'control-challenge-expired']);
	} finally {
		close();
	}
});

test('another instance with another secret does not take the challenge; one with the same CONTROL_SECRET does', async () => {
	const secret = controlSecret('ab'.repeat(32));
	assert.throws(() => controlSecret('abc'), /64 hex digits/);
	assert.equal(controlSecret(''), null);
	const now = () => new Date('2026-11-06T10:00:00Z');
	const key = new Uint8Array(32).fill(0x11);
	const account = evmAddressOf(secp256k1.getPublicKey(key));
	const evmJob = /** @type {any} */ ({ chain: 'base', network: 'mainnet', addresses: [account], period: { from: '2026-11-01', to: '2026-11-30' }, payer: { name: 'Wolkenfabrik Hosting GmbH' }, document: 'kontoauszug' });
	const [c] = createControl({ secret: /** @type {Uint8Array} */ (secret), now }).challenges(evmJob, 'api.example.com');
	assert.equal(c.standard, 'EIP-191 (personal_sign)');
	// @noble/curves 2: a recovered signature is the recovery bit, then r and s; EIP-191 wants r, s, then v.
	const sig = secp256k1.sign(eip191Digest(c.message), key, { prehash: false, format: 'recovered' });
	const signature = `0x${Buffer.from(sig.subarray(1)).toString('hex')}${(27 + sig[0]).toString(16)}`;
	const withProof = { ...evmJob, proofs: { [account]: { message: c.message, signature } } };
	const shown = await createControl({ secret: /** @type {Uint8Array} */ (secret), now }).verify(withProof, 'api.example.com');
	assert.equal(shown[account].shown, true);
	assert.equal(/** @type {any} */ (shown[account]).standard, 'EIP-191');
	assert.match(/** @type {any} */ (shown[account]).proof, /\n\nSignature \(EIP-191\): 0x[0-9a-f]{130}\nPublic key: 0x0[23][0-9a-f]{64}$/);
	await assert.rejects(createControl({ now }).verify(withProof, 'api.example.com'), (/** @type {any} */ e) => e.code === 'control-challenge-invalid');
	await assert.rejects(createControl({ secret: /** @type {Uint8Array} */ (secret), now }).verify(withProof, 'other.example.com'), (/** @type {any} */ e) => e.code === 'control-challenge-invalid');
});

test('Hedera through the same checks; a chain without a proof, an address BIP-322 does not read, the Eigenbelege alone and a subscription are refused', async () => {
	const now = () => new Date('2026-11-06T10:00:00Z');
	const priv = new Uint8Array(32).fill(0x32);
	const pub = secp256k1.getPublicKey(priv, true);
	const mirror = /** @type {typeof globalThis.fetch} */ (async () => new Response(JSON.stringify({ key: { _type: 'ECDSA_SECP256K1', key: Buffer.from(pub).toString('hex') } })));
	const control = createControl({ fetch: mirror, now });
	const hederaJob = /** @type {any} */ ({ chain: 'hedera', network: 'testnet', addresses: ['0.0.1234567'], period: { from: '2026-11-01', to: '2026-11-30' }, payer: { name: 'Wolkenfabrik Hosting GmbH' }, document: 'beide' });
	const [c] = control.challenges(hederaJob, 'api.example.com');
	const signature = Buffer.from(secp256k1.sign(keccak_256(hederaMessageBytes(c.message)), priv, { prehash: false })).toString('hex');
	const shown = await control.verify({ ...hederaJob, proofs: { '0.0.1234567': { message: c.message, signature } } }, 'api.example.com');
	assert.equal(/** @type {any} */ (shown['0.0.1234567']).standard, 'hedera_signMessage');

	const akash = /** @type {any} */ ({ ...hederaJob, chain: 'akash', addresses: ['akash1example'] });
	assert.throws(() => control.challenges(akash, 'api.example.com'), /no proof of control for akash/);
	assert.throws(() => control.challenges({ ...hederaJob, chain: 'bitcoin', network: 'mainnet', addresses: ['bc1qnotanaddress'] }, 'api.example.com'), /not a Bitcoin mainnet address/);
	assert.throws(() => control.challenges({ ...hederaJob, document: 'eigenbelege' }, 'api.example.com'), /Kontoauszug/);
	assert.throws(() => subscriptionJob({ ...job, period: undefined, format: undefined, email: 'belege@example.org', control: {} }, { today: '2026-11-06', blocks: /** @type {any} */ ({}) }), /control: a subscription/);
});
