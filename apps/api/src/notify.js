// SPDX-License-Identifier: AGPL-3.0-or-later
// What the operator should hear of at once (relayer-watch.js: a relayer that runs low on gas), by
// Telegram (TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID: the bot Le Space Credits uses for its notices) and
// by mail (ALERT_MAIL_TO, through SMTP_URL). Either may be unset; with neither, the notice is logged
// only. A failed send never fails anything else: it is logged by its cause, never with the token.

/**
 * @typedef {{ subject: string, text: string, telegram?: string, quiet?: boolean }} Notice quiet: not named in the server log
 * @typedef {{ channels: { telegram: boolean, mail: boolean }, send: (n: Notice) => Promise<void> }} Notifier
 */

/**
 * @param {{
 *   telegram?: { token?: string, chatId?: string } | null,
 *   mailer?: import('./mail.js').Mailer | null,
 *   mailTo?: string,
 *   fetch?: typeof fetch,
 *   log?: (line: string) => void
 * }} o
 * @returns {Notifier}
 */
export function createNotifier({ telegram = null, mailer = null, mailTo, fetch: fetchImpl = fetch, log = console.error }) {
	const tg = telegram?.token && telegram?.chatId ? telegram : null;
	const mail = mailer && mailTo ? mailer : null;

	/** @param {string} text */
	const sendTelegram = async (text) => {
		if (!tg) return;
		let res;
		try {
			res = await fetchImpl(`https://api.telegram.org/bot${tg.token}/sendMessage`, {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ chat_id: tg.chatId, text, disable_web_page_preview: true }),
				signal: AbortSignal.timeout(15_000)
			});
		} catch {
			// The error could carry the URL, and with it the token: say only that it failed.
			throw new Error('Telegram unreachable');
		}
		if (!res.ok) throw new Error(`Telegram refused (${res.status})`);
	};

	return {
		channels: { telegram: Boolean(tg), mail: Boolean(mail) },
		async send(n) {
			if (!n.quiet) log(`notice: ${n.subject}`);
			const results = await Promise.allSettled([sendTelegram(n.telegram ?? `${n.subject}\n${n.text}`), mail ? mail.send({ to: /** @type {string} */ (mailTo), subject: n.subject, text: n.text }) : Promise.resolve()]);
			['telegram', 'mail'].forEach((name, i) => {
				const r = results[i];
				if (r.status === 'rejected') log(`notice by ${name} failed: ${name === 'telegram' ? /** @type {Error} */ (r.reason)?.message : 'the mail server refused or was unreachable'}`);
			});
		}
	};
}
