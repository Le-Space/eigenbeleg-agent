// SPDX-License-Identifier: AGPL-3.0-or-later
// The price in satoshis: the published USD price at the BTC/USD rate of the
// moment, rounded up to a whole satoshi (the Lightning plan, section 2.7;
// draft pull request #196).
//
// The rate is Kraken's last trade of XBT/USD (GET /0/public/Ticker), kept for
// at most 60 seconds. api.kraken.com is a host this server asks already, for
// the day's EUR rates (@le-space/rates); here it is asked for the live quote
// too, and learns nothing of a request. Without a rate there is no price:
// nothing is guessed, and Lightning is left out of the 402.

/** How long a rate is used. */
export const QUOTE_SECONDS = 60;
/** After a failed read, Kraken is not asked again this long. */
export const QUOTE_RETRY_SECONDS = 10;
export const KRAKEN_TICKER = 'https://api.kraken.com/0/public/Ticker?pair=XBTUSD';
const SATS_PER_BTC = 100_000_000n;
/** A rate outside these is taken for an error, not for the market. USD per BTC. */
const PLAUSIBLE = { min: 1_000, max: 10_000_000 };

/**
 * A USD price in whole satoshis at a rate, rounded up; never less than one.
 * Exact: no floating point. "$0.005" at "90000" is 6, "$0.10" is 112, "$1.20" is 1334.
 *
 * @param {string} price e.g. "$0.005"
 * @param {string} usdPerBtc a positive decimal, e.g. "90000.1"
 * @returns {bigint}
 */
export function satsFor(price, usdPerBtc) {
	const usd = /^\$(\d+)(?:\.(\d{1,6}))?$/.exec(price);
	const rate = /^(\d{1,9})(?:\.(\d{1,8}))?$/.exec(usdPerBtc);
	if (!usd) throw new Error(`not a USD price: ${price}`);
	if (!rate) throw new Error('not a BTC/USD rate');
	const micro = BigInt(usd[1] + (usd[2] ?? '').padEnd(6, '0'));
	const places = (rate[2] ?? '').length;
	const scaled = BigInt(rate[1] + (rate[2] ?? ''));
	if (scaled <= 0n) throw new Error('not a BTC/USD rate');
	if (micro <= 0n) throw new Error(`not a price: ${price}`);
	// sats = usd × 1e8 / rate, with usd = micro / 1e6 and rate = scaled / 10^places
	const numerator = micro * SATS_PER_BTC * 10n ** BigInt(places);
	const denominator = scaled * 1_000_000n;
	const sats = (numerator + denominator - 1n) / denominator;
	return sats < 1n ? 1n : sats;
}

/**
 * The live BTC/USD rate, read at most once in QUOTE_SECONDS.
 *
 * @param {object} [o]
 * @param {typeof fetch} [o.fetch]
 * @param {() => Date} [o.now]
 * @param {number} [o.timeoutMs]
 * @param {(line: string) => void} [o.log]
 * @returns {{ rate: () => Promise<{ usdPerBtc: string, at: string, source: string } | null> }}
 *   `rate`: the rate and when it was read, or null where there is none now
 */
export function createBtcQuote({ fetch: f = globalThis.fetch, now = () => new Date(), timeoutMs = 3000, log = () => {} } = {}) {
	/** @type {{ usdPerBtc: string, at: string, source: string, read: number } | null} */
	let kept = null;
	let failedAt = -Infinity;
	/** @type {Promise<typeof kept> | null} */
	let reading = null;

	async function read() {
		const res = await f(KRAKEN_TICKER, { signal: AbortSignal.timeout(timeoutMs), headers: { accept: 'application/json' } });
		if (!res.ok) throw new Error(`HTTP ${res.status}`);
		const answer = await res.json();
		if (Array.isArray(answer?.error) && answer.error.length) throw new Error('Kraken answered with an error');
		const pair = answer?.result && typeof answer.result === 'object' ? Object.values(answer.result)[0] : null;
		// c: the last trade closed, [price, lot volume]
		const last = /** @type {any} */ (pair)?.c?.[0];
		if (typeof last !== 'string' || !/^\d{1,9}(\.\d{1,8})?$/.test(last)) throw new Error('no last trade in the answer');
		const usdPerBtc = last.includes('.') ? last.replace(/0+$/, '').replace(/\.$/, '') : last;
		if (!(Number(usdPerBtc) >= PLAUSIBLE.min && Number(usdPerBtc) <= PLAUSIBLE.max)) throw new Error('the rate is not plausible');
		const t = now();
		return { usdPerBtc, at: t.toISOString(), source: 'Kraken, XBT/USD, last trade', read: t.getTime() };
	}

	return {
		async rate() {
			const t = now().getTime();
			if (kept && t - kept.read < QUOTE_SECONDS * 1000 && t >= kept.read) return { usdPerBtc: kept.usdPerBtc, at: kept.at, source: kept.source };
			kept = null;
			if (t - failedAt < QUOTE_RETRY_SECONDS * 1000) return null;
			reading ??= read()
				.then(
					(r) => (kept = r),
					(e) => {
						failedAt = now().getTime();
						log(`${new Date().toISOString()} BTC/USD rate not read: ${String(/** @type {Error} */ (e)?.message ?? e).slice(0, 120)}`);
						return null;
					}
				)
				.finally(() => {
					reading = null;
				});
			const r = await reading;
			return r ? { usdPerBtc: r.usdPerBtc, at: r.at, source: r.source } : null;
		}
	};
}
