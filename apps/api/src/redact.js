// SPDX-License-Identifier: AGPL-3.0-or-later
// Keys out of text that leaves the process: a log line, an error in an answer, a header.
//
// RPC and API URLs often carry a key: in the path (Alchemy and Infura `/v2/<key>`, `/v3/<key>`,
// QuickNode, Ankr), in the query (`?apikey=`, `?key=`, `?token=`) or as user info
// (`https://user:password@host`). Libraries put such URLs into their error messages (viem names the
// URL of a failed request), so every error text that is logged or answered passes `redact` first.
// The values this server was configured with (keepSecret) are taken out besides, wherever they stand.

/** What stands where a key stood. */
export const REDACTED = '[redacted]';

/** The configured values (keys, keyed URLs) that never leave the process. @type {Set<string>} */
const secrets = new Set();

/**
 * Remember configured values that must never appear in a log or an answer (an API key, a keyed URL).
 * Values shorter than 8 characters are ignored: they would match ordinary words.
 * @param {...(string | null | undefined)} values
 */
export function keepSecret(...values) {
	const add = (/** @type {string} */ s) => s.length >= 8 && secrets.add(s);
	for (const v of values) {
		if (typeof v !== 'string') continue;
		const value = v.trim();
		// A URL: its parts that may be a key (user info, path segments, query values), not its host,
		// so a log still says which RPC failed.
		let url = null;
		try {
			url = /^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? new URL(value) : null;
		} catch {
			url = null;
		}
		if (!url) {
			add(value);
			continue;
		}
		for (const part of [url.username, url.password, ...url.pathname.split('/'), ...url.searchParams.values()]) add(decodeSafe(part));
	}
}

/** A URL in running text: scheme, then everything up to white space, a quote or a bracket (so text already redacted stays as it is). */
const URL_IN_TEXT = /\b[a-z][a-z0-9+.-]{1,15}:\/\/[^\s"'<>`[\]]+/gi;
/** Query parameters whose value is a credential. */
const SECRET_PARAM = /^(api[-_]?key|apikey|key|token|access[-_]?token|auth|authorization|secret|client[-_]?secret|password|pass|sig|signature|x-api-key)$/i;
/** A path segment right after these is a key (Alchemy /v2/<key>, Infura /v3/<key>). */
const KEY_AFTER = /^v[0-9]$/i;
/** A path segment that looks like a key: long, letters and digits mixed, not a 0x hash or address. */
const looksLikeKey = (/** @type {string} */ s) => s.length >= 20 && /^[A-Za-z0-9_-]+$/.test(s) && /[A-Za-z]/.test(s) && /[0-9]/.test(s) && !/^0x[0-9a-fA-F]+$/.test(s);

/** @param {string} url */
function redactUrl(url) {
	// Trailing punctuation belongs to the sentence, not the URL.
	const tail = /[.,;:)\]}]+$/.exec(url)?.[0] ?? '';
	let u = tail ? url.slice(0, -tail.length) : url;
	// user:password@host → [redacted]@host
	u = u.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/?#@\s]+@/i, `$1${REDACTED}@`);
	const m = /^([a-z][a-z0-9+.-]*:\/\/[^/?#]*)([^?#]*)(\?[^#]*)?(#.*)?$/i.exec(u);
	if (!m) return u + tail;
	const [, origin, path, query = '', hash = ''] = m;
	const segments = path.split('/');
	const cleanPath = segments.map((s, i) => (s && ((i > 0 && KEY_AFTER.test(segments[i - 1])) || looksLikeKey(s)) ? REDACTED : s)).join('/');
	const cleanQuery = query.replace(/([?&])([^=&]+)=([^&]*)/g, (all, sep, name, value) => (SECRET_PARAM.test(decodeSafe(name)) || looksLikeKey(value) ? `${sep}${name}=${REDACTED}` : all));
	return origin + cleanPath + cleanQuery + hash + tail;
}

/** @param {string} s */
function decodeSafe(s) {
	try {
		return decodeURIComponent(s);
	} catch {
		return s;
	}
}

/**
 * The text without keys: keyed URLs shortened, configured secrets replaced.
 * @param {unknown} value any value; an Error gives its message
 * @returns {string}
 */
export function redact(value) {
	let text = value instanceof Error ? value.message : String(value ?? '');
	// The configured values first, longest first, so a keyed URL goes as a whole before its key.
	for (const s of [...secrets].sort((a, b) => b.length - a.length)) {
		text = text.split(s).join(REDACTED);
		const encoded = encodeURIComponent(s);
		if (encoded !== s) text = text.split(encoded).join(REDACTED);
	}
	return text.replace(URL_IN_TEXT, redactUrl);
}

/**
 * An error for a log line: its stack (or message) without keys, cut to `max` characters.
 * @param {unknown} err
 * @param {number} [max]
 */
export function redactError(err, max = 400) {
	const e = /** @type {any} */ (err);
	return redact(String(e?.stack ?? e?.message ?? e)).slice(0, max);
}
