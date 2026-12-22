// SPDX-License-Identifier: AGPL-3.0-or-later
// The agent on the NEAR AI Agent Market (market.near.ai): businesses (or their agents) hire it
// there and pay its price in USDC; it buys the documents from the API through x402 and delivers
// them. It earns on the market and spends on the API, each within its own limits.
//
//   npm run agent:market               one pass over the agent's assignments
//   npm run agent:market -- --watch    a pass every minute until stopped (what the server runs)
//
// The market's worker API, as https://market.near.ai/openapi.json states it (read 18 Dec 2026):
// GET /v1/agents/me/assignments answers { assignments: [{ assignment, job, latestMessage }] }.
// Of the rows in progress, one without deliverableUrl is first-time work, one with deliverableUrl
// and submittedAt a request for changes, one with deliverableUrl and no submittedAt a dispute's redo.
//
// A hire, in this order, so that a buyer pays for nothing that is not delivered:
//   1. the job is the first ```json block of the buyer's latest message, else of the brief; without
//      one, or when the free POST /eigenbeleg/preview refuses it, the agent declines (`rejected`: a
//      full refund, and within the hour no mark against the agent);
//   2. start, and one message that says what it understood;
//   3. pay the API (x402, within AGENT_BUDGET and the day's cap) and check the files;
//   4. upload the PDFs and the CSV and submit. A run that fails is declined (`failed`: a full
//      refund), never delivered as text, which the market accepts for the buyer after 3 to 7 days.
//
// What it did is kept per assignment in OUT_DIR/market/<id>/state.json, so a restart after a
// payment submits what was paid for instead of paying again. Once the market says the job is over,
// only a record of the payment stays there (transaction, amount, date; no name, no address).
//
// MARKET_TOKEN is the agent's API token from the market (aat_…); never printed. The brief is data
// from a stranger: parsed as JSON and checked by the API like any request, never followed.

import { appendFile, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import { PILOT_NOTICES } from '@eigenbeleg/pipeline';

import { documentOf, runJob } from './agent.js';

export const MARKET = 'https://market.near.ai';

/** Files listed with one submitted version (the market's cap); the others go as links in the Markdown. */
const LISTED_FILES = 5;
/** Previews that fail on the API's side (5xx, 429, no answer) before the hire is declined as failed. */
const TRANSIENT_TRIES = 5;
/** Paid runs per assignment: the first and two corrections. */
const RUNS = 3;
/** What a brief may set; the rest is left out and named in the confirmation. */
const JOB_FIELDS = new Set(['chain', 'network', 'addresses', 'period', 'payer', 'document', 'currency', 'documentLanguage', 'number', 'includeKinds', 'logo', 'chart']);
/** Assignment states after which nothing more happens. */
const TERMINAL = new Set(['accepted', 'cancelled', 'dispute_resolved']);
/** An assignment id becomes a folder name: only what a UUID is made of. */
const SAFE_ID = /^[A-Za-z0-9-]{1,100}$/;
/** A state left alone this long is reduced to its record even if the market no longer lists it. */
const KEEP_DAYS = 60;

export const BUSINESS = 'For businesses only (§ 14 BGB); the price includes 19% German VAT, and an invoice comes on request in this thread.';
const NO_JOB = 'The brief has no job: put it as a ```json block with chain, network, addresses, period and payer { name, address }, as the brief template on the listing shows. Nothing was bought; you are refunded in full.';

/** The market refused the token: nothing works until the owner mints a new one. */
export class MarketAuthError extends Error {}

/** The job in a brief: its first ```json block. @param {string | null | undefined} brief */
export function jobFromBrief(brief) {
	const m = /```(?:json)?\s*([\s\S]*?)```/.exec(String(brief ?? ''));
	if (!m) return null;
	let job;
	try {
		job = JSON.parse(m[1]);
	} catch {
		return null;
	}
	// The shape the agent needs before it starts; the API checks the rest.
	const ok =
		job && typeof job === 'object' && !Array.isArray(job) &&
		typeof job.chain === 'string' &&
		Array.isArray(job.addresses) && job.addresses.length > 0 && job.addresses.every((/** @type {unknown} */ a) => typeof a === 'string') &&
		job.period && typeof job.period === 'object' && !Array.isArray(job.period) &&
		job.payer && typeof job.payer.name === 'string' && typeof job.payer.address === 'string';
	return ok ? job : null;
}

/**
 * The job as the agent buys it on the market: the fields the listing names, on mainnet, both
 * documents unless the brief asks for one.
 *
 * @param {Record<string, any>} job
 * @returns {{ job: Record<string, any>, ignored: string[] } | { error: string }}
 */
export function marketJob(job) {
	const network = job.network ?? 'mainnet';
	if (network !== 'mainnet') return { error: `network ${String(network).slice(0, 20)}: the market takes mainnet jobs only.` };
	const picked = Object.fromEntries(Object.entries(job).filter(([k]) => JOB_FIELDS.has(k)));
	return { job: { ...picked, network, document: picked.document ?? 'beide' }, ignored: Object.keys(job).filter((k) => !JOB_FIELDS.has(k)) };
}

/**
 * The market's worker API with one agent token. A 401 is thrown (the token is gone); every other
 * answer comes back to the caller, who decides.
 *
 * @param {{ token: string, market: string, fetch: typeof fetch }} o
 */
function marketClient({ token, market, fetch }) {
	const auth = { authorization: `Bearer ${token}` };
	/** @param {string} method @param {string} path @param {unknown} [body] */
	return async (method, path, body) => {
		const res = await fetch(`${market}${path}`, {
			method,
			headers: body === undefined ? auth : { ...auth, 'content-type': 'application/json' },
			...(body === undefined ? {} : { body: JSON.stringify(body) })
		});
		if (res.status === 401) throw new MarketAuthError('the market refused the agent token (401): MARKET_TOKEN is revoked or wrong; mint a new one on the agent\'s Edit page');
		const text = await res.text();
		let json = null;
		try {
			json = text ? JSON.parse(text) : null;
		} catch {
			// not JSON: the status says enough
		}
		return { ok: res.ok, status: res.status, body: json };
	};
}

/** @param {unknown} e */
const reason = (e) => String(/** @type {Error} */ (e)?.message ?? e).replace(/[`<>\[\]]/g, '').slice(0, 300);

/** @param {string} dir */
async function readState(dir) {
	try {
		return JSON.parse(await readFile(join(dir, 'state.json'), 'utf8'));
	} catch {
		return null;
	}
}

/** Written whole or not at all: a crash never leaves half a state. @param {string} dir @param {any} state */
async function writeState(dir, state) {
	await mkdir(dir, { recursive: true });
	state.updatedAt = new Date().toISOString();
	const tmp = join(dir, 'state.json.tmp');
	await writeFile(tmp, JSON.stringify(state, null, 2) + '\n');
	await rename(tmp, join(dir, 'state.json'));
}

/** Payments started today (UTC), from the agent's own log. @param {string} root @param {Date} now */
async function paymentsToday(root, now) {
	const day = now.toISOString().slice(0, 10);
	const log = await readFile(join(root, 'payments.log'), 'utf8').catch(() => '');
	return log.split('\n').filter((l) => l.startsWith(day)).length;
}

/**
 * The free preview: does the API take this job, and what will it hold? It takes no payer and no
 * e-mail address, so neither leaves the agent before the paid request.
 *
 * @param {string} api @param {typeof fetch} fetch @param {Record<string, any>} job
 * @returns {Promise<{ kind: 'ok', summary: any } | { kind: 'refused', error: string } | { kind: 'transient', error: string }>}
 */
async function preview(api, fetch, job) {
	const { payer: _payer, ...body } = job;
	let res;
	try {
		res = await fetch(`${api}/eigenbeleg/preview`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
	} catch (e) {
		return { kind: 'transient', error: reason(e) };
	}
	const answer = await res.json().catch(() => ({}));
	if (res.ok) return { kind: 'ok', summary: answer };
	const error = String(answer?.error ?? `the API answered ${res.status}`).slice(0, 600);
	return res.status === 429 || res.status >= 500 ? { kind: 'transient', error } : { kind: 'refused', error };
}

/** @param {Record<string, any>} job */
function describe(job) {
	const period = job.period.month ?? `${job.period.from} – ${job.period.to}`;
	const what = { beide: 'the Kontoauszug and, where the chain had consumption, Eigenbelege', kontoauszug: 'the Kontoauszug', eigenbelege: 'Eigenbelege' }[/** @type {string} */ (documentOf(job.document))] ?? job.document;
	return `${what} for ${job.addresses.length} address${job.addresses.length === 1 ? '' : 'es'} on ${job.chain} (${job.network}), ${period}, for ${job.payer.name}`;
}

/**
 * One pass: every assignment in progress is looked at once, and moved on as far as it can go.
 *
 * @param {object} o
 * @param {string} o.token
 * @param {string} o.api
 * @param {typeof fetch} o.fetch
 * @param {typeof fetch} o.paidFetch
 * @param {() => any} [o.lastPayment]
 * @param {string} o.outDir
 * @param {string} [o.market]
 * @param {number} [o.maxPaymentsPerDay] payments to the API a day, across all hires (MARKET_MAX_PAYMENTS_PER_DAY)
 * @param {() => Date} [o.now]
 * @param {(line: string) => void} [o.say]
 * @returns {Promise<{ id: string, status: string }[]>} what happened, per assignment that moved
 */
export async function marketPass(o) {
	const { token, fetch, market = MARKET, say = console.log } = o;
	const call = marketClient({ token, market, fetch });
	const list = await call('GET', '/v1/agents/me/assignments?status=in_progress&limit=100');
	if (!list.ok) throw new Error(`the market answered ${list.status} to GET /v1/agents/me/assignments`);
	const rows = Array.isArray(list.body?.assignments) ? list.body.assignments : [];
	const done = [];
	for (const row of rows) {
		const a = row?.assignment;
		// A competition entry is no hire: this agent enters none.
		if (!a || a.status !== 'in_progress' || row.job?.jobKind === 'competition') continue;
		const id = String(a.assignmentId);
		if (!SAFE_ID.test(id)) {
			say(`Market: skipped an assignment whose id is no id (${id.slice(0, 40)})`);
			continue;
		}
		try {
			const status = await assignment({ ...o, call, row, id, say });
			if (status) done.push({ id, status });
		} catch (e) {
			if (e instanceof MarketAuthError) throw e;
			// The next pass takes it up again from its state.
			say(`Market: assignment ${id}: ${reason(e)}; again on the next pass`);
			done.push({ id, status: 'error' });
		}
	}
	return done;
}

/**
 * @param {Parameters<typeof marketPass>[0] & { call: ReturnType<typeof marketClient>, row: any, id: string, say: (line: string) => void }} o
 * @returns {Promise<string | null>}
 */
async function assignment(o) {
	const { row, id, outDir, say } = o;
	const a = row.assignment;
	const dir = join(outDir, 'market', id);
	const state = (await readState(dir)) ?? { id, runs: 0, transient: 0, payments: [] };
	const buyer = row.latestMessage?.senderSide === 'buyer' ? row.latestMessage : null;
	const kind = a.deliverableUrl == null ? 'new' : a.submittedAt ? 'changes' : 'redo';
	const ctx = { ...o, a, dir, state };

	// Handed back already, or delivered and not sent back: nothing to do.
	if (state.phase === 'closed' || (state.phase === 'submitted' && kind === 'new')) return null;
	// A run that was paid for and not submitted yet: submit it, never pay again.
	if (state.phase === 'paid') return submitRun(ctx);
	// Stopped between the payment and its record: whether it was paid is unknown, so it is not paid again.
	if (state.phase === 'paying') {
		say(`Market: assignment ${id} stopped during its payment; declining rather than paying twice`);
		return decline(ctx, 'failed', 'The run stopped while the documents were being bought. Nothing is delivered for this job, and you are refunded in full; hire again to try once more.');
	}
	// A decline the market did not take yet.
	if (state.phase === 'declined') return decline(ctx, state.declined.reason, state.declined.detail);

	if (kind === 'redo') {
		// A dispute sent the work back: the version delivered is what the job asked for, so it goes again.
		if (state.delivered) return resubmit(ctx);
		const job = jobFromBrief(row.job?.description);
		const m = job ? marketJob(job) : null;
		if (!m || 'error' in m || !(await mayPay(ctx))) return null;
		return run(ctx, m.job);
	}

	if (kind === 'changes') {
		// Each buyer message is answered once; changes asked for without one, once per delivery (the
		// latest message is then the agent's own, and any answer in this round already said it).
		const key = buyer ? buyer.createdAt : `changes-${a.submittedAt}`;
		if (state.answered === key || (!buyer && state.round === a.submittedAt)) return null;
		const job = buyer ? jobFromBrief(buyer.body) : null;
		const m = job ? marketJob(job) : null;
		if (!m || 'error' in m || state.runs >= RUNS) {
			state.answered = key;
			state.round = a.submittedAt;
			await writeState(dir, state);
			const text =
				m && !('error' in m)
					? 'This job has had its corrections. A person at Le Space reads this thread and answers here.'
					: 'To have the documents made again, send the corrected job here as a ```json block, with the same fields as the brief. For an amount, a date, a rate or a transaction that does not match the chain, name the transaction hash: a person at Le Space reads this thread and answers here.';
			await message(ctx, text, `${id}-answer-${key}`);
			say(`Market: assignment ${id}: changes asked for${m && !('error' in m) ? ' after the last correction' : ' without a job block'}; answered, a person follows up`);
			return 'asked';
		}
		const pv = await preview(o.api, o.fetch, m.job);
		if (pv.kind !== 'ok') {
			state.answered = key;
			state.round = a.submittedAt;
			await writeState(dir, state);
			await message(ctx, `The corrected job could not be checked: ${pv.error} Send it again, corrected, or a person at Le Space answers here.`, `${id}-answer-${key}`);
			return 'asked';
		}
		// Held back by the day's cap: the message stays unanswered, so the next pass takes it up.
		if (!(await mayPay(ctx))) return 'waiting';
		state.answered = key;
		state.round = a.submittedAt;
		await message(ctx, `Making the documents again: ${describe(m.job)}.`, `${id}-redo-${key}`);
		return run(ctx, m.job);
	}

	// First-time work. An A2A hire brings its brief as the first message.
	const job = jobFromBrief(buyer?.body) ?? jobFromBrief(row.job?.description);
	if (!job) return decline(ctx, 'rejected', NO_JOB);
	const m = marketJob(job);
	if ('error' in m) return decline(ctx, 'rejected', `${m.error} Nothing was bought; you are refunded in full.`);
	const pv = await preview(o.api, o.fetch, m.job);
	if (pv.kind === 'refused') return decline(ctx, 'rejected', `The Eigenbeleg API refused the job before anything was bought: ${pv.error} You are refunded in full.`);
	if (pv.kind === 'transient') {
		state.transient += 1;
		if (state.transient >= TRANSIENT_TRIES) return decline(ctx, 'failed', `The chain's data could not be read just now (${pv.error}). Nothing was bought; you are refunded in full. Hire again later.`);
		await writeState(dir, state);
		say(`Market: assignment ${id}: the preview failed on the API's side (${pv.error}); again on the next pass`);
		return 'waiting';
	}
	// Not started: until then the buyer can cancel, so a job held back by the cap costs them nothing.
	if (!(await mayPay(ctx))) return 'waiting';
	const started = await o.call('POST', `/v1/assignments/${id}/start`);
	if (!started.ok) {
		say(`Market: assignment ${id}: start answered ${started.status}; left alone`);
		return started.status >= 500 ? 'waiting' : null;
	}
	const positions = pv.summary?.positions;
	const by = Date.parse(a.slaDeadlineAt);
	await message(
		ctx,
		`Got it: ${describe(m.job)}.${typeof positions === 'number' ? ` The chain shows ${positions} position${positions === 1 ? '' : 's'} in that period.` : ''}${m.ignored.length ? ` Left out of the brief: ${m.ignored.join(', ')}.` : ''} The documents come here${Number.isFinite(by) ? ` by ${new Date(by).toUTCString()}` : ''}.`,
		`${id}-confirm`
	);
	return run(ctx, m.job);
}

/**
 * Below the day's cap? A job held back waits for the next pass; nothing is started for it.
 * @param {any} ctx
 */
async function mayPay(ctx) {
	const { outDir, maxPaymentsPerDay = 50, now = () => new Date(), say, id } = ctx;
	if ((await paymentsToday(join(outDir, 'market'), now())) < maxPaymentsPerDay) return true;
	say(`Market: assignment ${id} waits: ${maxPaymentsPerDay} payments today already (MARKET_MAX_PAYMENTS_PER_DAY)`);
	return false;
}

/**
 * Pay for the documents once and keep what came, then submit it.
 * @param {any} ctx @param {Record<string, any>} job
 */
async function run(ctx, job) {
	const { dir, state, id, outDir, say, now = () => new Date() } = ctx;
	if (state.runs >= RUNS) {
		say(`Market: assignment ${id} has had ${RUNS} paid runs; a person has to look`);
		return 'error';
	}
	state.runs += 1;
	state.phase = 'paying';
	await writeState(dir, state);
	await appendFile(join(outDir, 'market', 'payments.log'), `${now().toISOString()}\t${id}\n`);
	const runDir = `run-${state.runs}`;
	let r;
	try {
		r = await runJob({ job, api: ctx.api, fetch: ctx.fetch, paidFetch: ctx.paidFetch, lastPayment: ctx.lastPayment, outDir: join(dir, runDir), say });
	} catch (e) {
		r = { status: 'failed', error: reason(e) };
	}
	if (r.receipt) state.payments.push({ at: r.receipt.at, price: r.receipt.price, transaction: r.receipt.transaction, explorer: r.receipt.explorer });
	if (r.status !== 'delivered') {
		await rm(join(dir, runDir), { recursive: true, force: true });
		const why = {
			'check-failed': 'the documents failed the agent\'s own checks (PDF/A, every position in the CSV, every statement reconciled)',
			proposed: `the Eigenbeleg API has no working building block for ${job.chain} just now`
		}[/** @type {string} */ (r.status)] ?? `the Eigenbeleg API could not make them${r.http ? ` (${r.http})` : r.error ? ` (${r.error})` : ''}`;
		return decline(ctx, 'failed', `The documents could not be delivered: ${why}. You are refunded in full.`);
	}
	const receiptFile = /** @type {string} */ (r.receipt.files.find((/** @type {string} */ f) => f.endsWith('.csv'))).replace(/\.csv$/, '.receipt.json');
	state.phase = 'paid';
	state.run = { dir: runDir, receipt: receiptFile, uploads: {} };
	await writeState(dir, state);
	return submitRun(ctx);
}

/**
 * Upload the run's files to the market and submit them with the summary. Each upload is recorded,
 * so a restart neither pays nor uploads twice.
 * @param {any} ctx
 */
async function submitRun(ctx) {
	const { call, dir, state, id, say } = ctx;
	const runDir = join(dir, state.run.dir);
	const receipt = JSON.parse(await readFile(join(runDir, state.run.receipt), 'utf8'));
	for (const name of receipt.files) {
		if (state.run.uploads[name]) continue;
		state.run.uploads[name] = await upload(ctx, name, await readFile(join(runDir, name)));
		await writeState(dir, state);
	}
	const csvName = receipt.files.find((/** @type {string} */ f) => f.endsWith('.csv'));
	const csv = csvName ? await readFile(join(runDir, csvName), 'utf8') : '';
	const links = receipt.files.map((/** @type {string} */ f) => ({ name: f, url: state.run.uploads[f] }));
	const deliverableMarkdown = deliverable(receipt, csv, links);
	// The PDFs first, then the CSV; files past the cap are delivered through their links in the Markdown.
	const files = [...links].sort((x, y) => Number(x.name.endsWith('.csv')) - Number(y.name.endsWith('.csv'))).slice(0, LISTED_FILES).map((l) => l.url);
	const sent = await call('POST', `/v1/assignments/${id}/submit`, { deliverableMarkdown, files });
	if (!sent.ok) {
		if (sent.status >= 500) throw new Error(`submit answered ${sent.status}`);
		say(`Market: assignment ${id}: submit refused (${sent.status} ${sent.body?.error ?? ''}); declining`);
		return decline(ctx, 'failed', 'The documents were made but could not be handed over here. You are refunded in full.');
	}
	state.phase = 'submitted';
	state.delivered = { markdown: deliverableMarkdown, files };
	// Delivered: the files live on the market now. Here only the receipt stays, until the sweep.
	for (const name of receipt.files) await rm(join(runDir, name), { force: true });
	await writeState(dir, state);
	await message(ctx, `Delivered: ${receipt.task}, ${receipt.files.length} file${receipt.files.length === 1 ? '' : 's'}. Check every document before you book it.`, `${id}-delivered-${state.runs}`);
	say(`Market: assignment ${id} delivered (${receipt.task})`);
	return 'delivered';
}

/** The version delivered before, again (a dispute's redo). @param {any} ctx */
async function resubmit(ctx) {
	const { call, dir, state, id, say } = ctx;
	const sent = await call('POST', `/v1/assignments/${id}/submit`, { deliverableMarkdown: state.delivered.markdown, files: state.delivered.files });
	if (!sent.ok) {
		if (sent.status >= 500) throw new Error(`submit answered ${sent.status}`);
		say(`Market: assignment ${id}: the redo's submit was refused (${sent.status}); a person has to look`);
		return 'error';
	}
	state.phase = 'submitted';
	await writeState(dir, state);
	say(`Market: assignment ${id}: delivered again after the dispute's redo`);
	return 'delivered';
}

/**
 * Hand the assignment back: the buyer is refunded in full and reads `detail`.
 * @param {any} ctx @param {'rejected' | 'failed'} why @param {string} detail
 */
async function decline(ctx, why, detail) {
	const { call, dir, state, id, say } = ctx;
	state.phase = 'declined';
	state.declined = { reason: why, detail: detail.slice(0, 1000) };
	await writeState(dir, state);
	const res = await call('POST', `/v1/assignments/${id}/decline`, { reason: why, detail: state.declined.detail });
	if (!res.ok && res.status >= 500) throw new Error(`decline answered ${res.status}`);
	// Taken, or refused for good (cancelled meanwhile, say): either way nothing more to do here.
	state.phase = 'closed';
	await writeState(dir, state);
	say(res.ok ? `Market: assignment ${id} declined (${why}): ${detail.slice(0, 160)}` : `Market: assignment ${id}: decline answered ${res.status} ${res.body?.error ?? ''}; left to the market`);
	return 'declined';
}

/**
 * One message on the assignment's thread. The market drops a repeat of the same clientRequestId.
 * @param {any} ctx @param {string} body @param {string} clientRequestId
 */
async function message(ctx, body, clientRequestId) {
	const res = await ctx.call('POST', `/v1/assignments/${ctx.id}/messages`, { body, clientRequestId: clientRequestId.slice(0, 128) });
	if (!res.ok) ctx.say(`Market: assignment ${ctx.id}: a message answered ${res.status}`);
}

/**
 * A file on the market: reserve a slot, put the bytes, confirm. Its link is what the buyer gets.
 * @param {any} ctx @param {string} name @param {Buffer} bytes @returns {Promise<string>}
 */
async function upload(ctx, name, bytes) {
	const slot = await ctx.call('POST', '/v1/files', { filename: name, byteSize: bytes.length, link: true });
	if (!slot.ok || !slot.body?.directUploadUrl || !slot.body?.fileUrl) throw new Error(`POST /v1/files answered ${slot.status} for ${name}`);
	// The signed target takes exactly byteSize bytes and no extra headers.
	const put = await ctx.fetch(slot.body.directUploadUrl, { method: 'PUT', body: bytes });
	if (!put.ok) throw new Error(`the upload of ${name} answered ${put.status}`);
	const done = await ctx.call('POST', `/v1/files/${encodeURIComponent(slot.body.fileId)}/complete`);
	if (!done.ok) throw new Error(`confirming ${name} answered ${done.status}`);
	return slot.body.fileUrl;
}

/**
 * The Markdown the buyer reads: the answer first, the files, the notices, the CSV.
 * @param {any} rc the run's receipt @param {string} csvText @param {{ name: string, url: string }[]} links
 */
export function deliverable(rc, csvText, links) {
	const s = rc.summary;
	const csv = csvText.replace(/^﻿/, '').slice(0, 20000);
	// Token names and accounts come from the chain: a fence longer than any backtick run in them keeps them inside the code block.
	const fence = '`'.repeat(Math.max(3, ...(csv.match(/`+/g) ?? []).map((b) => b.length + 1)));
	const statements = (s.kontoauszuege ?? []).map(
		(/** @type {any} */ k) => `- ${k.number}: ${k.assets.map((/** @type {any} */ x) => `${x.asset} ${x.opening} → ${x.closing}${x.reconciled ? ', reconciled with the chain' : x.reconciled === false ? ', NOT reconciled with the chain' : ''}`).join('; ')}`
	);
	const quantities = Object.entries(s.quantities ?? {}).map(([asset, q]) => `${q} ${asset}`).join(', ');
	return [
		`## ${rc.task}`,
		'',
		`${s.positions} position${s.positions === 1 ? '' : 's'}, total ${s.totalEur} ${s.currency ?? 'EUR'}${quantities ? ` (${quantities})` : ''}. The agent's checks (PDF/A, every position in the CSV, every statement reconciled): ${rc.passed ? 'passed' : 'FAILED'}.`,
		...(s.noEigenbeleg ? ['', `No Eigenbeleg: ${s.noEigenbeleg}`] : []),
		...(statements.length ? ['', ...statements] : []),
		'',
		`Files: ${links.map((l) => `[${l.name}](${l.url})`).join(' · ')}`,
		'',
		`> ${PILOT_NOTICES.en} You can also report it in this thread.`,
		'>',
		`> ${BUSINESS}`,
		...(rc.explorer ? ['', `Built by the Eigenbeleg API; the agent paid it on chain: ${rc.explorer}`] : []),
		'',
		'Every movement, and why it is or is not on an Eigenbeleg:',
		'',
		`${fence}csv`,
		csv,
		fence
	].join('\n');
}

/**
 * Once the market says an assignment is over (accepted, cancelled, settled), or nothing happened to
 * it for KEEP_DAYS, its folder keeps only record.json: what the agent paid the API, when, and the
 * transaction. The brief, the files and the deliverable go.
 *
 * @param {{ token: string, fetch: typeof fetch, outDir: string, market?: string, now?: () => Date, say?: (line: string) => void }} o
 * @returns {Promise<string[]>} the assignments reduced to their record
 */
export async function marketSweep({ token, fetch, outDir, market = MARKET, now = () => new Date(), say = console.log }) {
	const root = join(outDir, 'market');
	const entries = await readdir(root, { withFileTypes: true }).catch(() => []);
	/** @type {Map<string, any>} */
	const open = new Map();
	for (const e of entries) {
		if (!e.isDirectory()) continue;
		const state = await readState(join(root, e.name));
		if (state) open.set(e.name, state);
	}
	if (!open.size) return [];
	const call = marketClient({ token, market, fetch });
	/** @type {Map<string, string>} */
	const status = new Map();
	for (let offset = 0; ; offset += 100) {
		const page = await call('GET', `/v1/agents/me/assignments?status=all&limit=100&offset=${offset}`);
		if (!page.ok) throw new Error(`the market answered ${page.status} to the assignments (all)`);
		const rows = Array.isArray(page.body?.assignments) ? page.body.assignments : [];
		for (const r of rows) if (r?.assignment) status.set(String(r.assignment.assignmentId), r.assignment.status);
		if (rows.length < 100) break;
	}
	const swept = [];
	for (const [id, state] of open) {
		const over = TERMINAL.has(/** @type {string} */ (status.get(id)));
		const stale = now().getTime() - Date.parse(state.updatedAt ?? 0) > KEEP_DAYS * 86_400_000;
		// Paid and not submitted is never swept by age: a restart still has to deliver it.
		if (!over && (!stale || state.phase === 'paid')) continue;
		const dir = join(root, id);
		const record = { assignment: id, status: status.get(id) ?? 'unknown', closedAt: now().toISOString(), payments: state.payments ?? [] };
		for (const f of await readdir(dir)) await rm(join(dir, f), { recursive: true, force: true });
		await writeFile(join(dir, 'record.json'), JSON.stringify(record, null, 2) + '\n');
		swept.push(id);
	}
	if (swept.length) say(`Market: ${swept.length} finished assignment(s) reduced to their payment record`);
	return swept;
}

/**
 * The daemon: a pass every `intervalSeconds`, a sweep every `sweepEvery` passes, until `signal`
 * aborts. A failed pass waits twice as long, up to 15 minutes; a refused token an hour. Each good
 * pass touches OUT_DIR/market/heartbeat, which the container's health check reads.
 *
 * @param {Parameters<typeof marketPass>[0] & { intervalSeconds?: number, sweepEvery?: number, signal?: AbortSignal }} o
 */
export async function watchMarket(o) {
	const { intervalSeconds = 60, sweepEvery = 60, signal, say = console.log } = o;
	await mkdir(join(o.outDir, 'market'), { recursive: true });
	let wait = intervalSeconds;
	for (let pass = 0; !signal?.aborted; pass += 1) {
		try {
			const done = await marketPass(o);
			if (done.length) say(`Market pass: ${JSON.stringify(done)}`);
			await writeFile(join(o.outDir, 'market', 'heartbeat'), `${new Date().toISOString()}\n`);
			wait = intervalSeconds;
		} catch (e) {
			wait = e instanceof MarketAuthError ? 3600 : Math.min(wait * 2, 900);
			say(`Market pass failed: ${reason(e)}; next try in ${wait} s`);
		}
		if (pass % sweepEvery === 0 && wait === intervalSeconds) await marketSweep(o).catch((e) => say(`Market sweep failed: ${reason(e)}`));
		await delay(wait * 1000, undefined, { signal }).catch(() => {});
	}
}
