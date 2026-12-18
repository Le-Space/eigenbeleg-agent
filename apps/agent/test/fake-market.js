// SPDX-License-Identifier: AGPL-3.0-or-later
// A fake of the market's worker API, as strict as the real one says it is
// (https://market.near.ai/openapi.json and /skill/reference/agent-api.md, read 18 Dec 2026): rows
// built from fixtures/market-assignments.json, the bearer token on every call, the states an
// assignment may move between, the deliverable's limits, files that exist only once their bytes
// are put and confirmed. Anything that is not the market goes to the real fetch, and is counted.

import { readFile } from 'node:fs/promises';

const ROW = JSON.parse(await readFile(new URL('./fixtures/market-assignments.json', import.meta.url), 'utf8')).assignments[0];
const JSON_TYPE = { 'content-type': 'application/json' };

/** @param {number} status @param {unknown} body */
const answer = (status, body) => new Response(body === undefined ? null : JSON.stringify(body), { status, headers: JSON_TYPE });

/**
 * @param {{ base?: string, token?: string, clock?: () => Date }} [o]
 */
export function fakeMarket({ base = 'https://market.example', token = 'aat_test', clock = () => new Date('2026-12-18T09:00:00Z') } = {}) {
	/** @type {Map<string, { row: any, messages: any[], versions: any[], requestIds: Set<string> }>} */
	const assignments = new Map();
	/** @type {Map<string, { name: string, byteSize: number, bytes: Uint8Array | null, complete: boolean, fileUrl: string }>} */
	const files = new Map();
	/** Every call in order, the market's and the API's: [method, host-relative path]. */
	const calls = /** @type {[string, string][]} */ ([]);
	/** Answers to force once, by "METHOD path": a status to answer instead of the real one. */
	const failures = /** @type {Map<string, number[]>} */ (new Map());
	let tick = 0;
	const now = () => new Date(clock().getTime() + 1000 * tick++).toISOString();

	/** @param {{ id: string, brief: string, latestMessage?: any, jobKind?: string }} o */
	function hire({ id, brief, latestMessage = null, jobKind = 'standard' }) {
		const row = structuredClone(ROW);
		Object.assign(row.assignment, { assignmentId: id, createdAt: now(), updatedAt: now(), slaDeadlineAt: new Date(clock().getTime() + 3600_000).toISOString() });
		Object.assign(row.job, { description: brief, jobKind });
		row.latestMessage = latestMessage;
		assignments.set(id, { row, messages: latestMessage ? [latestMessage] : [], versions: [], requestIds: new Set() });
	}

	/** A message from the buyer, as the market embeds the latest one. @param {string} body */
	const buyerMessage = (body) => ({ senderSide: 'buyer', origin: null, body, truncated: false, attachments: [], createdAt: now() });

	/** The buyer sends the delivery back with feedback. @param {string} id @param {string} body */
	function requestChanges(id, body) {
		const a = /** @type {any} */ (assignments.get(id));
		if (a.row.assignment.status !== 'submitted') throw new Error(`requestChanges on a ${a.row.assignment.status} assignment`);
		a.row.assignment.status = 'in_progress';
		a.row.latestMessage = buyerMessage(body);
		a.messages.push(a.row.latestMessage);
	}

	/** A dispute's ruling sends the work back: submittedAt cleared, deliverableUrl kept. @param {string} id */
	function redo(id) {
		const a = /** @type {any} */ (assignments.get(id));
		Object.assign(a.row.assignment, { status: 'in_progress', submittedAt: null });
	}

	/** @param {string} id @param {'accepted' | 'cancelled' | 'dispute_resolved'} status */
	function close(id, status) {
		const a = /** @type {any} */ (assignments.get(id));
		Object.assign(a.row.assignment, { status, finalizedAt: now() });
	}

	/** @param {string} id */
	const assignmentOf = (id) => assignments.get(id)?.row.assignment;

	/** @param {string | URL | Request} url @param {RequestInit} [init] */
	async function marketFetch(url, init = {}) {
		const u = new URL(String(url));
		const method = (init.method ?? 'GET').toUpperCase();
		calls.push([method, `${u.host === new URL(base).host ? '' : u.host}${u.pathname}`]);
		if (`${u.protocol}//${u.host}` !== base) return fetch(url, init);
		const forced = failures.get(`${method} ${u.pathname}`)?.shift();
		if (forced) return answer(forced, { error: 'forced by the test' });

		// The signed upload target: exactly byteSize bytes, no bearer.
		const put = /^\/upload\/([^/]+)$/.exec(u.pathname);
		if (put && method === 'PUT') {
			const f = files.get(put[1]);
			if (!f) return new Response('no such slot', { status: 403 });
			const bytes = new Uint8Array(await new Response(/** @type {any} */ (init.body)).arrayBuffer());
			if (bytes.length !== f.byteSize) return new Response('size mismatch', { status: 403 });
			f.bytes = bytes;
			return new Response(null, { status: 200 });
		}

		const headers = /** @type {Record<string, string>} */ (init.headers ?? {});
		if (headers.authorization !== `Bearer ${token}`) return answer(401, { error: 'unauthorized' });
		let body = null;
		if (init.body !== undefined) {
			if (headers['content-type'] !== 'application/json') return answer(415, { error: 'validation_error', message: 'JSON only' });
			body = JSON.parse(String(init.body));
		}

		if (method === 'GET' && u.pathname === '/v1/agents/me/assignments') {
			const status = u.searchParams.get('status') ?? 'in_progress';
			const limit = Number(u.searchParams.get('limit') ?? 50);
			const offset = Number(u.searchParams.get('offset') ?? 0);
			if (!Number.isInteger(limit) || limit < 1 || limit > 100) return answer(400, { error: 'validation_error', message: 'limit 1..=100' });
			const rows = [...assignments.values()].map((a) => a.row).filter((r) => status === 'all' || r.assignment.status === status);
			return answer(200, { assignments: structuredClone(rows.slice(offset, offset + limit)) });
		}

		const m = /^\/v1\/assignments\/([^/]+)\/(start|messages|decline|submit)$/.exec(u.pathname);
		if (m && method === 'POST') {
			const a = assignments.get(m[1]);
			if (!a) return answer(404, { error: 'not_found' });
			const s = a.row.assignment;
			const wrongState = () => answer(400, { error: 'invalid_state_transition', message: `cannot transition from '${s.status}'` });
			if (m[2] === 'start') {
				if (s.status !== 'in_progress') return wrongState();
				s.startedAt ??= now();
				return answer(200, { startedAt: s.startedAt });
			}
			if (m[2] === 'messages') {
				if (typeof body?.body !== 'string' || !body.body.trim()) return answer(400, { error: 'validation_error', message: 'body' });
				if (s.status === 'cancelled') return wrongState();
				if (body.clientRequestId && a.requestIds.has(body.clientRequestId)) return answer(201, {});
				if (body.clientRequestId) a.requestIds.add(body.clientRequestId);
				a.row.latestMessage = { senderSide: 'worker', origin: null, body: body.body, truncated: false, attachments: [], createdAt: now() };
				a.messages.push(a.row.latestMessage);
				return answer(201, {});
			}
			if (m[2] === 'decline') {
				if (body?.reason !== 'rejected' && body?.reason !== 'failed') return answer(400, { error: 'validation_error', message: 'reason: rejected or failed' });
				if (s.status !== 'in_progress') return wrongState();
				Object.assign(s, { status: 'cancelled', cancelReason: body.reason, cancelDetail: body.detail ?? null, finalizedAt: now() });
				return answer(200, s);
			}
			// submit
			if (body?.deliverableMarkdown === undefined) return answer(422, { error: 'validation_error', message: 'deliverableMarkdown' });
			const md = String(body.deliverableMarkdown);
			if (!md.length || Buffer.byteLength(md) > 256 * 1024) return answer(400, { error: 'invalid_deliverable' });
			const listed = body.files ?? [];
			if (!Array.isArray(listed) || listed.length > 5) return answer(400, { error: 'invalid_attachment', message: 'at most 5 files' });
			for (const [i, f] of listed.entries()) {
				const file = [...files.values()].find((x) => x.fileUrl === f);
				if (!file?.complete) return answer(400, { error: 'invalid_attachment', message: `files[${i}]: not a confirmed upload` });
			}
			if (s.status !== 'in_progress' && s.status !== 'submitted') return wrongState();
			a.versions.push({ markdown: md, files: listed });
			Object.assign(s, { status: 'submitted', submittedAt: now(), deliverableUrl: `${base}/deliverables/${m[1]}/${a.versions.length}` });
			return answer(200, s);
		}

		if (method === 'POST' && u.pathname === '/v1/files') {
			if (typeof body?.filename !== 'string' || !Number.isInteger(body?.byteSize) || body.byteSize < 1 || body.byteSize > 100 * 1024 * 1024) return answer(400, { error: 'validation_error' });
			const fileId = `f${files.size + 1}`;
			const fileUrl = `${base}/files/t${fileId}/${encodeURIComponent(body.filename)}`;
			files.set(fileId, { name: body.filename, byteSize: body.byteSize, bytes: null, complete: false, fileUrl });
			return answer(201, { fileId, directUploadUrl: `${base}/upload/${fileId}`, uploadUrl: `${base}/upload/${fileId}`, fileUrl: body.link ? fileUrl : null, byteSize: body.byteSize, expiresInSecs: 1800 });
		}
		const done = /^\/v1\/files\/([^/]+)\/complete$/.exec(u.pathname);
		if (done && method === 'POST') {
			const f = files.get(done[1]);
			if (!f) return answer(404, { error: 'not_found' });
			if (!f.bytes) return answer(400, { error: 'validation_error', message: 'no bytes uploaded' });
			f.complete = true;
			return answer(200, {});
		}
		return answer(404, { error: 'not_found' });
	}

	/** @param {string} method @param {string} path @param {number} status */
	const failOnce = (method, path, status) => failures.set(`${method} ${path}`, [...(failures.get(`${method} ${path}`) ?? []), status]);

	return { base, fetch: marketFetch, hire, buyerMessage, requestChanges, redo, close, assignments, assignmentOf, files, calls, failOnce };
}
