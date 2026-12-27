// SPDX-License-Identifier: AGPL-3.0-or-later
// The request binding of x402 `exact` on `lnbtc`, profile `http:1`: what ties
// an invoice to one HTTP request. The invoice's description hash is
// SHA-256(JCS(binding)), where the binding names the method, the URL, a hash
// of the body bytes and a hash per bound header.
// (specs/schemes/exact/scheme_exact_lnbtc.md, "Request Binding")

import { createHash } from 'node:crypto';

export const PROFILE = 'http:1';
export const DOMAIN = `x402:exact:lnbtc:bolt11:${PROFILE}`;

const HEADER_NAME = /^[!#$%&'*+\-.^_`|~0-9a-z]+$/;
const sha256hex = (/** @type {Uint8Array | string} */ b) => createHash('sha256').update(b).digest('hex');

export class BindingError extends Error {
	/** @param {string} message */
	constructor(message) {
		super(message);
		this.name = 'BindingError';
	}
}

/**
 * JSON as the JSON Canonicalization Scheme (RFC 8785) writes it: members sorted by their UTF-16
 * code units, no whitespace, strings and numbers as ECMAScript serializes them. Values outside
 * its data model (a lone surrogate, a number that is not finite, undefined, a function) throw.
 *
 * @param {unknown} v
 * @returns {string}
 */
export function jcs(v) {
	if (v === null || typeof v === 'boolean') return JSON.stringify(v);
	if (typeof v === 'string') {
		if (!v.isWellFormed()) throw new BindingError('a string is not valid Unicode');
		return JSON.stringify(v);
	}
	if (typeof v === 'number') {
		if (!Number.isFinite(v)) throw new BindingError('a number is not finite');
		return JSON.stringify(v);
	}
	if (Array.isArray(v)) return `[${v.map(jcs).join(',')}]`;
	if (typeof v === 'object') {
		return `{${Object.keys(v)
			.sort()
			.map((k) => `${jcs(k)}:${jcs(/** @type {any} */ (v)[k])}`)
			.join(',')}}`;
	}
	throw new BindingError('not a JSON value');
}

/**
 * Whether `params` is what `http:1` asks for: exactly one member, `headers`, an array of lowercase
 * header names in ascending order without duplicates, and never `payment-signature`.
 * @param {unknown} params
 * @returns {params is { headers: string[] }}
 */
export function isHttpParams(params) {
	if (!params || typeof params !== 'object' || Array.isArray(params)) return false;
	const keys = Object.keys(params);
	if (keys.length !== 1 || keys[0] !== 'headers') return false;
	const { headers } = /** @type {{ headers: unknown }} */ (params);
	if (!Array.isArray(headers)) return false;
	for (let i = 0; i < headers.length; i += 1) {
		const h = headers[i];
		if (typeof h !== 'string' || !HEADER_NAME.test(h) || h === 'payment-signature') return false;
		if (i > 0 && !(Buffer.compare(Buffer.from(headers[i - 1], 'ascii'), Buffer.from(h, 'ascii')) < 0)) return false;
	}
	return true;
}

/**
 * The hash of a bound header's value: SHA-256 of 0x00 where it is absent, of 0x01 and the value
 * otherwise (RFC 9421, section 2.1: trimmed, several lines joined by ", ").
 * @param {string | string[] | undefined} value
 */
export function headerValueHash(value) {
	if (value === undefined) return sha256hex(Uint8Array.of(0));
	const text = (Array.isArray(value) ? value.map((x) => x.trim()).join(', ') : value).trim();
	if (!/^[\x20-\x7e\t]*$/.test(text)) throw new BindingError('a bound header is not plain ASCII');
	return sha256hex(Buffer.concat([Uint8Array.of(1), Buffer.from(text, 'ascii')]));
}

/**
 * The binding of one HTTP request and its hash.
 *
 * @param {object} r
 * @param {string} r.method as sent, e.g. POST
 * @param {string} r.url the absolute http(s) URL with its query, as the client asked for it
 * @param {Uint8Array} [r.body] the content bytes as they came, before any parsing; none: empty
 * @param {Record<string, string | string[] | undefined>} [r.headers] the request's headers, by lowercase name
 * @param {string[]} r.bound the bound header names (isHttpParams)
 * @returns {{ description: string, requestHash: string }} the description bytes as text, and their SHA-256 (64 hex)
 */
export function httpBinding({ method, url, body = new Uint8Array(), headers = {}, bound }) {
	if (!isHttpParams({ headers: bound })) throw new BindingError('the bound headers are not a sorted list of lowercase names');
	if (typeof method !== 'string' || !/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(method)) throw new BindingError('not an HTTP method');
	if (typeof url !== 'string' || !/^https?:\/\/[\x21-\x7e]+$/.test(url) || url.includes('#')) throw new BindingError('not an absolute http(s) URL in ASCII without a fragment');
	let parsed;
	try {
		parsed = new URL(url);
	} catch {
		throw new BindingError('not a URL');
	}
	if (parsed.username || parsed.password) throw new BindingError('the URL carries user information');
	const binding = {
		domain: DOMAIN,
		method,
		url,
		bodyHash: sha256hex(body),
		headers: bound.map((name) => ({ name, valueHash: headerValueHash(headers[name]) }))
	};
	const description = jcs(binding);
	return { description, requestHash: sha256hex(Buffer.from(description, 'utf8')) };
}
