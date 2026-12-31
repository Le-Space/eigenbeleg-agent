// SPDX-License-Identifier: AGPL-3.0-or-later
// The agent's paid input: the ECB's euro reference rate (USD per EUR), bought over x402 once per
// sale (INPUT_RATE_CACHE=sale, the default) or once per ECB fixing (INPUT_RATE_CACHE=day, dayCache
// below), so that the agent's books can say what each sale was worth in euros on its day.
//
// The agent pays from a wallet of its own (TESTNET_EVM_KEY) on Base Sepolia, in test USDC, to a
// rate service it does not run. Sources, in order (INPUT_RATE_SOURCES); the next one is asked only
// when the one before charged nothing:
//
//   stablecoingateways   https://api.stablecoingateways.com/v1/fx/rates   ECB, last 90 days,
//                        with a signed receipt
//   finanz-seo           https://finanz-seo-x402.vercel.app/v1/fx/ecb     ECB, since 1999
//
// What leaves this server: the currencies (EUR, USD) and nothing else; no payer, no address, no
// document. A purchase that fails costs the sale nothing: the documents are delivered either way.
// Caps: INPUT_MAX_USD per call (default 0.01) and INPUT_MAX_PER_DAY calls a day (UTC; default 100).

import { x402Client, wrapFetchWithPayment } from '@x402/fetch';
import { toClientEvmSigner } from '@x402/evm';
import { ExactEvmScheme } from '@x402/evm/exact/client';
import { redact } from '@le-space/pay/redact';

/** Base Sepolia, and its test USDC (Circle). */
export const BASE_SEPOLIA = 'eip155:84532';
export const BASE_SEPOLIA_USDC = '0x036CbD53842c5426634e7929541eC2318f3dCF7e';
const EXPLORER = { [BASE_SEPOLIA]: 'https://sepolia.basescan.org/tx/' };

/**
 * The rate services this agent knows how to read. Each answers USD per EUR for the latest fixing.
 * @type {Record<string, { url: string, query: Record<string, string>, read: (body: any) => { rate: unknown, date: unknown, receipt?: unknown } }>}
 */
export const RATE_SOURCES = {
	stablecoingateways: {
		url: 'https://api.stablecoingateways.com/v1/fx/rates',
		query: { base: 'EUR', symbols: 'USD' },
		read: (b) => ({ rate: b?.data?.rates?.USD, date: b?.data?.rate_date, receipt: b?.receipt })
	},
	'finanz-seo': {
		url: 'https://finanz-seo-x402.vercel.app/v1/fx/ecb',
		query: { base: 'EUR', symbols: 'USD' },
		read: (b) => ({ rate: b?.rates?.USD, date: b?.date })
	}
};

/** A transaction on its explorer. @param {string} network @param {string} tx */
export const explorerTx = (network, tx) => (EXPLORER[/** @type {keyof typeof EXPLORER} */ (network)] ?? '') + tx;

/** "0.01" → 10000 (USDC base units). @param {string} usd */
function usdcUnits(usd) {
	const m = /^(\d{1,6})(?:\.(\d{1,6}))?$/.exec(usd);
	if (!m) throw new Error(`INPUT_MAX_USD ${usd}: a decimal of USD, e.g. 0.01`);
	return BigInt(m[1] + (m[2] ?? '').padEnd(6, '0'));
}

/** The settlement in a PAYMENT-RESPONSE header, or null. @param {string | null} h */
function settlementOf(h) {
	if (!h) return null;
	try {
		return JSON.parse(Buffer.from(h, 'base64').toString('utf8'));
	} catch {
		return null;
	}
}

/**
 * @param {object} c
 * @param {string} c.key TESTNET_EVM_KEY: 0x and 64 hex digits; the wallet that pays
 * @param {string[]} [c.sources] names in RATE_SOURCES, in the order they are asked
 * @param {string} [c.maxUsd] the most one call may cost, in USD
 * @param {number} [c.maxPerDay] calls a day (UTC), whatever they cost
 * @param {string} [c.rpcUrl] a Base Sepolia RPC for the wallet; default the chain's public one
 * @param {typeof fetch} [c.fetch] a test's fetch (the payment is made around it)
 * @param {any} [c.client] a test's x402 client instead of one made from the key
 * @param {(line: string) => void} [c.log]
 * @param {() => Date} [c.now]
 */
export async function createRateInput({ key, sources = ['stablecoingateways', 'finanz-seo'], maxUsd = '0.01', maxPerDay = 100, rpcUrl, fetch: f = fetch, client, log = console.log, now = () => new Date() }) {
	if (!/^0x[0-9a-fA-F]{64}$/.test(key ?? '')) throw new Error('TESTNET_EVM_KEY: 0x and 64 hex digits (the Base Sepolia wallet that pays for the rate)');
	const unknown = sources.filter((s) => !Object.hasOwn(RATE_SOURCES, s));
	if (unknown.length || !sources.length) throw new Error(`INPUT_RATE_SOURCES: ${unknown.join(', ') || 'none'}; known: ${Object.keys(RATE_SOURCES).join(', ')}`);
	if (!Number.isInteger(maxPerDay) || maxPerDay < 1) throw new Error('INPUT_MAX_PER_DAY: a whole number of calls, at least 1');
	const cap = usdcUnits(maxUsd);
	const [{ privateKeyToAccount }, { createPublicClient, http }, { baseSepolia }] = await Promise.all([import('viem/accounts'), import('viem'), import('viem/chains')]);
	const account = privateKeyToAccount(/** @type {`0x${string}`} */ (key));

	/** What the last 402 asked, as the client chose it. @type {any} */
	let asked = null;
	const x = client ?? new x402Client((/** @type {number} */ _v, /** @type {any[]} */ accepts) => {
		const pick = accepts.find((a) => a.scheme === 'exact' && a.network === BASE_SEPOLIA && String(a.asset).toLowerCase() === BASE_SEPOLIA_USDC.toLowerCase());
		if (!pick) throw new Error(`the rate service takes ${accepts.map((a) => a.network).join(', ')}; this agent pays on ${BASE_SEPOLIA} only`);
		if (BigInt(pick.amount ?? pick.maxAmountRequired) > cap) throw new Error(`the rate service asks ${Number(pick.amount ?? pick.maxAmountRequired) / 1e6} USDC; the cap is ${maxUsd}`);
		return pick;
	});
	if (!client) {
		// The signer is the account itself (it signs the EIP-3009 authorization); the public client reads the token.
		const reader = createPublicClient({ chain: baseSepolia, transport: http(rpcUrl || undefined) });
		x.register(BASE_SEPOLIA, new ExactEvmScheme(toClientEvmSigner(/** @type {any} */ (account), /** @type {any} */ (reader))));
	}
	x.onBeforePaymentCreation(async (/** @type {any} */ ctx) => {
		asked = ctx.selectedRequirements ?? ctx.requirements ?? null;
	});
	const paidFetch = wrapFetchWithPayment(f, x);
	/** Calls today. */
	let day = '';
	let calls = 0;

	return {
		info: { network: BASE_SEPOLIA, wallet: account.address, sources: sources.map((s) => ({ name: s, url: RATE_SOURCES[s].url })), maxUsd, maxPerDay, pays: 'once per sale on the test route, in test USDC' },
		/**
		 * Buys today's rate. Never throws: null when nothing could be bought (the line in the log says why).
		 * @returns {Promise<{ rate: string, date: string, source: string, url: string, network: string, tx: string, explorer: string, asset: string, amount: string, payTo: string, signed: boolean } | null>}
		 */
		async buy() {
			const today = now().toISOString().slice(0, 10);
			if (today !== day) [day, calls] = [today, 0];
			for (const name of sources) {
				if (calls >= maxPerDay) {
					log(`rate input: the cap of ${maxPerDay} calls a day is reached; not bought`);
					return null;
				}
				const s = RATE_SOURCES[name];
				const url = `${s.url}?${new URLSearchParams(s.query)}`;
				asked = null;
				calls++;
				let res;
				try {
					res = await paidFetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(30_000) });
				} catch (e) {
					// No answer with a settlement: nothing was charged (the client pays only after a 402),
					// unless the call broke after the payment was sent; the log says which source.
					log(`rate input: ${name} failed (${redact(e).slice(0, 160)})`);
					if (asked) return null;
					continue;
				}
				const settled = settlementOf(res.headers.get('payment-response') ?? res.headers.get('x-payment-response'));
				if (!settled?.transaction) {
					// Not charged: try the next source.
					log(`rate input: ${name} answered ${res.status} without a settlement; trying the next source`);
					continue;
				}
				// Charged from here on: whatever the body says, the next source is not asked (no paying twice).
				let body = null;
				try {
					body = await res.json();
				} catch {
					body = null;
				}
				const r = s.read(body);
				const rate = typeof r.rate === 'number' || typeof r.rate === 'string' ? String(r.rate) : '';
				const date = typeof r.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.date) ? r.date : today;
				if (!res.ok || !/^\d+(\.\d+)?$/.test(rate) || Number(rate) <= 0) log(`rate input: ${name} was paid (${settled.transaction}) but its answer (${res.status}) names no USD per EUR`);
				return {
					rate: /^\d+(\.\d+)?$/.test(rate) && Number(rate) > 0 ? rate : '',
					date,
					source: name,
					url: s.url,
					network: settled.network ?? BASE_SEPOLIA,
					tx: settled.transaction,
					explorer: explorerTx(settled.network ?? BASE_SEPOLIA, settled.transaction),
					asset: asked?.asset ?? BASE_SEPOLIA_USDC,
					amount: String(asked?.amount ?? asked?.maxAmountRequired ?? ''),
					payTo: asked?.payTo ?? '',
					signed: Boolean(r.receipt)
				};
			}
			return null;
		}
	};
}

/** The ECB publishes at about 16:00 CET; a fixing counts as out from 16:15 Frankfurt time. */
const FIXING_OUT = '16:15';

/** Easter Sunday of a year (Gregorian; Meeus/Jones/Butcher), as YYYY-MM-DD. @param {number} y */
function easter(y) {
	const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
	const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
	const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
	return `${y}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** A date ± days, as YYYY-MM-DD. @param {string} date @param {number} days */
const shift = (date, days) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/**
 * Whether the ECB fixes a rate on a day: a TARGET business day, i.e. not a Saturday or Sunday, New
 * Year's Day, Good Friday, Easter Monday, 1 May, 25 or 26 December.
 * @param {string} date YYYY-MM-DD
 */
export function isTargetDay(date) {
	const wd = new Date(`${date}T00:00:00Z`).getUTCDay();
	if (wd === 0 || wd === 6) return false;
	const md = date.slice(5);
	if (['01-01', '05-01', '12-25', '12-26'].includes(md)) return false;
	const e = easter(Number(date.slice(0, 4)));
	return date !== shift(e, -2) && date !== shift(e, 1);
}

/**
 * The latest ECB fixing out at a moment: that day's in Frankfurt from 16:15 on a TARGET business
 * day, else the TARGET business day before.
 * @param {Date} at
 * @returns {string} YYYY-MM-DD
 */
export function latestFixing(at) {
	const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(at).map((x) => [x.type, x.value]));
	let d = `${p.year}-${p.month}-${p.day}`;
	if (!(isTargetDay(d) && `${p.hour}:${p.minute}` >= FIXING_OUT)) do d = shift(d, -1); while (!isTargetDay(d));
	return d;
}

/**
 * The last rate bought, as the agent's books say it (hedera-ledger.js, read()): the newest sale whose
 * `fx` names a purchase the books list among the inputs bought on Base Sepolia. Null if there is none.
 * @param {{ entries?: any[], inputs?: any[] }} books
 */
export function lastBoughtRate(books) {
	const bought = new Map((books.inputs ?? []).filter((i) => i.network === BASE_SEPOLIA).map((i) => [String(i.transaction).toLowerCase(), i]));
	/** @type {any} */
	let best = null;
	for (const e of books.entries ?? []) {
		const fx = e.kind === 'revenue' ? e.fx : null;
		const input = fx && bought.get(String(fx.tx).toLowerCase());
		if (!input || !/^\d+(\.\d+)?$/.test(String(fx.usdPerEur)) || !/^\d{4}-\d{2}-\d{2}$/.test(String(fx.date))) continue;
		const at = input.at > e.at ? input.at : e.at;
		if (!best || fx.date > best.date || (fx.date === best.date && at > best.at)) best = { rate: String(fx.usdPerEur), date: fx.date, source: String(fx.source ?? ''), network: BASE_SEPOLIA, tx: input.transaction, explorer: input.explorer, asset: input.assetId, amount: input.units, payTo: input.counterparty ?? '', at };
	}
	if (!best) return null;
	const { at, ...fx } = best;
	return { fx, boughtAt: new Date(at) };
}

/**
 * The rate bought once per ECB fixing (INPUT_RATE_CACHE=day): the last rate bought is kept, with its
 * date, source and transaction, and bought again only when a newer fixing is out than both its date
 * and the fixing that was out when it was bought (a service that still answers the day before is not
 * asked again until the next one). After a restart the last rate is read from the books (recall)
 * instead of bought: the cache is the public ledger itself, no file. A rate given again carries
 * `reused: true`; its purchase was booked when it was bought. Never throws.
 *
 * @param {{ info: any, buy: () => Promise<any> }} input what createRateInput gives
 * @param {object} [o]
 * @param {() => Promise<{ entries?: any[], inputs?: any[] }>} [o.recall] the books (the ledger's read())
 * @param {() => Date} [o.now]
 * @param {(line: string) => void} [o.log]
 */
export function dayCache(input, { recall, now = () => new Date(), log = console.log } = {}) {
	/** @type {{ fx: any, boughtAt: Date } | null} */
	let kept = null;
	/** The books are asked once, at the first sale after a start. @type {Promise<void> | null} */
	let recalled = null;
	/** One purchase at a time: sales at the same moment wait for it. @type {Promise<any> | null} */
	let pending = null;
	const due = () => !kept || latestFixing(now()) > [kept.fx.date, latestFixing(kept.boughtAt)].sort().at(-1);

	return {
		info: { ...input.info, pays: 'once per ECB fixing on the test route, in test USDC; the sales until the next fixing use that rate', cache: 'day' },
		async buy() {
			recalled ??= recall
				? recall().then(
						(books) => {
							const found = lastBoughtRate(books);
							if (found && !kept) {
								kept = found;
								log(`rate input: the rate of ${found.fx.date} (${found.fx.tx}) is read from the ledger, not bought again`);
							}
						},
						(e) => log(`rate input: the ledger could not be read for the last rate (${redact(e?.message ?? e).slice(0, 160)}); buying`)
					)
				: Promise.resolve();
			await recalled;
			if (!due()) return { ...kept?.fx, reused: true };
			if (pending) {
				// Another sale is buying: this one uses what it bought, whose purchase that sale books.
				const fx = await pending;
				return fx ? { ...fx, reused: true } : null;
			}
			pending = (async () => {
				const at = now();
				const fx = await input.buy().catch(() => null);
				// Only a rate is kept: a purchase that names none is tried again at the next sale (within the caps).
				if (fx?.rate) kept = { fx, boughtAt: at };
				return fx;
			})().finally(() => (pending = null));
			return pending;
		}
	};
}

/**
 * A sale's value in euros: USD ÷ (USD per EUR), to six places.
 * @param {string} usd e.g. "0.10" @param {string} usdPerEur e.g. "1.0827"
 */
export function euros(usd, usdPerEur) {
	const v = Number(usd) / Number(usdPerEur);
	return Number.isFinite(v) ? v.toFixed(6).replace(/\.?0+$/, '') : '';
}

/**
 * Whether a USDC payment is on the chain as said: the transaction's receipt has a Transfer of the
 * asset from the wallet to the recipient for the amount. Read-only, through the chain's RPC.
 * @param {{ tx: string, asset: string, amount: string, from: string, to: string }} p
 * @param {{ rpcUrl?: string }} [o]
 * @returns {Promise<boolean>}
 */
export async function onChain({ tx, asset, amount, from, to }, { rpcUrl } = {}) {
	const [{ createPublicClient, http, parseAbiItem, decodeEventLog }, { baseSepolia }] = await Promise.all([import('viem'), import('viem/chains')]);
	const c = createPublicClient({ chain: baseSepolia, transport: http(rpcUrl || undefined, { timeout: 10_000, retryCount: 1 }) });
	const receipt = await c.getTransactionReceipt({ hash: /** @type {`0x${string}`} */ (tx) });
	if (receipt.status !== 'success') return false;
	const event = parseAbiItem('event Transfer(address indexed from, address indexed to, uint256 value)');
	return receipt.logs.some((l) => {
		if (l.address.toLowerCase() !== asset.toLowerCase()) return false;
		try {
			const d = /** @type {any} */ (decodeEventLog({ abi: [event], data: l.data, topics: l.topics })).args;
			return d.from.toLowerCase() === from.toLowerCase() && d.to.toLowerCase() === to.toLowerCase() && String(d.value) === String(amount);
		} catch {
			return false;
		}
	});
}

/**
 * A sale on the test route, into the agent's books: first the rate is bought, then the sale is
 * written with its value in euros (when there is a rate), then the purchase as a cost on its own
 * chain. A rate given again (dayCache, `reused`) is not a new purchase: the sale names the purchase
 * whose rate it uses, and no cost is written. Never throws (the ledger's record() does not); a
 * failed purchase leaves the sale without euros.
 *
 * @param {{ record: (entry: any) => Promise<unknown> }} ledger
 * @param {{ buy: () => Promise<any> } | null} rateInput
 * @param {{ tx: string, asset: string, amount: string, counterparty?: string, what: string, usd?: string }} sale
 */
export async function recordSale(ledger, rateInput, sale) {
	const fx = rateInput ? await rateInput.buy().catch(() => null) : null;
	const priced = fx?.rate && sale.usd ? { eur: euros(sale.usd, fx.rate), fx: { usdPerEur: fx.rate, date: fx.date, source: fx.source, tx: fx.tx } } : {};
	await ledger.record({ kind: 'revenue', ...sale, ...priced });
	if (fx && !fx.reused) await ledger.record({ kind: 'cost', network: fx.network, tx: fx.tx, asset: fx.asset, amount: fx.amount, counterparty: fx.payTo, what: `ECB EUR/USD of ${fx.date} (${fx.source})` });
}
