// The API's HTTP server. Node accepts 16 KiB of request headers by default;
// an x402 v2 payment header carries the signed payment and echoes the 402's
// `resource`, `accepted` and `extensions` (the bazaar description alone is
// several KiB), base64-encoded, so a paying client can pass that limit and get
// 431 before the paywall sees the request. 64 KiB leaves room; the reverse
// proxy in front (Caddy) keeps its own, larger limit.
import { createServer } from 'node:http';

export const MAX_HEADER_BYTES = 64 * 1024;

/**
 * Listen with room for an x402 payment header.
 *
 * @param {import('node:http').RequestListener} app
 * @param {number} port
 * @param {string} host
 * @param {() => void} [ready]
 */
export function listen(app, port, host, ready) {
	return createServer({ maxHeaderSize: MAX_HEADER_BYTES }, app).listen(port, host, ready);
}
