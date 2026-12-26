// SPDX-License-Identifier: AGPL-3.0-or-later
// The contract heuristic on NEAR through the whole pipeline (#116, step 5;
// heuristic.js and @le-space/classify): a payment to a contract that kept it
// is on an Eigenbeleg; one to a person, to an own account or wholly refunded
// is not; every CSV line says why. Every account, hash and amount is made up.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { fixedRates } from '@le-space/eigenbeleg';

import { NO_CONSUMPTION, generate, parseRequest } from '../src/index.js';
import { recordedNear } from '../../../apps/agent/src/recorded.js';

const OURS = 'wolkenfabrik.near';
const NOW = Date.parse('2026-11-06T12:00:00Z');
const yocto = (/** @type {string} */ near) => (BigInt(Math.round(Number(near) * 1e6)) * 10n ** 18n).toString();
const at = (/** @type {number} */ minute) => String(1793534400000000000n + BigInt(minute) * 60_000_000_000n);
const tx = (/** @type {any} */ over) => ({
	block: { block_height: '300' },
	signer_account_id: OURS,
	outcomes: { status: true },
	outcomes_agg: { transaction_fee: '446365125000000000000' },
	...over
});
const call = (/** @type {string} */ hash, /** @type {number} */ minute, /** @type {string} */ to, /** @type {string} */ method, /** @type {string} */ near) =>
	tx({ transaction_hash: hash.padEnd(43, '1'), block_timestamp: at(minute), receiver_account_id: to, actions: [{ action: 'FUNCTION_CALL', method }], actions_agg: { deposit: yocto(near) } });
const send = (/** @type {string} */ hash, /** @type {number} */ minute, /** @type {string} */ to, /** @type {string} */ near, from = OURS) =>
	tx({ transaction_hash: hash.padEnd(43, '1'), block_timestamp: at(minute), signer_account_id: from, receiver_account_id: to, actions: [{ action: 'TRANSFER', method: null }], actions_agg: { deposit: yocto(near) } });

const raw = {
	account: OURS,
	network: /** @type {'mainnet'} */ ('mainnet'),
	txns: [
		// A name bought from a contract that keeps the NEAR: consumption.
		call('Pay', 1, 'namensdienst.near', 'register', '0.5'),
		// To a person's account: they may invoice.
		send('Per', 2, 'anna.near', '1'),
		// To another own account.
		send('Own', 3, 'kasse.wolkenfabrik.near', '2'),
		// Paid to a shop's contract, and refunded in full a minute later.
		call('Buy', 4, 'laden.near', 'buy', '1'),
		send('Ref', 5, OURS, '1', 'laden.near')
	],
	ftTxns: []
};
const codes = { 'namensdienst.near': true, 'laden.near': true };
const body = {
	chain: 'near',
	network: 'mainnet',
	addresses: [OURS, 'kasse.wolkenfabrik.near'],
	period: { from: '2026-11-01', to: '2026-11-01' },
	format: 'json',
	document: 'beide',
	language: 'de',
	number: 'EB-2026-001',
	payer: { name: 'Wolkenfabrik Hosting GmbH', address: 'Musterstraße 1\n12345 Beispielstadt' }
};
/** @param {Record<string, boolean>} c */
const depsWith = (c) => {
	/** @type {string[]} */
	const asked = [];
	const fetch = recordedNear(raw, { now: NOW, codes: c });
	return {
		asked,
		deps: {
			fetch: /** @type {typeof globalThis.fetch} */ (async (url, init) => {
				const b = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
				if (b?.params?.request_type === 'view_account' && b.params.finality) asked.push(b.params.account_id);
				return fetch(url, init);
			}),
			rates: fixedRates({ NEAR: '2.5' }),
			now: () => new Date(NOW)
		}
	};
};
/** The CSV's lines as cells. @param {string} csv */
const rows = (csv) => csv.replace(/^\uFEFF/, '').trim().split('\r\n').map((l) => l.split(';'));

test('by default only the payment to a contract that kept it is on an Eigenbeleg; every line says why', async () => {
	const { deps, asked } = depsWith(codes);
	const out = await generate(parseRequest(body, { today: '2026-11-06' }), deps);
	// Only the recipients the heuristic could not decide otherwise were asked, each once: not the own account, not the refunded one.
	assert.deepEqual(asked.sort(), ['anna.near', 'namensdienst.near']);
	assert.deepEqual(out.summary.eigenbelege, ['EB-2026-001']);
	assert.equal(out.summary.totalEur, '1.25');
	const [head, ...lines] = rows(/** @type {string} */ (out.csv));
	const col = (/** @type {string} */ name) => head.indexOf(name);
	const of = (/** @type {string} */ direction) =>
		lines.filter((l) => l[col('Richtung')] === direction).map((l) => [l[col('Gegenpartei')], l[col('Auf Eigenbeleg')], l[col('Hinweis')]]);
	assert.deepEqual(of('Ausgang'), [
		['namensdienst.near', 'ja', 'Verbrauch vermutet: Wert ging an einen Vertrag, nichts kam zurück – niemand stellt eine Rechnung'],
		['anna.near', 'nein', 'Zahlung an ein Konto ohne Vertrag (eine Person oder Firma, die Rechnungen stellen kann): Fremdbeleg anfordern – belegt durch den Kontoauszug'],
		['kasse.wolkenfabrik.near', 'nein', 'Umbuchung zwischen eigenen Adressen – belegt durch den Kontoauszug'],
		['laden.near', 'nein', 'später vom selben Empfänger ganz erstattet – belegt durch den Kontoauszug']
	]);
	assert.deepEqual(of('Eingang'), [
		// The own transfer, seen from the other own account.
		[OURS, 'nein', 'Umbuchung zwischen eigenen Adressen – belegt durch den Kontoauszug'],
		['laden.near', 'nein', 'später vom selben Empfänger ganz erstattet – belegt durch den Kontoauszug']
	]);
	for (const [, on, why] of of('Gebühr')) assert.deepEqual([on, why], ['nein', 'Netzwerkgebühr – belegt durch den Kontoauszug']);
	// Its Eigenbeleg is drawn (what it says: @le-space/eigenbeleg's own tests, belege#1186).
	assert.ok(out.pdf);
});

test('includeKinds still puts all of a kind on an Eigenbeleg; nothing found gives the statement alone, and why', async () => {
	const { deps } = depsWith(codes);
	const all = await generate(parseRequest({ ...body, includeKinds: ['transfer'] }, { today: '2026-11-06' }), deps);
	// The call to the contract (kind call) by the heuristic, the transfers to the person by the kind: an own one never.
	assert.deepEqual(all.summary.eigenbelege, ['EB-2026-001', 'EB-2026-002']);
	const none = await generate(parseRequest(body, { today: '2026-11-06' }), depsWith({}).deps);
	assert.deepEqual(none.summary.eigenbelege, []);
	assert.equal(none.summary.noEigenbeleg, NO_CONSUMPTION.de);
	assert.equal(none.pdf, null);
	assert.equal(none.summary.kontoauszuege.length, 2);
});

test('a recipient that cannot be checked is on no Eigenbeleg, and the line says so', async () => {
	const { deps } = depsWith(codes);
	const fetch = /** @type {typeof globalThis.fetch} */ (async (url, init) => {
		const b = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
		if (b?.params?.finality) return new Response('down', { status: 503 });
		return deps.fetch(url, init);
	});
	const out = await generate(parseRequest({ ...body, document: 'eigenbelege' }, { today: '2026-11-06' }), { ...deps, fetch });
	assert.deepEqual(out.summary.eigenbelege, []);
	assert.match(/** @type {string} */ (out.csv), /namensdienst\.near;NEAR;native;-0,5;.*;nein;nicht geprüft, ob der Empfänger ein Vertrag ist/);
});
