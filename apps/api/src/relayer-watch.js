// SPDX-License-Identifier: AGPL-3.0-or-later
// The EVM relayer pays the gas of every payment it settles (paywall.js). Run dry, a settlement fails
// after the work is done: the payer pays nothing, but gets an error instead of the documents. So its
// balance on each EVM network is read when the server starts and then every RELAYER_CHECK_MINUTES
// (@le-space/pay/x402), and the operator hears of each change by the notices written here (notify.js):
//
//   below the warning line (RELAYER_WARN_<NETWORK>)  told once
//   below the pause line   (RELAYER_PAUSE_<NETWORK>) the network leaves the 402 as well, and a
//                                                     payment on it is refused before it is verified
//   back above the warning line                       told too; offered again
//
// Only the relayer's public address and its balance are read and sent; never the key.

/** @typedef {import('@le-space/pay/x402').Relayer} Relayer */

import { createRelayerWatch as createWatch } from '@le-space/pay/x402';

export { DEFAULT_LINES, linesFrom, withoutPaused } from '@le-space/pay/x402';

/** `0x86F4…7099` @param {string} a */
const short = (a) => (a.length > 12 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a);

/**
 * @param {Omit<Parameters<typeof createWatch>[0], 'onChange'> & { notify?: (n: import('./notify.js').Notice) => Promise<void> }} o
 */
export function createRelayerWatch({ notify = async () => {}, ...o }) {
	return createWatch({
		...o,
		onChange: async ({ network, name, coin, address, balance, warn, pause, was, level }) => {
			const where = `${name} (${network})`;
			const facts = `Relayer: ${address}\nGuthaben: ${balance} ${coin}\nWarnschwelle: ${warn} ${coin}\nPausenschwelle: ${pause} ${coin}`;
			const tg = `${short(address)} · ${balance} ${coin}`;
			if (level === 'paused')
				await notify({ subject: `Eigenbeleg: Relayer auf ${name} leer, ${name} aus dem Angebot genommen`, text: `Der Relayer auf ${where} hat zu wenig Gas. ${name} steht nicht mehr in der 402-Antwort, bis er aufgefüllt ist.\n\n${facts}`, telegram: `⛔ Eigenbeleg: ${name} pausiert, Relayer leer\n${tg}\nAuffüllen, dann wird ${name} wieder angeboten.` });
			else if (level === 'low')
				await notify({ subject: `Eigenbeleg: Relayer auf ${name} bald leer`, text: `Der Relayer auf ${where} liegt unter der Warnschwelle. ${name} wird weiter angeboten; bitte auffüllen.\n\n${facts}`, telegram: `⚠️ Eigenbeleg: Relayer auf ${name} bald leer\n${tg}\nBitte auffüllen.` });
			else if (level === 'ok' && (was === 'low' || was === 'paused'))
				await notify({ subject: `Eigenbeleg: Relayer auf ${name} wieder aufgefüllt`, text: `Der Relayer auf ${where} liegt wieder über der Warnschwelle.${was === 'paused' ? ` ${name} wird wieder angeboten.` : ''}\n\n${facts}`, telegram: `✅ Eigenbeleg: Relayer auf ${name} aufgefüllt\n${tg}` });
		}
	});
}
