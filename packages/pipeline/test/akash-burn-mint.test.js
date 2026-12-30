// SPDX-License-Identifier: AGPL-3.0-or-later
// Akash's burn-mint (AKT ↔ ACT) on the Kontoauszug and beside an Eigenbeleg
// (@le-space/chains 0.20.0, Le-Space/belege#1289). A burn-mint has two steps:
// the transaction hands the coins to the BME module, a later block's end mints
// the other coin or cancels the request and pays the coins back. That second
// step is no transaction; the reader takes it from the module's ledger in the
// node's state (`<rest>/akash/bme/v1/ledger`). Without it a cancelled top-up
// read as AKT gone, the AKT paid back and the AKT from ACT swapped back were
// missing, and the derived opening balance was off by their sum.
//
// A fake node on 127.0.0.1 (@le-space/chains/testing/cosmos); the wallet,
// every hash and amount are made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { bmeRecord, cosmosTx, fakeCosmosAddress, startFakeCosmos } from '@le-space/chains/testing/cosmos';
import { moduleAddress } from '@le-space/chains/bech32';

import { BLOCKS, dataSources, generate, parseRequest } from '../src/index.js';

const wallet = fakeCosmosAddress('eigenbeleg burn-mint', 'akash');
const other = fakeCosmosAddress('eigenbeleg someone', 'akash');
const pool = moduleAddress('akash', 'bme');
const payer = { name: 'Wolkenfabrik Hosting GmbH', address: 'Musterstraße 1\n12345 Beispielstadt' };

// 20 AKT come in. A top-up of 3 AKT is cancelled and paid back; one of 5 AKT gives 10 ACT; 4 ACT are
// swapped back for 2 AKT. Three fees of 0.005 AKT. On chain: 20 − 5 + 2 − 0.015 = 16.985 AKT.
const tx = (/** @type {string} */ seed, /** @type {number} */ height, /** @type {string} */ sender, /** @type {string} */ recipient, /** @type {string} */ amount) =>
	cosmosTx({ seed, height, prefix: 'akash', fee: { payer: sender, amount: '5000uakt' }, transfers: [{ sender, recipient, amount }] });
const txs = [
	tx('burn-mint in', 1100, other, wallet, '20000000uakt'),
	tx('burn-mint cancelled', 1200, wallet, pool, '3000000uakt'),
	tx('burn-mint top-up', 1300, wallet, pool, '5000000uakt'),
	tx('burn-mint back', 1400, wallet, pool, '4000000uact')
];
const bmeLedger = [
	bmeRecord({ source: wallet, height: 1200, status: 'canceled', gave: '3000000' }),
	bmeRecord({ source: wallet, height: 1300, gave: '5000000', got: '10000000' }),
	bmeRecord({ source: wallet, height: 1400, from: 'uact', to: 'uakt', gave: '4000000', got: '2000000' })
];
const balances = { [wallet]: [{ denom: 'uakt', amount: '16985000' }, { denom: 'uact', amount: '6000000' }] };
/** Made-up rates: 0.50 EUR per AKT on every day. */
const rates = { rateFor: async (/** @type {string} */ asset, /** @type {string} */ date) => (asset === 'AKT' ? { rate: '0.5', source: `Testkurs ${date}`, date } : null) };

/**
 * @template T
 * @param {any[] | null} ledger null: a node without the BME ledger
 * @param {(endpoints: Record<string, string>) => Promise<T>} run
 */
async function withNode(ledger, run) {
	const node = await startFakeCosmos({ network: 'akashnet-2', txs, balances, bmeLedger: ledger });
	try {
		return await run(node.endpoints);
	} finally {
		await node.close();
	}
}
const period = { from: '2026-09-01', to: '2026-09-30' };
const request = (/** @type {Record<string, unknown>} */ over = {}) => parseRequest({ chain: 'akash', addresses: [wallet], period: { month: '2026-09' }, format: 'json', document: 'beide', payer, ...over }, { today: '2026-10-06' });
const deps = (/** @type {Record<string, string>} */ endpoints) => ({ rates, endpoints: { akash: endpoints }, now: () => new Date('2026-10-06T10:00:00Z') });

test('the statement: a cancelled top-up goes out and comes back, ACT swapped back books its AKT, the balances add up', async () => {
	const st = await withNode(bmeLedger, (endpoints) => BLOCKS.akash.statement({ account: wallet, ...period, endpoints }));
	assert.deepEqual(
		st.entries.map((e) => [e.type, e.kind, e.amount, e.counterpartyLabel]),
		[
			['received', 'transfer', '20', ''],
			['sent', 'transfer', '-3', 'Akash BME (Aufladung storniert)'],
			['received', 'transfer', '3', 'Akash BME (Aufladung storniert)'],
			['fee', 'fee', '-0.005', 'Akash-Netzwerk (Gebühr an Validatoren)'],
			['sent', 'swap', '-5', 'Akash BME (AKT ↔ ACT)'],
			['fee', 'fee', '-0.005', 'Akash-Netzwerk (Gebühr an Validatoren)'],
			['received', 'swap', '2', 'Akash BME (AKT ↔ ACT)'],
			['fee', 'fee', '-0.005', 'Akash-Netzwerk (Gebühr an Validatoren)']
		]
	);
	// What was paid back and what a swap back gave are named by the module's record, not by a transaction.
	assert.deepEqual(
		st.entries.filter((e) => e.id.includes(':bme:')).map((e) => e.id),
		[`akash:${wallet}:bme:1200.1:refund:AKT`, `akash:${wallet}:bme:1400.1:AKT`]
	);
	// The wallet was empty before: the closing balance less the bookings is nought.
	assert.deepEqual([st.opening, st.closing, st.method], [{ AKT: '0' }, { AKT: '16.985' }, 'derived']);
	const sum = st.entries.reduce((n, e) => n + Math.round(Number(e.amount) * 1e6), 0);
	assert.equal(sum, 16_985_000);
});

test('the Kontoauszug reconciles; the swap and what came back are no payment on an Eigenbeleg', async () => {
	const out = await withNode(bmeLedger, (endpoints) => generate(request({ includeKinds: ['fee', 'transfer'] }), deps(endpoints)));
	const [ka] = out.summary.kontoauszuege;
	const [akt] = ka.assets;
	assert.deepEqual([akt.asset, akt.opening, akt.closing, akt.reconciled], ['AKT', '0', '16.985', true]);
	assert.deepEqual([akt.monthly.transfersIn.amount, akt.monthly.transfersOut.amount, akt.monthly.fees.amount], ['25', '8', '0.015']);
	const lines = /** @type {string} */ (out.csv).split('\r\n').map((l) => l.split(';'));
	const of = (/** @type {string} */ label, /** @type {string} */ direction) => lines.filter((c) => String(c[9]).startsWith(label) && c[8] === direction);
	// The executed top-up is a swap now, not a transfer: off the Eigenbeleg even when transfers are asked for.
	for (const [direction, amount] of [['Ausgang', '-5'], ['Eingang', '2']]) {
		const [line] = of('Akash BME (AKT ↔ ACT)', direction);
		assert.deepEqual([line[0], line[7], line[12]], ['', 'Tausch', amount]);
	}
	// What the module paid back is an incoming line, on no Eigenbeleg.
	const [back] = of('Akash BME (Aufladung storniert)', 'Eingang');
	assert.deepEqual([back[0], back[12]], ['', '3']);
	assert.doesNotMatch(JSON.stringify(out.summary), /NaN|undefined/);
});

test('a node without the module’s ledger: the entries as the transactions tell them, the opening balance off by what came back', async () => {
	const st = await withNode(null, (endpoints) => BLOCKS.akash.statement({ account: wallet, ...period, endpoints }));
	assert.equal(st.entries.length, 6);
	assert.deepEqual([st.opening, st.closing], [{ AKT: '5' }, { AKT: '16.985' }]);
});

test('the block and the data sources name the burn-mint requests asked of the REST node; no new host', () => {
	assert.match(BLOCKS.akash.source, /burn-mint requests/);
	const akash = dataSources().filter((s) => s.chain === 'akash');
	assert.deepEqual(akash.map((s) => s.origin), ['https://akash-rpc.publicnode.com', 'https://akash-rest.publicnode.com', 'https://console-api.akash.network']);
	assert.match(String(akash[1].what), /burn-mint requests/);
});
