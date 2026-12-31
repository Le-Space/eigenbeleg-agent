// SPDX-License-Identifier: AGPL-3.0-or-later
// The agent's books on Hedera: a revenue and cost ledger anybody can check.
//
// The agent is the Hedera account that is paid: on testnet the test route's (TESTNET_HEDERA_PAY_TO),
// on mainnet the main route's (HEDERA_PAY_TO), whose entries never name the payer. It earns
// what x402 payers send it, and it spends: every entry it writes is a message on a Hedera
// Consensus Service topic of its own, and the network fee of each message is paid from its
// account. Those fees are the agent's own input costs.
//
//   written   after each settled payment, one HCS message (JSON, below) that names the
//             payment's transaction and what was sold. No names, no addresses of a customer's
//             documents: the paying account is public on Hedera anyway.
//   read      GET /ledger(.json) reads the account's transactions and the topic's messages
//             from the public Mirror Node and puts them together:
//               revenue   a credit that a message of the agent names
//               cost      a network fee the account paid (an HCS message, mostly), or a debit
//                         that a message names as a purchase
//               funding   any other credit: what the operator put in. Never counted as revenue.
//               transfer  any other debit: what was taken out. Never counted as a cost.
//             So the page is the account's statement, the messages say what each movement
//             was for, and the running balance is the account's balance since its first entry.
//
// A message says what happened; the Mirror Node says whether it did. A message whose
// transaction is not among the account's is listed as unconfirmed and counts for nothing.
//
// Inputs bought on another chain (rate-input.js: the ECB rate, paid in test USDC on Base Sepolia)
// are entries too, with that chain's `network`: they are not on this account, so they are listed
// apart, with their explorer link, checked against that chain where the server can read it, and
// summed apart from the account's assets. A sale's entry can carry its value in USD and in euros
// at the rate bought for it (`usd`, `eur`, `fx`); with a rate bought once per fixing, several sales
// name the same purchase, and each input says how many (`usedBy`).
import { redact } from '@le-space/pay/redact';

/** The message format's version. */
export const LEDGER_VERSION = 1;
export const HBAR = '0.0.0';
const TESTNET_USDC = '0.0.429274';
const MAINNET_USDC = '0.0.456858';
/** What the page calls an asset, and its decimals; any other token is shown by its id, in base units. */
const ASSETS = /** @type {Record<string, { symbol: string, decimals: number }>} */ ({
	[HBAR]: { symbol: 'HBAR', decimals: 8 },
	[TESTNET_USDC]: { symbol: 'USDC', decimals: 6 },
	[MAINNET_USDC]: { symbol: 'USDC', decimals: 6 }
});
const MIRROR = { 'hedera:testnet': 'https://testnet.mirrornode.hedera.com', 'hedera:mainnet': 'https://mainnet.mirrornode.hedera.com' };
const ACCOUNT = /^0\.0\.[1-9]\d{0,17}$/;
/** Inputs bought elsewhere: what the page calls the network and the asset, and where a transaction is shown. */
const ELSEWHERE = /** @type {Record<string, { name: string, explorer: string, assets: Record<string, { symbol: string, decimals: number }> }>} */ ({
	'eip155:84532': { name: 'Base Sepolia', explorer: 'https://sepolia.basescan.org/tx/', assets: { '0x036cbd53842c5426634e7929541ec2318f3dcf7e': { symbol: 'USDC', decimals: 6 } } }
});
const EVM_TX = /^0x[0-9a-fA-F]{64}$/;
/** What a fee was paid for, by the transaction's type. */
const FEE_FOR = /** @type {Record<string, string>} */ ({
	CONSENSUSSUBMITMESSAGE: 'network fee of a ledger entry (HCS message)',
	CONSENSUSCREATETOPIC: 'network fee: the ledger topic was created',
	TOKENASSOCIATE: 'network fee: token association',
	CRYPTOTRANSFER: 'network fee of a transfer'
});

/**
 * A transaction id as the Mirror Node writes it: "0.0.7@1796472000.000000001" → "0.0.7-1796472000-000000001".
 * @param {string} id either form
 */
export function mirrorTxId(id) {
	const m = /^(\d+\.\d+\.\d+)[@-](\d+)[.-](\d+)$/.exec(String(id));
	return m ? `${m[1]}-${m[2]}-${m[3]}` : String(id);
}

/** @param {'hedera:testnet' | 'hedera:mainnet'} network @param {string} id a transaction id in either form */
export const hashscanTx = (network, id) => `https://hashscan.io/${network.split(':')[1]}/transaction/${encodeURIComponent(mirrorTxId(id).replace(/^(\d+\.\d+\.\d+)-(\d+)-(\d+)$/, '$1@$2.$3'))}`;

/**
 * Base units as a decimal: ("5000000", 8) → "0.05"; negative amounts keep their sign.
 * @param {bigint} units @param {number} decimals
 */
export function decimal(units, decimals) {
	const neg = units < 0n;
	const s = (neg ? -units : units).toString().padStart(decimals + 1, '0');
	const text = decimals ? `${s.slice(0, -decimals)}.${s.slice(-decimals)}`.replace(/\.?0+$/, '') : s;
	return (neg ? '-' : '') + text;
}

/**
 * The message of one entry, as it goes on the topic.
 *
 * @param {object} e
 * @param {'revenue' | 'cost'} e.kind
 * @param {string} e.tx the payment's transaction id
 * @param {string} e.asset "0.0.0" (HBAR) or an HTS token id
 * @param {string} e.amount base units, positive
 * @param {string} [e.counterparty] the account that paid, or was paid
 * @param {string} [e.what] what was sold or bought, e.g. "eigenbelege"
 * @param {string} [e.network] the chain of an input bought elsewhere (CAIP-2, e.g. eip155:84532); then
 *   tx is that chain's transaction hash and asset its token address
 * @param {string} [e.usd] a sale's price in USD
 * @param {string} [e.eur] a sale's value in euros at fx
 * @param {{ usdPerEur: string, date: string, source: string, tx: string }} [e.fx] the rate bought for it
 */
export function ledgerMessage({ kind, tx, asset, amount, counterparty, what, network, usd, eur, fx }) {
	if (kind !== 'revenue' && kind !== 'cost') throw new Error('kind: revenue or cost');
	if (!/^\d+$/.test(amount)) throw new Error('amount: base units');
	if (network && !(kind === 'cost' && Object.hasOwn(ELSEWHERE, network) && EVM_TX.test(tx))) throw new Error(`an input bought elsewhere: a cost on ${Object.keys(ELSEWHERE).join(', ')} with its 0x transaction hash`);
	const dec = (/** @type {unknown} */ v) => typeof v === 'string' && /^\d+(\.\d+)?$/.test(v);
	return JSON.stringify({
		v: LEDGER_VERSION,
		kind,
		...(network ? { network } : {}),
		tx: network ? tx : mirrorTxId(tx),
		asset,
		amount,
		...(counterparty ? { counterparty } : {}),
		...(what ? { what: String(what).slice(0, 80) } : {}),
		...(dec(usd) ? { usd } : {}),
		...(dec(eur) ? { eur } : {}),
		...(fx && dec(fx.usdPerEur) && /^\d{4}-\d{2}-\d{2}$/.test(fx.date) && EVM_TX.test(fx.tx) ? { fx: { usdPerEur: fx.usdPerEur, date: fx.date, source: String(fx.source).slice(0, 40), tx: fx.tx } } : {})
	});
}

/**
 * The ledger: the account's transactions, each said to be what the agent's messages name it.
 *
 * @param {object} o
 * @param {string} o.account the agent's account
 * @param {'hedera:testnet' | 'hedera:mainnet'} o.network
 * @param {any[]} o.transactions the account's transactions from the Mirror Node, oldest first
 * @param {any[]} o.messages the topic's messages from the Mirror Node, oldest first
 */
export function ledgerFrom({ account, network, transactions, messages }) {
	/** What the agent's messages say, by transaction; a message from anybody else says nothing. */
	const said = new Map();
	/** Inputs bought on another chain, as the agent's messages name them. @type {any[]} */
	const inputs = [];
	for (const m of messages) {
		if (m.payer_account_id !== account) continue;
		let body;
		try {
			body = JSON.parse(Buffer.from(m.message, 'base64').toString('utf8'));
		} catch {
			continue;
		}
		if (body?.v !== LEDGER_VERSION || (body.kind !== 'revenue' && body.kind !== 'cost') || typeof body.tx !== 'string' || typeof body.asset !== 'string' || !/^\d{1,30}$/.test(String(body.amount))) continue;
		if (body.network !== undefined) {
			const where = ELSEWHERE[body.network];
			if (!where || body.kind !== 'cost' || !EVM_TX.test(body.tx)) continue;
			const a = where.assets[body.asset.toLowerCase()] ?? { symbol: body.asset, decimals: 0 };
			inputs.push({ at: new Date(Number(String(m.consensus_timestamp).split('.')[0]) * 1000).toISOString(), kind: 'cost', network: body.network, networkName: where.name, what: `bought: ${body.what ?? 'an input'}`, asset: `${a.symbol} (${where.name})`, assetId: body.asset, units: String(body.amount), amount: decimal(BigInt(body.amount), a.decimals), counterparty: body.counterparty, transaction: body.tx, explorer: where.explorer + body.tx, entry: m.sequence_number });
			continue;
		}
		if (!said.has(body.tx)) said.set(body.tx, { ...body, sequence: m.sequence_number, at: m.consensus_timestamp });
	}
	/** @type {any[]} */
	const entries = [];
	/** @type {Record<string, bigint>} */
	const balance = {};
	/** @type {Record<string, { revenue: bigint, cost: bigint }>} */
	const totals = {};
	const seen = new Set();
	const add = (/** @type {string} */ kind, /** @type {string} */ asset, /** @type {bigint} */ amount, /** @type {any} */ t, /** @type {string} */ what, /** @type {any} */ extra = {}) => {
		const a = ASSETS[asset] ?? { symbol: asset, decimals: 0 };
		balance[asset] = (balance[asset] ?? 0n) + amount;
		totals[asset] ??= { revenue: 0n, cost: 0n };
		if (kind === 'revenue') totals[asset].revenue += amount;
		if (kind === 'cost') totals[asset].cost += -amount;
		entries.push({ at: new Date(Number(t.consensus_timestamp.split('.')[0]) * 1000).toISOString(), kind, what, asset: a.symbol, assetId: asset, amount: decimal(amount, a.decimals), balance: decimal(balance[asset], a.decimals), transaction: t.transaction_id, hashscan: hashscanTx(network, t.transaction_id), ...extra });
	};
	for (const t of transactions) {
		const paidFee = t.transaction_id.startsWith(`${account}-`);
		const fee = paidFee ? BigInt(t.charged_tx_fee ?? 0) : 0n;
		const note = said.get(t.transaction_id);
		if (note) seen.add(t.transaction_id);
		const of = (/** @type {any[]} */ list) => (list ?? []).filter((x) => x.account === account).reduce((s, x) => s + BigInt(x.amount), 0n);
		/** The account's movements in this transaction, the fee apart. @type {[string, bigint][]} */
		const moves = [[HBAR, of(t.transfers) + fee]];
		for (const token of new Set((t.token_transfers ?? []).map((/** @type {any} */ x) => x.token_id))) moves.push([token, of(t.token_transfers.filter((/** @type {any} */ x) => x.token_id === token))]);
		for (const [asset, amount] of moves) {
			if (amount === 0n) continue;
			// A message names one asset and amount; only that movement is what it says.
			const named = note && note.asset === asset && BigInt(note.amount) === (amount < 0n ? -amount : amount) && (note.kind === 'revenue') === amount > 0n;
			const about = named ? { counterparty: note.counterparty, entry: note.sequence, ...(note.usd ? { usd: note.usd } : {}), ...(note.eur ? { eur: note.eur } : {}), ...(note.fx ? { fx: note.fx } : {}) } : {};
			if (amount > 0n) add(named ? 'revenue' : 'funding', asset, amount, t, named ? `sold: ${note.what ?? 'work'}` : 'put in by the operator or a faucet; not revenue', about);
			else add(named ? 'cost' : 'transfer', asset, amount, t, named ? `bought: ${note.what ?? 'an input'}` : 'taken out; not a cost', about);
		}
		if (fee > 0n) add('cost', HBAR, -fee, t, FEE_FOR[t.name] ?? `network fee (${String(t.name).toLowerCase()})`, t.result === 'SUCCESS' ? {} : { result: t.result });
	}
	/** Messages whose transaction the account does not have (yet): listed, counted for nothing. */
	const unconfirmed = [...said.values()].filter((n) => !seen.has(n.tx)).map((n) => ({ kind: n.kind, transaction: n.tx, hashscan: hashscanTx(network, n.tx), entry: n.sequence, note: 'named by a ledger entry, not (yet) among the account\'s transactions; counts for nothing' }));
	const summary = Object.fromEntries(
		Object.entries(totals).map(([asset, t]) => {
			const a = ASSETS[asset] ?? { symbol: asset, decimals: 0 };
			return [a.symbol, { assetId: asset, revenue: decimal(t.revenue, a.decimals), cost: decimal(t.cost, a.decimals), profit: decimal(t.revenue - t.cost, a.decimals), balance: decimal(balance[asset] ?? 0n, a.decimals) }];
		})
	);
	/** Inputs bought elsewhere, summed by asset and network: never mixed with this account's assets. */
	/** @type {Record<string, { assetId: string, network: string, cost: bigint, decimals: number, count: number }>} */
	const elsewhere = {};
	for (const i of inputs) {
		const d = ELSEWHERE[i.network].assets[i.assetId.toLowerCase()]?.decimals ?? 0;
		elsewhere[i.asset] ??= { assetId: i.assetId, network: i.network, cost: 0n, decimals: d, count: 0 };
		elsewhere[i.asset].cost += BigInt(i.units);
		elsewhere[i.asset].count++;
	}
	// A rate bought once per fixing (rate-input.js, dayCache) serves several sales: each input says how many name it.
	for (const i of inputs) i.usedBy = entries.filter((e) => e.kind === 'revenue' && e.fx && String(e.fx.tx).toLowerCase() === i.transaction.toLowerCase()).length;
	const inputsSummary = Object.fromEntries(Object.entries(elsewhere).map(([k, v]) => [k, { assetId: v.assetId, network: v.network, cost: decimal(v.cost, v.decimals), purchases: v.count }]));
	const eur = entries.filter((e) => e.kind === 'revenue' && e.eur).reduce((s, e) => s + Number(e.eur), 0);
	return { entries, unconfirmed, summary, inputs, inputsSummary, ...(eur ? { revenueEur: eur.toFixed(6).replace(/\.?0+$/, '') } : {}), counts: { revenue: entries.filter((e) => e.kind === 'revenue').length, cost: entries.filter((e) => e.kind === 'cost').length + inputs.length } };
}

/**
 * @param {object} c
 * @param {string} c.accountId HEDERA_AGENT_ACCOUNT_ID: the agent's account; the test route's recipient
 * @param {string} c.topicId HEDERA_LEDGER_TOPIC_ID: its topic (scripts/hedera-setup.js makes one)
 * @param {string} [c.key] HEDERA_AGENT_KEY: the account's private key; without it the ledger is read, not written
 * @param {string} [c.keyType] 'ecdsa' (default) or 'ed25519', for a raw hex key
 * @param {'hedera:testnet' | 'hedera:mainnet'} [c.network]
 * @param {string} [c.mirrorUrl]
 * @param {typeof fetch} [c.fetch]
 * @param {(message: string) => Promise<unknown>} [c.submit] a test's topic instead of Hedera
 * @param {(line: string) => void} [c.log]
 * @param {number} [c.cacheMs] how long a read is kept; default 10 s
 * @param {number} [c.maxPages] of 100 transactions or messages each; default 20
 * @param {(account: string) => Promise<string | null>} [c.nameOf] a payer's verified ENS name, or null (ens-card.js,
 *   hederaEnsNames); none: counterparties are named by their account only
 * @param {(input: { network: string, tx: string, asset: string, amount: string, to: string }) => Promise<boolean>} [c.checkInput]
 *   whether an input bought elsewhere is on its chain as said (rate-input.js, onChain); none: such inputs are listed unchecked
 */
export function createHederaLedger({ accountId, topicId, key, keyType, network = 'hedera:testnet', mirrorUrl, fetch: f = fetch, submit, log = console.log, cacheMs = 10_000, maxPages = 20, nameOf, checkInput }) {
	if (!ACCOUNT.test(accountId)) throw new Error('HEDERA_AGENT_ACCOUNT_ID must be a Hedera account id (0.0.x)');
	if (!ACCOUNT.test(topicId)) throw new Error('HEDERA_LEDGER_TOPIC_ID must be a Hedera topic id (0.0.x); scripts/hedera-setup.js creates the topic');
	if (!Object.hasOwn(MIRROR, network)) throw new Error(`the ledger's network: hedera:testnet or hedera:mainnet, not ${network}`);
	const mirror = (mirrorUrl ?? MIRROR[network]).replace(/\/$/, '');
	const net = network.split(':')[1];

	/** The topic on Hedera, opened at the first entry; the key goes to the SDK's client and nowhere else. */
	let hedera;
	const onHedera = async (/** @type {string} */ message) => {
		// The SDK's classes: Client and PrivateKey from @x402/hedera, the topic transaction from the
		// same pinned @hiero-ledger/sdk, so there is one SDK instance (package.json pins its version).
		hedera ??= (async () => {
			const [{ Client, PrivateKey, AccountId }, { TopicMessageSubmitTransaction }] = await Promise.all([import('@x402/hedera'), import('@hiero-ledger/sdk')]);
			const t = /** @type {string} */ (key).trim();
			let k;
			try {
				k = /^(0x)?[0-9a-fA-F]{64}$/.test(t) ? (keyType === 'ed25519' ? PrivateKey.fromStringED25519(t.replace(/^0x/, '')) : PrivateKey.fromStringECDSA(t)) : PrivateKey.fromStringDer(t.replace(/^0x/, ''));
			} catch {
				throw new Error('HEDERA_AGENT_KEY: not a Hedera private key (DER, or 64 hex digits)');
			}
			const client = (network === 'hedera:mainnet' ? Client.forMainnet() : Client.forTestnet()).setOperator(AccountId.fromString(accountId), k);
			return { client, TopicMessageSubmitTransaction };
		})();
		const { client, TopicMessageSubmitTransaction } = await hedera;
		const response = await new TopicMessageSubmitTransaction().setTopicId(topicId).setMessage(message).execute(client);
		await response.getReceipt(client);
		return response.transactionId.toString();
	};
	const send = submit ?? (key ? onHedera : null);

	/** Every page of a Mirror Node list. @param {string} path @param {string} field */
	const all = async (path, field) => {
		const rows = [];
		/** @type {string | null} */
		let next = path;
		for (let page = 0; next && page < maxPages; page++) {
			const res = await f(mirror + next);
			if (!res.ok) throw new Error(`the Mirror Node answered ${res.status} at ${next.split('?')[0]}`);
			const body = await res.json();
			rows.push(...(body[field] ?? []));
			next = body.links?.next ?? null;
		}
		// More than this reads: say so, rather than show books that stop early as if they were whole.
		return { rows, complete: !next };
	};
	/** @type {{ at: number, value: any } | null} */
	let cache = null;
	/** Payers' names: one that was found is kept while the process runs. @type {Map<string, string>} */
	const names = new Map();
	/** Inputs found on their chain: a confirmed one stays confirmed. @type {Set<string>} */
	const confirmedInputs = new Set();

	return {
		info: { network, account: accountId, topic: topicId, written: Boolean(send), hashscan: { account: `https://hashscan.io/${net}/account/${accountId}`, topic: `https://hashscan.io/${net}/topic/${topicId}` } },
		/**
		 * Writes one entry. Never throws: a payment that is settled is delivered, whether or not
		 * its entry could be written; the line in the log says which was not.
		 * @param {Parameters<typeof ledgerMessage>[0]} entry
		 */
		async record(entry) {
			if (!send) return null;
			try {
				// On mainnet the payers are customers: a sale's entry never names who paid.
				const said = network === 'hedera:mainnet' && entry.kind === 'revenue' ? { ...entry, counterparty: undefined } : entry;
				const id = await send(ledgerMessage(said));
				cache = null;
				return id ?? null;
			} catch (e) {
				log(`hedera ledger: the entry for ${mirrorTxId(entry.tx)} was not written (${redact(e)})`);
				return null;
			}
		},
		async read() {
			if (cache && Date.now() - cache.at < cacheMs) return cache.value;
			// Oldest first, from the account's creation: without a lower bound the Mirror Node walks its
			// whole history in windows of time and answers empty pages for a young account.
			const about = await f(`${mirror}/api/v1/accounts/${accountId}?transactions=false`);
			if (!about.ok) throw new Error(`the Mirror Node answered ${about.status} at /api/v1/accounts/${accountId}`);
			const created = (await about.json()).created_timestamp;
			if (!/^\d+\.\d+$/.test(String(created))) throw new Error('the Mirror Node names no creation time for the account');
			const [t, m] = await Promise.all([all(`/api/v1/transactions?account.id=${accountId}&order=asc&limit=100&timestamp=gte:${created}`, 'transactions'), all(`/api/v1/topics/${topicId}/messages?order=asc&limit=100`, 'messages')]);
			const complete = t.complete && m.complete;
			const value = { agent: accountId, network, topic: topicId, hashscan: this.info.hashscan, source: `${mirror} (the public Mirror Node), read ${new Date().toISOString()}`, complete, ...(complete ? {} : { note: `only the first ${maxPages * 100} transactions or entries were read; the figures stop there` }), ...ledgerFrom({ account: accountId, network, transactions: t.rows, messages: m.rows }) };
			// Who paid, by name: where a payer's account has a verified ENS name, the sale carries it.
			if (nameOf) {
				const payers = [...new Set(value.entries.filter((/** @type {any} */ e) => e.kind === 'revenue' && e.counterparty).map((/** @type {any} */ e) => e.counterparty))].slice(-25);
				const found = await Promise.all(payers.map((p) => (names.has(p) ? names.get(p) : nameOf(p).then((n) => (n && names.set(p, n), n), () => null))));
				const byAccount = new Map(payers.map((p, i) => [p, found[i]]));
				for (const e of value.entries) if (e.kind === 'revenue' && byAccount.get(e.counterparty)) e.counterpartyEns = byAccount.get(e.counterparty);
			}
			// Inputs bought elsewhere: checked on their own chain, the latest 25; one that could not be read is unchecked.
			if (checkInput) {
				await Promise.all(
					value.inputs.slice(-25).map(async (/** @type {any} */ i) => {
						if (confirmedInputs.has(i.transaction)) return void (i.onChain = true);
						const ok = await checkInput({ network: i.network, tx: i.transaction, asset: i.assetId, amount: i.units, to: i.counterparty ?? '' }).catch(() => null);
						if (ok) confirmedInputs.add(i.transaction);
						i.onChain = ok;
					})
				);
			}
			cache = { at: Date.now(), value };
			return value;
		}
	};
}

const esc = (/** @type {unknown} */ s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);

/** What a set of books is, by its network: the heading of its part of the page. */
const BOOKS_OF = /** @type {Record<string, string>} */ ({
	'hedera:mainnet': 'Hedera mainnet: the main route\'s books',
	'hedera:testnet': 'Hedera testnet: the test route\'s books (testnet money, no value)'
});

/**
 * One set of books: the summary, then every entry with its HashScan link, newest first.
 * @param {any} l what read() gives
 * @param {string} json where the same is as JSON
 * @param {string} h the tag of its headings (h2 alone, h3 beside other books)
 */
function booksHtml(l, json, h) {
	const rows = [...l.entries].reverse().map((/** @type {any} */ e) => `<tr class="${esc(e.kind)}"><td>${esc(e.at.replace('T', ' ').slice(0, 19))}</td><td>${esc(e.kind)}</td><td>${esc(e.what)}${e.counterparty ? ` <span class="muted">(${e.counterpartyEns ? `${esc(e.counterpartyEns)}, ENS name verified; ` : ''}${esc(e.counterparty)})</span>` : ''}</td><td class="n">${esc(e.amount)} ${esc(e.asset)}${e.eur && e.fx ? `<br><span class="muted">${esc(e.usd ?? '')} USD = ${esc(e.eur)} EUR at ${esc(e.fx.usdPerEur)} USD/EUR (ECB, ${esc(e.fx.date)})</span>` : ''}</td><td class="n">${esc(e.balance)} ${esc(e.asset)}</td><td><a href="${esc(e.hashscan)}" rel="noopener">HashScan</a></td></tr>`);
	const inputs = [...(l.inputs ?? [])].reverse().map((/** @type {any} */ i) => `<tr class="cost"><td>${esc(i.at.replace('T', ' ').slice(0, 19))}</td><td>${esc(i.what)}${i.counterparty ? ` <span class="muted">(paid to ${esc(i.counterparty)})</span>` : ''}${i.usedBy ? `<br><span class="muted">rate bought on ${esc(i.at.slice(0, 10))}, used by ${esc(i.usedBy)} sale${i.usedBy === 1 ? '' : 's'}</span>` : ''}</td><td class="n">−${esc(i.amount)} ${esc(i.asset)}</td><td><a href="${esc(i.explorer)}" rel="noopener">${esc(i.transaction.slice(0, 10))}…</a></td><td>${i.onChain === true ? 'on the chain, as said' : i.onChain === false ? '<strong>not found as said</strong>' : 'not checked'}</td></tr>`);
	const inputsSummary = Object.entries(l.inputsSummary ?? {}).map(([asset, s]) => `${esc(/** @type {any} */ (s).cost)} ${esc(asset)} for ${esc(/** @type {any} */ (s).purchases)} purchase(s)`);
	const summary = Object.entries(l.summary).map(([asset, s]) => `<tr><td>${esc(asset)}</td><td class="n">${esc(/** @type {any} */ (s).revenue)}</td><td class="n">${esc(/** @type {any} */ (s).cost)}</td><td class="n"><strong>${esc(/** @type {any} */ (s).profit)}</strong></td><td class="n">${esc(/** @type {any} */ (s).balance)}</td></tr>`);
	return `<p>Account <a href="${esc(l.hashscan.account)}" rel="noopener">${esc(l.agent)}</a> on ${esc(l.network)}. Every sale is an entry on the Hedera Consensus Service topic <a href="${esc(l.hashscan.topic)}" rel="noopener">${esc(l.topic)}</a>; the fee of each entry is paid from this account and is a cost. This page reads the account's transactions and the topic from the public Mirror Node and puts them together.${l.network === 'hedera:mainnet' ? ' Its entries name the transaction, asset and amount of a sale, never who paid: the customers are businesses.' : ''} <a href="${esc(json)}">The same as JSON</a>.</p>
<${h}>Revenue, cost, profit</${h}>
<div class="wrap"><table><thead><tr><th>Asset</th><th class="n">Revenue</th><th class="n">Cost</th><th class="n">Profit</th><th class="n">Account balance since the first entry</th></tr></thead><tbody>${summary.join('') || '<tr><td colspan="5" class="muted">Nothing yet.</td></tr>'}</tbody></table></div>
${l.revenueEur ? `<p>Revenue in euros, each sale at the ECB rate bought for it: <strong>${esc(l.revenueEur)} EUR</strong>.</p>` : ''}
<p class="muted">${esc(l.counts.revenue)} sale(s), ${esc(l.counts.cost)} cost(s). Revenue is only a payment that a ledger entry names and the account received. What the operator or a faucet put in is listed as funding and is no revenue; what was taken out is no cost.</p>
<${h}>Entries, newest first</${h}>
<div class="wrap"><table><thead><tr><th>Time (UTC)</th><th>Kind</th><th>What</th><th class="n">Amount</th><th class="n">Balance</th><th>Transaction</th></tr></thead><tbody>${rows.join('') || '<tr><td colspan="6" class="muted">Nothing yet.</td></tr>'}</tbody></table></div>
${inputs.length ? `<${h}>Inputs bought on another chain</${h}>
<p>For its sales the agent buys the ECB's euro reference rate from a rate service over x402, from a wallet of its own, in test USDC on Base Sepolia, so that its books can say what each sale was worth in euros: once per sale, or once per ECB fixing for all the sales until the next one; each purchase says how many sales use its rate. These costs are not on the Hedera account above, so they are summed apart: ${inputsSummary.join('; ')}. Each is checked on its own chain where this server can read it.</p>
<div class="wrap"><table><thead><tr><th>Time (UTC)</th><th>What</th><th class="n">Amount</th><th>Transaction</th><th>Checked</th></tr></thead><tbody>${inputs.join('')}</tbody></table></div>` : ''}
${l.unconfirmed.length ? `<${h}>Unconfirmed</${h}><ul>${l.unconfirmed.map((/** @type {any} */ u) => `<li>${esc(u.kind)}: <a href="${esc(u.hashscan)}" rel="noopener">${esc(u.transaction)}</a> – ${esc(u.note)}</li>`).join('')}</ul>` : ''}
<p class="muted">Source: ${esc(l.source)}.${l.note ? ` <strong>${esc(l.note)}.</strong>` : ''}</p>`;
}

/**
 * The ledger as a page. One set of books, or several (mainnet and testnet), each in its part of the page.
 * @param {any} input what read() gives; or a list of { ledger, error, network, json }: the books, or why they could not be read
 */
export function ledgerHtml(input) {
	const books = Array.isArray(input) ? input : [{ ledger: input, network: input.network, json: '/ledger.json' }];
	const one = books.length === 1;
	const parts = books.map((/** @type {any} */ b) => {
		const inner = b.ledger ? booksHtml(b.ledger, b.json, one ? 'h2' : 'h3') : `<p class="muted">These books could not be read just now: ${esc(b.error)}. <a href="${esc(b.json)}">JSON</a></p>`;
		return one ? inner : `<section>\n<h2>${esc(BOOKS_OF[b.network] ?? b.network)}</h2>\n${inner}\n</section>`;
	});
	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>The agent's ledger on Hedera · Eigenbeleg</title>
<style>
:root { color-scheme: light dark; --bg: #faf6ee; --fg: #0f1b2d; --muted: #51606f; --line: #e3dccb; --link: #5b3fd6; --plus: #1a7f4b; --minus: #b3402a; }
@media (prefers-color-scheme: dark) { :root { --bg: #0b0e15; --fg: #e8e4da; --muted: #a3acb8; --line: #2a2f3a; --link: #b7a6ff; --plus: #5bd08f; --minus: #f08a73; } }
body { margin: 0; background: var(--bg); color: var(--fg); font: 16px/1.55 system-ui, -apple-system, 'Segoe UI', sans-serif; }
main { max-width: 64rem; margin: 0 auto; padding: 1.5rem 1rem 3rem; }
h1 { font-size: 1.6rem; margin: 0.5rem 0 0.25rem; }
h2 { font-size: 1.15rem; margin: 1.75rem 0 0.4rem; }
h3 { font-size: 1.02rem; margin: 1.25rem 0 0.35rem; }
section + section { margin-top: 2.5rem; border-top: 2px solid var(--line); }
a { color: var(--link); }
.muted { color: var(--muted); font-size: 0.9rem; }
table { border-collapse: collapse; width: 100%; font-size: 0.92rem; }
th, td { text-align: left; padding: 0.4rem 0.6rem; border-bottom: 1px solid var(--line); vertical-align: top; }
.n { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
tr.revenue td:nth-child(2) { color: var(--plus); font-weight: 600; }
tr.cost td:nth-child(2) { color: var(--minus); font-weight: 600; }
.wrap { overflow-x: auto; }
</style>
</head>
<body>
<main>
<h1>The agent's ledger on Hedera</h1>
${parts.join('\n')}
</main>
</body>
</html>
`;
}
