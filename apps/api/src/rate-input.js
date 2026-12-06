// SPDX-License-Identifier: AGPL-3.0-or-later
// The agent's paid input: the ECB's euro reference rate (USD per EUR), bought over x402 once per
// sale, so that the agent's books can say what each sale was worth in euros on its day.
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
					log(`rate input: ${name} failed (${/** @type {Error} */ (e).message.slice(0, 160)})`);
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
 * chain. Never throws (the ledger's record() does not); a failed purchase leaves the sale without euros.
 *
 * @param {{ record: (entry: any) => Promise<unknown> }} ledger
 * @param {{ buy: () => Promise<any> } | null} rateInput
 * @param {{ tx: string, asset: string, amount: string, counterparty?: string, what: string, usd?: string }} sale
 */
export async function recordSale(ledger, rateInput, sale) {
	const fx = rateInput ? await rateInput.buy().catch(() => null) : null;
	const priced = fx?.rate && sale.usd ? { eur: euros(sale.usd, fx.rate), fx: { usdPerEur: fx.rate, date: fx.date, source: fx.source, tx: fx.tx } } : {};
	await ledger.record({ kind: 'revenue', ...sale, ...priced });
	if (fx) await ledger.record({ kind: 'cost', network: fx.network, tx: fx.tx, asset: fx.asset, amount: fx.amount, counterparty: fx.payTo, what: `ECB EUR/USD of ${fx.date} (${fx.source})` });
}
