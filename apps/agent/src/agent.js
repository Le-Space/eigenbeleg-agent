// SPDX-License-Identifier: AGPL-3.0-or-later
// A minimal agent that delivers Eigenbelege.
//
// It takes a job (chain, own addresses, period, payer), and
//   1. asks the API which building blocks exist (GET /blocks) and checks the
//      one for the job's chain against live data (GET /blocks/<chain>/check);
//   2. if there is none, or it fails its check, it does not buy anything: it
//      drafts the missing block as a pull request with tests (propose.js) and
//      stops – a person reviews and merges it;
//   3. otherwise it pays the API through x402 – never above its budget – and
//      gets the Eigenbeleg as PDF and CSV (in DOI the payment needs a block
//      first: doi-payer.js waits for it);
//   4. checks what it got (a PDF/A, a CSV whose positions match the summary)
//      and writes a receipt: what was bought, from whom, at what price, the
//      payment's transaction, and whether the work passed the check.

import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { DOICHAIN } from '@eigenbeleg/onchain-pay/networks';
import { DOCUMENT_ALIASES } from '@eigenbeleg/pipeline/request';

import { proposeBlock } from './propose.js';

/**
 * @typedef {object} Job
 * @property {string} chain
 * @property {'mainnet' | 'testnet'} network
 * @property {string[]} addresses
 * @property {{ month?: string, from?: string, to?: string }} period
 * @property {{ name: string, address: string }} payer
 * @property {string} [number]
 * @property {string[]} [includeKinds]
 * @property {'eigenbelege' | 'kontoauszug' | 'beide' | keyof typeof DOCUMENT_ALIASES} [document] what to buy; Eigenbelege
 *   when not said. The English names (account-statement, self-issued-receipts, both) are the same documents (#144).
 */

/**
 * The document a job asks for by its German name, as the API takes it: `account-statement` is the Kontoauszug.
 *
 * @param {string | undefined} document
 * @returns {string | undefined}
 */
export const documentOf = (document) =>
	document !== undefined && Object.hasOwn(DOCUMENT_ALIASES, document) ? DOCUMENT_ALIASES[/** @type {keyof typeof DOCUMENT_ALIASES} */ (document)] : document;

/** What the agent says it buys, in its own output. @param {string | undefined} document */
const documentLabel = (document) =>
	({ eigenbelege: 'Eigenbelege', kontoauszug: 'Kontoauszug', beide: 'Kontoauszug and Eigenbelege' })[/** @type {string} */ (documentOf(document) ?? 'eigenbelege')] ?? String(document);

/**
 * GET a JSON endpoint of the API; anything else (a 404 page, a proxy's error) is a plain error
 * that names the URL and the status, not a JSON parse error.
 *
 * @param {typeof fetch} fetch
 * @param {string} url
 */
export async function getJson(fetch, url) {
	const res = await fetch(url);
	const type = res.headers.get('content-type') ?? '';
	if (!res.ok || !type.includes('json')) {
		const hint = res.status === 404 ? ' (is --api the API\'s base URL, and is that route on there?)' : '';
		throw new Error(`the API answered ${res.status}${type ? ` ${type.split(';')[0]}` : ''} at ${url}${hint}`);
	}
	return res.json();
}

/**
 * @param {object} o
 * @param {Job} o.job
 * @param {string} o.api base URL of the Eigenbeleg API
 * @param {typeof fetch} o.fetch plain fetch, for the free endpoints
 * @param {typeof fetch} o.paidFetch fetch that pays x402 challenges within the budget
 * @param {string} o.outDir where the files and the receipt go
 * @param {(line: string) => void} [o.say]
 * @param {() => { payment?: any, settlement?: any }} [o.lastPayment] what the payer saw last
 * @param {{ name: string, network: string, payTo: Record<string, string> } | null} [o.seller] the seller's ENS name, when the
 *   agent started from it (@eigenbeleg/ens): it goes on the receipt
 */
export async function runJob({ job, api, fetch, paidFetch, outDir, say = console.log, lastPayment = () => ({}), seller = null }) {
	await mkdir(outDir, { recursive: true });
	say(`Job: ${documentLabel(job.document)} for ${job.addresses.join(', ')} on ${job.chain} (${job.network}), ${job.period.month ?? `${job.period.from} – ${job.period.to}`}`);

	// 1. the building block
	const { blocks } = await getJson(fetch, `${api}/blocks`);
	const block = blocks.find((/** @type {any} */ b) => b.chain === job.chain);
	if (!block) {
		say(`No building block for "${job.chain}". Nothing is bought; drafting one as a pull request instead.`);
		const proposal = await proposeBlock({ chain: job.chain, outDir, say });
		return { status: 'proposed', proposal };
	}
	say(`Building block: ${block.name} ${block.version} (${block.source}); checking it (GET /blocks/${job.chain}/check) …`);
	const check = await getJson(fetch, `${api}/blocks/${encodeURIComponent(job.chain)}/check`);
	if (!check.ok) {
		say(`The block failed its check (${check.error ?? 'unknown'}). Nothing is bought; drafting a fix.`);
		const proposal = await proposeBlock({ chain: job.chain, outDir, say, reason: check.error });
		return { status: 'proposed', proposal };
	}
	say(`Block is current: read ${check.entries} entries from ${check.sample} at ${check.checkedAt}.`);

	// 2. pay and get it
	say('Asking the API (x402) …');
	const res = await paidFetch(`${api}/eigenbeleg`, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ ...job, format: 'json' })
	});
	if (!res.ok) {
		const text = await res.text();
		say(`The API answered ${res.status}: ${text.slice(0, 300)}`);
		return { status: 'failed', http: res.status };
	}
	const body = await res.json();
	const settlement = decodeHeader(res.headers.get('payment-response')) ?? lastPayment().settlement ?? null;
	const paywall = res.headers.get('x-eigenbeleg-paywall');

	// 3. check the work
	const isPdfA = (/** @type {Buffer} */ b) => b.subarray(0, 8).toString() === '%PDF-1.7' && b.includes('<pdfaid:part>2</pdfaid:part>');
	const safe = (/** @type {string} */ n) => n.replace(/[^A-Za-z0-9._-]/g, '_');
	const pdf = body.pdf ? Buffer.from(body.pdf, 'base64') : null;
	const statements = (body.kontoauszuegePdf ?? []).map((/** @type {any} */ s) => ({ ...s, bytes: Buffer.from(s.pdf, 'base64') }));
	const csvLines = String(body.csv).trim().split('\r\n');
	const positionLines = csvLines.filter((l) => /^[^;]+;\d+;/.test(l)).length;
	const checks = {
		eigenbelegeArePdfA: pdf === null || isPdfA(pdf),
		kontoauszuegeArePdfA: statements.every((/** @type {any} */ s) => isPdfA(s.bytes)),
		csvHasEveryPosition: positionLines === body.positions,
		everyEigenbelegInCsv: (body.eigenbelege ?? []).every((/** @type {string} */ n) => String(body.csv).includes(n)),
		// a balance the chain reports must match opening balance plus bookings
		kontoauszuegeReconciled: (body.kontoauszuege ?? []).every((/** @type {any} */ k) => k.assets.every((/** @type {any} */ a) => a.reconciled !== false))
	};
	const passed = Object.values(checks).every(Boolean);
	// Without Eigenbelege (a Kontoauszug alone) the CSV goes by the statement's number, not by the Eigenbeleg number
	// the API defaults to (EB-…) beside KA-….pdf (#144).
	const base = safe(body.eigenbelege?.[0] ?? (pdf ? body.number : statements[0]?.number ?? body.number));
	const files = [...(pdf ? [`${base}.pdf`] : []), `${base}.csv`, ...statements.map((/** @type {any} */ s) => `${safe(s.number)}.pdf`)];
	if (pdf) await writeFile(join(outDir, `${base}.pdf`), pdf);
	await writeFile(join(outDir, `${base}.csv`), body.csv);
	for (const s of statements) await writeFile(join(outDir, `${safe(s.number)}.pdf`), s.bytes);

	// 4. the receipt
	const payment = lastPayment().payment;
	const receipt = {
		task: [pdf && `Eigenbelege ${body.number}`, statements.length && `Kontoauszug ${statements.map((/** @type {any} */ s) => s.number).join(', ')}`].filter(Boolean).join(' and '),
		boughtFrom: api,
		...(seller ? { seller: { ens: seller.name, resolvedOn: seller.network, paidOnlyTo: seller.payTo } } : {}),
		what: [pdf && 'Eigenbelege (one per transaction, PDF/A-2b)', statements.length && 'Kontoauszug per account (PDF/A-2b)', 'CSV'].filter(Boolean).join(', '),
		price: payment ? { amount: payment.amount, asset: payment.asset, network: payment.network, payTo: payment.payTo } : paywall ? { note: paywall } : null,
		transaction: settlement?.transaction ?? null,
		explorer: settlement?.transaction && settlement.network ? explorerUrl(settlement.network, settlement.transaction) : null,
		checks,
		passed,
		files,
		summary: { eigenbelege: body.eigenbelege, positions: body.positions, notOnIt: body.notOnIt, totalEur: body.totalEur, currency: body.currency ?? 'EUR', quantities: body.quantities, kontoauszuege: body.kontoauszuege, ...(body.noEigenbeleg ? { noEigenbeleg: body.noEigenbeleg } : {}) },
		at: new Date().toISOString()
	};
	await writeFile(join(outDir, `${base}.receipt.json`), JSON.stringify(receipt, null, 2) + '\n');
	const ka = (body.kontoauszuege ?? []).map((/** @type {any} */ k) => `${k.number} (${k.assets.map((/** @type {any} */ a) => `${a.asset} ${a.opening} → ${a.closing}${a.reconciled ? ', reconciled' : a.reconciled === false ? ', NOT reconciled' : ''}`).join('; ')})`);
	if (pdf) say(`Got ${(body.eigenbelege ?? []).length} Eigenbeleg(e) ${body.number}: ${body.positions} payments, ${body.totalEur} ${body.currency ?? 'EUR'}.`);
	if (ka.length) say(`Got Kontoauszug ${ka.join('; ')}.`);
	say(`Check ${passed ? 'passed' : 'FAILED'}.`);
	if (receipt.transaction) say(`Paid: ${receipt.explorer ?? receipt.transaction}`);
	say(`Files: ${files.map((f) => join(outDir, f)).join(', ')} (+ receipt)`);
	return { status: passed ? 'delivered' : 'check-failed', receipt };
}

/**
 * A subscription (#20): one payment, twelve monthly Kontoauszüge by mail. The
 * answer's cancel link is the only way to end it, so it goes into a receipt.
 *
 * @param {object} o
 * @param {any} o.job the body of POST /eigenbeleg with `email`, without `period`
 * @param {string} o.api
 * @param {typeof fetch} o.paidFetch
 * @param {string} o.outDir
 * @param {(line: string) => void} [o.say]
 * @param {() => any} [o.lastPayment]
 * @param {number} [o.months] 1 to 12 months in advance; left out: the instance's year
 */
export async function subscribe({ job, api, paidFetch, outDir, say = console.log, lastPayment = () => ({}), months }) {
	if (months !== undefined && (!Number.isInteger(months) || months < 1 || months > 12)) throw new Error(`--months ${months}: 1 to 12`);
	await mkdir(outDir, { recursive: true });
	say(`Subscribing: ${months ?? 12} months of ${documentLabel(job.document ?? 'kontoauszug')} for ${job.addresses.join(', ')} on ${job.chain} (${job.network}) by mail to ${job.email}`);
	// The plain route sells a year (the instance may price it apart); /subscribe/<months> sells months × the price.
	const res = await paidFetch(`${api}/eigenbeleg/subscribe${months === undefined ? '' : `/${months}`}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(job) });
	if (!res.ok) {
		say(`The API answered ${res.status}: ${(await res.text()).slice(0, 300)}`);
		return { status: 'failed', http: res.status };
	}
	const body = await res.json();
	const settlement = decodeHeader(res.headers.get('payment-response')) ?? lastPayment().settlement ?? null;
	const payment = lastPayment().payment;
	const receipt = {
		subscription: body.subscription,
		months: body.months,
		firstMonth: body.firstMonth,
		firstMailFrom: body.firstMailFrom,
		to: job.email,
		cancel: body.cancel,
		note: body.note,
		boughtFrom: api,
		price: payment ? { amount: payment.amount, asset: payment.asset, network: payment.network, payTo: payment.payTo } : null,
		transaction: settlement?.transaction ?? null,
		explorer: settlement?.transaction && settlement.network ? explorerUrl(settlement.network, settlement.transaction) : null,
		at: new Date().toISOString()
	};
	const file = join(outDir, `subscription-${String(body.subscription).replace(/[^0-9a-f]/g, '')}.json`);
	await writeFile(file, JSON.stringify(receipt, null, 2) + '\n');
	say(`Subscribed: ${body.months} months from ${body.firstMonth}, first mail from ${body.firstMailFrom}. Cancel link kept in ${file}.`);
	if (receipt.transaction) say(`Paid: ${receipt.explorer ?? receipt.transaction}`);
	return { status: 'subscribed', receipt };
}

/** @param {string | null} h */
function decodeHeader(h) {
	if (!h) return null;
	try {
		return JSON.parse(Buffer.from(h, 'base64').toString('utf8'));
	} catch {
		return null;
	}
}

/** @param {string} network @param {string} tx */
export function explorerUrl(network, tx) {
	if (network === 'near:testnet') return `https://testnet.nearblocks.io/txns/${tx}`;
	if (network === 'near:mainnet') return `https://nearblocks.io/txns/${tx}`;
	// Hedera names a transaction by its id, <fee payer>@<seconds>.<nanos>; HashScan takes it as it is.
	if (network === 'hedera:testnet' || network === 'hedera:mainnet') return `https://hashscan.io/${network.split(':')[1]}/transaction/${encodeURIComponent(tx)}`;
	if (network === DOICHAIN.caip2) return DOICHAIN.explorer.tx.replace('{tx}', encodeURIComponent(tx));
	return null;
}
