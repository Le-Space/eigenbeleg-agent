// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createHederaLedger, decimal, hashscanTx, ledgerFrom, ledgerHtml, ledgerMessage, mirrorTxId } from '../src/hedera-ledger.js';

const AGENT = '0.0.1234';
const TOPIC = '0.0.4321';
const PAYER = '0.0.5678';
const FACILITATOR = '0.0.7162784';
const NODE = '0.0.3';
const b64 = (/** @type {string} */ s) => Buffer.from(s).toString('base64');

/** The agent's account as the Mirror Node would list it: made-up numbers, the real shapes. */
const sale = `${FACILITATOR}-1796472000-000000001`;
const usdcSale = `${FACILITATOR}-1796472100-000000001`;
const transactions = [
	// 1: the operator funds the account (a faucet): not revenue.
	{ transaction_id: '0.0.2-1796471000-000000001', name: 'CRYPTOTRANSFER', result: 'SUCCESS', consensus_timestamp: '1796471005.000000001', charged_tx_fee: 100000, transfers: [{ account: '0.0.2', amount: -1000100000 }, { account: AGENT, amount: 1000000000 }, { account: NODE, amount: 100000 }], token_transfers: [] },
	// 2: the agent creates its topic and pays the fee.
	{ transaction_id: `${AGENT}-1796471100-000000001`, name: 'CONSENSUSCREATETOPIC', result: 'SUCCESS', consensus_timestamp: '1796471105.000000001', charged_tx_fee: 2000000, transfers: [{ account: AGENT, amount: -2000000 }, { account: NODE, amount: 2000000 }], token_transfers: [] },
	// 3: a payer buys for 0.05 HBAR; the facilitator pays the fee.
	{ transaction_id: sale, name: 'CRYPTOTRANSFER', result: 'SUCCESS', consensus_timestamp: '1796472003.000000001', charged_tx_fee: 120000, transfers: [{ account: PAYER, amount: -5000000 }, { account: AGENT, amount: 5000000 }, { account: FACILITATOR, amount: -120000 }, { account: NODE, amount: 120000 }], token_transfers: [] },
	// 4: the agent writes the entry for it and pays that message's fee.
	{ transaction_id: `${AGENT}-1796472010-000000001`, name: 'CONSENSUSSUBMITMESSAGE', result: 'SUCCESS', consensus_timestamp: '1796472012.000000001', charged_tx_fee: 556723, transfers: [{ account: AGENT, amount: -556723 }, { account: NODE, amount: 556723 }], token_transfers: [] },
	// 5: a payer buys for 0.10 USDC.
	{ transaction_id: usdcSale, name: 'CRYPTOTRANSFER', result: 'SUCCESS', consensus_timestamp: '1796472103.000000001', charged_tx_fee: 130000, transfers: [{ account: FACILITATOR, amount: -130000 }, { account: NODE, amount: 130000 }], token_transfers: [{ token_id: '0.0.429274', account: PAYER, amount: -100000 }, { token_id: '0.0.429274', account: AGENT, amount: 100000 }] },
	{ transaction_id: `${AGENT}-1796472110-000000001`, name: 'CONSENSUSSUBMITMESSAGE', result: 'SUCCESS', consensus_timestamp: '1796472112.000000001', charged_tx_fee: 556723, transfers: [{ account: AGENT, amount: -556723 }, { account: NODE, amount: 556723 }], token_transfers: [] },
	// 7: a transfer nobody named: money in, but no sale.
	{ transaction_id: '0.0.9999-1796472200-000000001', name: 'CRYPTOTRANSFER', result: 'SUCCESS', consensus_timestamp: '1796472203.000000001', charged_tx_fee: 100000, transfers: [{ account: '0.0.9999', amount: -7100000 }, { account: AGENT, amount: 7000000 }, { account: NODE, amount: 100000 }], token_transfers: [] }
];
const message = (/** @type {number} */ n, /** @type {string} */ payer, /** @type {string} */ text) => ({ sequence_number: n, payer_account_id: payer, consensus_timestamp: `17964720${n}0.000000001`, message: b64(text) });
const messages = [
	message(1, AGENT, ledgerMessage({ kind: 'revenue', tx: `${FACILITATOR}@1796472000.000000001`, asset: '0.0.0', amount: '5000000', counterparty: PAYER, what: 'eigenbelege' })),
	message(2, AGENT, ledgerMessage({ kind: 'revenue', tx: usdcSale, asset: '0.0.429274', amount: '100000', counterparty: PAYER, what: 'kontoauszug' })),
	// Somebody else claims the unnamed transfer as the agent's revenue: says nothing.
	message(3, '0.0.9999', ledgerMessage({ kind: 'revenue', tx: '0.0.9999-1796472200-000000001', asset: '0.0.0', amount: '7000000' })),
	// The agent names a payment that never reached the account, and one with the wrong amount.
	message(4, AGENT, ledgerMessage({ kind: 'revenue', tx: '0.0.7162784-1796479999-000000001', asset: '0.0.0', amount: '5000000' })),
	message(5, AGENT, 'not json'),
	// An entry of the right shape with an amount that is no number: skipped, and the page still reads.
	message(6, AGENT, JSON.stringify({ v: 1, kind: 'revenue', tx: sale, asset: '0.0.0', amount: 'a lot' }))
];

test('ids, amounts and links', () => {
	assert.equal(mirrorTxId('0.0.7162784@1796472000.000000001'), sale);
	assert.equal(mirrorTxId(sale), sale);
	assert.equal(hashscanTx('hedera:testnet', sale), 'https://hashscan.io/testnet/transaction/0.0.7162784%401796472000.000000001');
	assert.equal(decimal(5000000n, 8), '0.05');
	assert.equal(decimal(-556723n, 8), '-0.00556723');
	assert.equal(decimal(100000000n, 8), '1');
	assert.equal(ledgerMessage({ kind: 'revenue', tx: `${FACILITATOR}@1796472000.000000001`, asset: '0.0.0', amount: '5000000', what: 'eigenbelege' }), `{"v":1,"kind":"revenue","tx":"${sale}","asset":"0.0.0","amount":"5000000","what":"eigenbelege"}`);
	assert.throws(() => ledgerMessage({ kind: /** @type {any} */ ('gift'), tx: sale, asset: '0.0.0', amount: '1' }), /revenue or cost/);
});

test('the ledger: revenue is what an entry of the agent names and the account received; fees are costs; the rest is neither', () => {
	const l = ledgerFrom({ account: AGENT, network: 'hedera:testnet', transactions, messages });
	assert.deepEqual(l.entries.map((e) => [e.kind, e.amount, e.asset, e.balance]), [
		['funding', '10', 'HBAR', '10'],
		['cost', '-0.02', 'HBAR', '9.98'],
		['revenue', '0.05', 'HBAR', '10.03'],
		['cost', '-0.00556723', 'HBAR', '10.02443277'],
		['revenue', '0.1', 'USDC', '0.1'],
		['cost', '-0.00556723', 'HBAR', '10.01886554'],
		['funding', '0.07', 'HBAR', '10.08886554']
	]);
	assert.deepEqual(l.summary, {
		HBAR: { assetId: '0.0.0', revenue: '0.05', cost: '0.03113446', profit: '0.01886554', balance: '10.08886554' },
		USDC: { assetId: '0.0.429274', revenue: '0.1', cost: '0', profit: '0.1', balance: '0.1' }
	});
	assert.deepEqual(l.counts, { revenue: 2, cost: 3 });
	assert.deepEqual([l.entries[2].what, l.entries[2].counterparty, l.entries[2].entry], ['sold: eigenbelege', PAYER, 1]);
	assert.equal(l.entries[3].what, 'network fee of a ledger entry (HCS message)');
	assert.match(l.entries[2].hashscan, /^https:\/\/hashscan\.io\/testnet\/transaction\/0\.0\.7162784%401796472000/);
	// The entry without a transaction counts for nothing, and is said to.
	assert.deepEqual(l.unconfirmed.map((u) => [u.kind, u.transaction, u.entry]), [['revenue', '0.0.7162784-1796479999-000000001', 4]]);
});

test('an entry that names another amount than the account received is no revenue', () => {
	const wrong = [message(1, AGENT, ledgerMessage({ kind: 'revenue', tx: sale, asset: '0.0.0', amount: '9000000' }))];
	const l = ledgerFrom({ account: AGENT, network: 'hedera:testnet', transactions: [transactions[2]], messages: wrong });
	assert.deepEqual(l.entries.map((e) => e.kind), ['funding']);
	assert.deepEqual(l.counts, { revenue: 0, cost: 0 });
});

test('written to the topic, read from the Mirror Node; a failed write stops nothing; the page escapes', async () => {
	assert.throws(() => createHederaLedger({ accountId: 'agent', topicId: TOPIC }), /HEDERA_AGENT_ACCOUNT_ID/);
	assert.throws(() => createHederaLedger({ accountId: AGENT, topicId: '' }), /HEDERA_LEDGER_TOPIC_ID/);
	const sent = [];
	const asked = [];
	const mirror = /** @type {typeof fetch} */ (async (url) => {
		asked.push(String(url));
		const u = new URL(String(url));
		if (u.pathname === `/api/v1/accounts/${AGENT}`) return Response.json({ account: AGENT, created_timestamp: '1796470000.000000001' });
		// Two pages of transactions, from the account's creation, to see that the next link is followed.
		if (u.pathname === '/api/v1/transactions' && u.searchParams.get('timestamp') === 'gte:1796470000.000000001') return Response.json({ transactions: transactions.slice(0, 4), links: { next: `/api/v1/transactions?account.id=${AGENT}&order=asc&limit=100&timestamp=gt:1796472012.000000001` } });
		if (u.pathname === '/api/v1/transactions') return Response.json({ transactions: transactions.slice(4), links: { next: null } });
		if (u.pathname === `/api/v1/topics/${TOPIC}/messages`) return Response.json({ messages, links: { next: null } });
		return new Response('no', { status: 404 });
	});
	const ledger = createHederaLedger({ accountId: AGENT, topicId: TOPIC, fetch: mirror, submit: async (m) => void sent.push(m), log: () => {} });
	assert.deepEqual(ledger.info, { network: 'hedera:testnet', account: AGENT, topic: TOPIC, written: true, hashscan: { account: `https://hashscan.io/testnet/account/${AGENT}`, topic: `https://hashscan.io/testnet/topic/${TOPIC}` } });
	await ledger.record({ kind: 'revenue', tx: `${FACILITATOR}@1796472000.000000001`, asset: '0.0.0', amount: '5000000', counterparty: PAYER, what: 'eigenbelege' });
	assert.deepEqual(sent.map((m) => JSON.parse(m).tx), [sale]);
	const l = await ledger.read();
	assert.equal(l.entries.length, 7);
	assert.equal(l.complete, true);
	// A ledger longer than what is read says where it stops.
	const short = await createHederaLedger({ accountId: AGENT, topicId: TOPIC, fetch: mirror, maxPages: 1 }).read();
	assert.deepEqual([short.complete, short.entries.length], [false, 4]);
	assert.match(short.note, /only the first 100 transactions or entries were read/);
	asked.length = 4;
	assert.equal(l.summary.HBAR.profit, '0.01886554');
	assert.equal(asked.length, 4);
	await ledger.read();
	assert.equal(asked.length, 4, 'a read is kept for a moment');

	const lines = [];
	const down = createHederaLedger({ accountId: AGENT, topicId: TOPIC, fetch: mirror, submit: async () => Promise.reject(new Error('BUSY')), log: (x) => lines.push(x) });
	assert.equal(await down.record({ kind: 'revenue', tx: sale, asset: '0.0.0', amount: '5000000' }), null);
	assert.match(lines[0], /the entry for 0\.0\.7162784-1796472000-000000001 was not written \(BUSY\)/);
	// Without a key the ledger is read only.
	assert.equal(createHederaLedger({ accountId: AGENT, topicId: TOPIC, fetch: mirror }).info.written, false);

	// With a name service, a payer is named by its verified ENS name; one that fails names nobody.
	const asks = [];
	const named = createHederaLedger({ accountId: AGENT, topicId: TOPIC, fetch: mirror, nameOf: async (a) => (asks.push(a), 'buyer.example.eth') });
	const sales = (await named.read()).entries.filter((e) => e.kind === 'revenue');
	assert.ok(sales.length > 0 && sales.every((e) => e.counterpartyEns === 'buyer.example.eth'));
	assert.deepEqual(asks, [PAYER]);
	assert.match(ledgerHtml(await named.read()), /\(buyer\.example\.eth, ENS name verified; /);
	const unnamed = await createHederaLedger({ accountId: AGENT, topicId: TOPIC, fetch: mirror, nameOf: async () => Promise.reject(new Error('down')) }).read();
	assert.ok(unnamed.entries.every((e) => e.counterpartyEns === undefined));

	const html = ledgerHtml({ ...l, entries: [{ ...l.entries[2], what: 'sold: <script>alert(1)</script>' }] });
	assert.ok(!html.includes('<script>'));
	assert.match(html, /sold: &lt;script&gt;/);
	assert.match(html, /href="https:\/\/hashscan\.io\/testnet\/topic\/0\.0\.4321"/);
});

test('a Hedera payer\'s ENS name: only for an account with a real EVM address whose name resolves back', async () => {
	const { hederaEnsNames } = await import('../src/ens-card.js');
	const evm = '0x00000000000000000000000000000000000000Aa'.replace(/^0x00/, '0x11');
	const accounts = { '0.0.5678': evm, '0.0.5679': '0x000000000000000000000000000000000000162f' };
	const mirror = /** @type {typeof fetch} */ (async (url) => {
		const id = new URL(String(url)).pathname.split('/').pop() ?? '';
		return id in accounts ? Response.json({ account: id, evm_address: /** @type {any} */ (accounts)[id] }) : new Response('no', { status: 404 });
	});
	const asked = [];
	const nameOf = hederaEnsNames({ mirrorUrl: 'https://mirror.example/', fetch: mirror, verify: async (a) => (asked.push(a), 'buyer.example.eth') });
	assert.equal(await nameOf('0.0.5678'), 'buyer.example.eth');
	assert.equal(await nameOf('0.0.5679'), null, 'a long-zero address is no key\'s address');
	assert.equal(await nameOf('0.0.1'), null);
	assert.equal(await nameOf('buyer.eth'), null);
	assert.deepEqual(asked, [evm]);
});

test('on mainnet a sale\'s entry never names the payer', async () => {
	const sent = [];
	const ledger = createHederaLedger({ network: 'hedera:mainnet', accountId: AGENT, topicId: TOPIC, fetch: async () => new Response('no', { status: 404 }), submit: async (m) => void sent.push(m), log: () => {} });
	assert.equal(ledger.info.hashscan.account, `https://hashscan.io/mainnet/account/${AGENT}`);
	await ledger.record({ kind: 'revenue', tx: '0.0.10571514@1796472000.000000001', asset: '0.0.456858', amount: '100000', counterparty: '0.0.5678', what: 'documents' });
	const entry = JSON.parse(sent[0]);
	assert.equal(entry.counterparty, undefined);
	assert.ok(!sent[0].includes('0.0.5678'));
});
