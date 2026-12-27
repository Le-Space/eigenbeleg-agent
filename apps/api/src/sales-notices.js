// SPDX-License-Identifier: AGPL-3.0-or-later
// The operator hears of the API's use (notify.js: Telegram, mail): one notice per paid request, and
// once a day a digest of the free previews. What a notice says is ours, never the customer's:
//
//   - which instance answered (SALES_INSTANCE: normal, the default, or confidential for one in a TEE),
//   - the route (documents, subscription and its months, the test route),
//   - the chain and network the documents are for, and the document asked for,
//   - the payment's network and what we were paid (our revenue).
//
// Never an address, the period, a name, the body, an e-mail address, an IP or a transaction of the
// payer. The digest's counters live in memory only: a restart loses them, and nothing is written.

/**
 * @typedef {{ route: 'documents' | 'subscription' | 'testnet', chain: string, network: string, document: string, months?: number, payNetwork: string, paid: string }} Sale
 */

/** The instance as the notice names it. */
export const INSTANCES = Object.freeze({ normal: 'normale API', confidential: 'vertrauliche API (TEE)' });

/** `2026-12-24` in UTC @param {Date} d */
const day = (d) => d.toISOString().slice(0, 10);

/**
 * @param {{
 *   notify: (n: import('./notify.js').Notice) => Promise<void>,
 *   instance?: string,
 *   now?: () => Date
 * }} o
 */
export function createSalesNotices({ notify, instance = 'normal', now = () => new Date() }) {
	if (!Object.hasOwn(INSTANCES, instance)) throw new Error(`SALES_INSTANCE: normal or confidential, not ${instance}`);
	const label = INSTANCES[/** @type {keyof typeof INSTANCES} */ (instance)];
	/** Previews and sales of the day `day`, by `chain network`. */
	let counts = { day: day(now()), previews: /** @type {Map<string, number>} */ (new Map()), sales: 0 };

	/** Not awaited by the caller: a notice never delays or fails a request. @param {import('./notify.js').Notice} n */
	const send = (n) => void notify(n).catch(() => {});

	const roll = () => {
		const today = day(now());
		if (counts.day === today) return null;
		const done = counts;
		counts = { day: today, previews: new Map(), sales: 0 };
		return done;
	};

	return {
		/** A paid request whose payment settled. @param {Sale} s */
		sale(s) {
			roll();
			counts.sales += 1;
			const what = s.route === 'subscription' ? `Abo, ${s.months ?? 12} Monat(e), ${s.document}` : s.route === 'testnet' ? `Testroute (kein Wert), ${s.document}` : s.document;
			const head = s.route === 'testnet' ? '🧪 Eigenbeleg: Testzahlung' : '💶 Eigenbeleg: Verkauf';
			send({
				quiet: true,
				subject: `${head.replace(/^\S+ /, '')}: ${what}, ${s.paid} (${label})`,
				text: `${head.replace(/^\S+ /, '')}\n\nInstanz: ${label}\nWas: ${what}\nFür: ${s.chain} ${s.network}\nBezahlt: ${s.paid} auf ${s.payNetwork}\n\nKeine Kundendaten: keine Adressen, kein Zeitraum, kein Name.`,
				telegram: `${head}\n${what} · ${s.chain} ${s.network}\n${s.paid} auf ${s.payNetwork} · ${label}`
			});
		},
		/** A free preview that was answered. @param {{ chain: string, network: string }} p */
		preview(p) {
			roll();
			const key = `${p.chain} ${p.network}`;
			counts.previews.set(key, (counts.previews.get(key) ?? 0) + 1);
		},
		/** Sends the digest of a day that is over, if there was anything; returns whether it sent one. */
		digest() {
			const done = roll();
			if (!done || (!done.previews.size && !done.sales)) return false;
			const total = [...done.previews.values()].reduce((a, b) => a + b, 0);
			const lines = [...done.previews].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([k, n]) => `${k}: ${n}`);
			send({
				quiet: true,
				subject: `Eigenbeleg: ${total} Vorschau(en) am ${done.day} (${label})`,
				text: `Kostenlose Vorschauen am ${done.day} (UTC), ${label}\n\n${lines.join('\n') || 'keine'}\n\nBezahlte Anfragen am selben Tag: ${done.sales}\n\nNur Zählungen je Blockchain und Netz; keine Anfrage wird gespeichert.`,
				telegram: `📊 Eigenbeleg: ${done.day} · ${label}\nVorschauen: ${total}${lines.length ? `\n${lines.join('\n')}` : ''}\nVerkäufe: ${done.sales}`
			});
			return true;
		},
		/** Looks every `minutes` whether a day is over and sends its digest; returns a stop. */
		start(minutes = 15) {
			const t = setInterval(() => this.digest(), minutes * 60_000);
			t.unref?.();
			return () => clearInterval(t);
		},
		/** What the counters hold now (for tests). */
		peek: () => ({ day: counts.day, previews: Object.fromEntries(counts.previews), sales: counts.sales })
	};
}

/**
 * What a settled x402 payment paid, from the request's payment header (the offer the payer accepted).
 * USDC and USDFC are dollars (6 and 18 decimals); anything else is named by its amount and asset.
 * @param {string | undefined} header @returns {{ network: string, paid: string } | null}
 */
export function paymentOf(header) {
	if (!header) return null;
	try {
		const p = JSON.parse(Buffer.from(header, 'base64').toString('utf8'));
		const a = p?.accepted ?? p;
		const network = String(a?.network ?? '');
		if (!network) return null;
		const amount = String(a?.amount ?? a?.maxAmountRequired ?? '');
		// HBAR on Hedera's test route: tinybars.
		if (a?.asset === '0.0.0' && /^\d+$/.test(amount)) return { network, paid: `${Number(amount) / 1e8} HBAR` };
		// Lightning (lightning.js): millisatoshis.
		if (network.startsWith('lnbtc:') && /^\d+$/.test(amount)) return { network, paid: `${Number(amount) / 1000} sat` };
		const decimals = network === 'eip155:314' ? 18 : 6;
		const usd = /^\d+$/.test(amount) ? Number(BigInt(amount) * 10_000n / 10n ** BigInt(decimals)) / 10_000 : NaN;
		return { network, paid: Number.isFinite(usd) ? `$${usd.toFixed(4).replace(/0+$/, '').replace(/\.$/, '')}` : 'unbekannt' };
	} catch {
		return null;
	}
}
