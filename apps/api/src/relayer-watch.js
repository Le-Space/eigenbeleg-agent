// SPDX-License-Identifier: AGPL-3.0-or-later
// The EVM relayer pays the gas of every payment it settles (paywall.js). Run dry, a settlement fails
// after the work is done: the payer pays nothing, but gets an error instead of the documents. So its
// balance on each EVM network is read when the server starts and then every RELAYER_CHECK_MINUTES:
//
//   below the warning line (RELAYER_WARN_<NETWORK>)  the operator hears of it (notify.js), once
//   below the pause line   (RELAYER_PAUSE_<NETWORK>) the network leaves the 402 as well, and a
//                                                     payment on it is refused before it is verified
//   back above the warning line                       the operator hears of that too; offered again
//
// A balance that cannot be read changes nothing (the last verdict stands) and is logged. Only the
// relayer's public address and its balance are read and sent; never the key.

import { formatUnits, parseUnits } from 'viem';

/** Warning and pause lines in the network's coin, unless RELAYER_WARN_* / RELAYER_PAUSE_* say otherwise. */
export const DEFAULT_LINES = Object.freeze({
	// Base: a settlement costs about 0.000001 ETH (December 2026); the lines hold for gas many times dearer.
	'eip155:8453': { warn: '0.001', pause: '0.00005' },
	// Ethereum: a settlement costs about 0.0005 to 0.005 ETH, depending on gas.
	'eip155:1': { warn: '0.02', pause: '0.002' },
	// Filecoin: a USDFC settlement costs about 0.0001 to 0.001 FIL.
	'eip155:314': { warn: '0.3', pause: '0.01' }
});

/**
 * @typedef {{ network: string, name: string, coin: string, address: string, balance: () => Promise<bigint> }} Relayer
 * @typedef {'unknown' | 'ok' | 'low' | 'paused'} Level
 */

/** `0x86F4…7099` @param {string} a */
const short = (a) => (a.length > 12 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a);

/**
 * @param {{
 *   relayers: Relayer[],
 *   lines?: Record<string, { warn?: string, pause?: string }>,
 *   notify?: (n: import('./notify.js').Notice) => Promise<void>,
 *   log?: (line: string) => void
 * }} o
 */
export function createRelayerWatch({ relayers, lines = {}, notify = async () => {}, log = console.log }) {
	const watched = relayers.map((r) => {
		const given = { ...(/** @type {Record<string, { warn: string, pause: string }>} */ (DEFAULT_LINES))[r.network], ...Object.fromEntries(Object.entries(lines[r.network] ?? {}).filter(([, v]) => v)) };
		if (!given.warn || !given.pause) throw new Error(`relayer on ${r.network}: no warning and pause line (RELAYER_WARN_${key(r.network)}, RELAYER_PAUSE_${key(r.network)})`);
		const warn = parseLine(given.warn, `RELAYER_WARN_${key(r.network)}`);
		const pause = parseLine(given.pause, `RELAYER_PAUSE_${key(r.network)}`);
		if (pause > warn) throw new Error(`RELAYER_PAUSE_${key(r.network)} (${given.pause}) is above RELAYER_WARN_${key(r.network)} (${given.warn})`);
		return { ...r, warn, pause, level: /** @type {Level} */ ('unknown'), last: /** @type {bigint | null} */ (null), checked: /** @type {string | null} */ (null) };
	});

	/** @param {(typeof watched)[number]} w @param {bigint} b @returns {Level} */
	const levelOf = (w, b) => (b < w.pause ? 'paused' : b < w.warn ? 'low' : 'ok');
	/** @param {bigint} v */
	const coin = (v) => formatUnits(v, 18);

	/** @param {(typeof watched)[number]} w @param {Level} was */
	const tell = async (w, was) => {
		const where = `${w.name} (${w.network})`;
		const facts = `Relayer: ${w.address}\nGuthaben: ${coin(/** @type {bigint} */ (w.last))} ${w.coin}\nWarnschwelle: ${coin(w.warn)} ${w.coin}\nPausenschwelle: ${coin(w.pause)} ${w.coin}`;
		const tg = `${short(w.address)} · ${coin(/** @type {bigint} */ (w.last))} ${w.coin}`;
		if (w.level === 'paused')
			await notify({ subject: `Eigenbeleg: Relayer auf ${w.name} leer, ${w.name} aus dem Angebot genommen`, text: `Der Relayer auf ${where} hat zu wenig Gas. ${w.name} steht nicht mehr in der 402-Antwort, bis er aufgefüllt ist.\n\n${facts}`, telegram: `⛔ Eigenbeleg: ${w.name} pausiert, Relayer leer\n${tg}\nAuffüllen, dann wird ${w.name} wieder angeboten.` });
		else if (w.level === 'low')
			await notify({ subject: `Eigenbeleg: Relayer auf ${w.name} bald leer`, text: `Der Relayer auf ${where} liegt unter der Warnschwelle. ${w.name} wird weiter angeboten; bitte auffüllen.\n\n${facts}`, telegram: `⚠️ Eigenbeleg: Relayer auf ${w.name} bald leer\n${tg}\nBitte auffüllen.` });
		else if (w.level === 'ok' && (was === 'low' || was === 'paused'))
			await notify({ subject: `Eigenbeleg: Relayer auf ${w.name} wieder aufgefüllt`, text: `Der Relayer auf ${where} liegt wieder über der Warnschwelle.${was === 'paused' ? ` ${w.name} wird wieder angeboten.` : ''}\n\n${facts}`, telegram: `✅ Eigenbeleg: Relayer auf ${w.name} aufgefüllt\n${tg}` });
	};

	/** Reads every relayer's balance once; tells the operator of each change. */
	const check = async () => {
		await Promise.all(
			watched.map(async (w) => {
				let b;
				try {
					b = await w.balance();
				} catch (e) {
					log(`relayer on ${w.network}: balance not read (${/** @type {Error} */ (e)?.name ?? 'error'}); the last verdict (${w.level}) stands`);
					return;
				}
				const was = w.level;
				w.last = b;
				w.checked = new Date().toISOString();
				w.level = levelOf(w, b);
				if (w.level !== was) {
					log(`relayer on ${w.network}: ${coin(b)} ${w.coin}, ${was} → ${w.level}`);
					await tell(w, was);
				}
			})
		);
	};

	/** @param {string} network */
	const paused = (network) => watched.some((w) => w.network === network && w.level === 'paused');

	return {
		check,
		paused,
		/** Checks now, then every `minutes`; returns a stop. @param {number} minutes */
		start(minutes) {
			void check();
			const t = setInterval(() => void check(), minutes * 60_000);
			t.unref?.();
			return () => clearInterval(t);
		},
		/** For GET /health: per network the verdict, the balance and when it was read. */
		info: () => Object.fromEntries(watched.map((w) => [w.network, { level: w.level, balance: w.last === null ? null : `${coin(w.last)} ${w.coin}`, checked: w.checked }])),
		/**
		 * The paywall's middleware, with a paused network out of the 402 and a payment on it refused
		 * (503) before it is verified, so a dry relayer is never asked to settle.
		 * @param {import('express').RequestHandler} pay
		 * @returns {import('express').RequestHandler}
		 */
		guard(pay) {
			return (req, res, next) => {
				if (!watched.some((w) => w.level === 'paused')) return pay(req, res, next);
				const network = paymentNetwork(req.get('payment-signature') ?? req.get('x-payment'));
				if (network && paused(network)) {
					res.setHeader('Retry-After', '3600');
					res.status(503).json({ error: `payments on ${network} are paused for now; pay on another network the 402 offers` });
					return;
				}
				const setHeader = res.setHeader.bind(res);
				res.setHeader = (name, value) => (String(name).toLowerCase() === 'payment-required' && typeof value === 'string' ? setHeader(name, withoutPaused(value, paused)) : setHeader(name, value));
				pay(req, res, next);
			};
		}
	};
}

/** `eip155:8453` → `EIP155_8453` @param {string} network */
const key = (network) => network.replace(/[^a-z0-9]/gi, '_').toUpperCase();

/** @param {string} v @param {string} name */
function parseLine(v, name) {
	if (!/^\d+(\.\d{1,18})?$/.test(v)) throw new Error(`${name}: "${v}" is not an amount in the coin, e.g. 0.001`);
	return parseUnits(v, 18);
}

/** The network a payment header names (x402 v2 in `accepted`, v1 beside the payload). @param {string | undefined} header */
function paymentNetwork(header) {
	if (!header) return null;
	try {
		const p = JSON.parse(Buffer.from(header, 'base64').toString('utf8'));
		return p?.accepted?.network ?? p?.network ?? null;
	} catch {
		return null;
	}
}

/**
 * A 402's PAYMENT-REQUIRED header without the paused networks; left as it is when nothing else
 * would remain, or when it cannot be read.
 * @param {string} value @param {(network: string) => boolean} paused
 */
export function withoutPaused(value, paused) {
	try {
		const required = JSON.parse(Buffer.from(value, 'base64').toString('utf8'));
		if (!Array.isArray(required?.accepts)) return value;
		const accepts = required.accepts.filter((/** @type {any} */ a) => !paused(a?.network));
		if (!accepts.length || accepts.length === required.accepts.length) return value;
		return Buffer.from(JSON.stringify({ ...required, accepts })).toString('base64');
	} catch {
		return value;
	}
}

/**
 * The lines from the environment: RELAYER_WARN_<NETWORK> and RELAYER_PAUSE_<NETWORK>, e.g. RELAYER_WARN_EIP155_8453=0.002.
 * @param {Record<string, string | undefined>} env @param {string[]} networks
 */
export function linesFrom(env, networks) {
	return Object.fromEntries(networks.map((n) => [n, { warn: env[`RELAYER_WARN_${key(n)}`] || undefined, pause: env[`RELAYER_PAUSE_${key(n)}`] || undefined }]));
}
