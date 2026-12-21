import { test } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { listen, MAX_HEADER_BYTES } from '../src/listen.js';

/** @param {number} port @param {number} size */
const get = (port, size) =>
	new Promise((resolve, reject) => {
		const req = request({ host: '127.0.0.1', port, path: '/', headers: { 'payment-signature': 'a'.repeat(size) } }, (res) => {
			res.resume();
			resolve(res.statusCode);
		});
		req.on('error', reject);
		req.end();
	});

test('the API accepts an x402 payment header beyond Node’s default 16 KiB', async () => {
	const server = listen((_req, res) => res.end('ok'), 0, '127.0.0.1');
	await new Promise((r) => server.once('listening', r));
	const { port } = /** @type {import('node:net').AddressInfo} */ (server.address());
	try {
		assert.equal(await get(port, 24 * 1024), 200);
		assert.equal(await get(port, MAX_HEADER_BYTES + 1024), 431);
	} finally {
		server.close();
	}
});
