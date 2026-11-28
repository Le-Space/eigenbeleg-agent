// SPDX-License-Identifier: AGPL-3.0-or-later
// The donate dialog (markup in index.html): open and close, copy an address, show its QR code.
// The QR codes are drawn here with uqr, as on the Le Space sites; the dialog fetches nothing.
// Crypto codes carry no amount (the wallet asks after the scan); the bank code is an EPC
// GiroCode (EPC069-12, version 002) with 100 € prefilled, which every banking app lets one change.

import { renderSVG } from 'uqr';
import { t } from './i18n.js';

/** @param {string} id @param {string} value */
export function qrPayload(id, value) {
	if (id === 'btc') return `bitcoin:${value}`;
	if (id === 'eth') return `ethereum:${value}`;
	if (id === 'xmr') return `monero:${value}`;
	return ['BCD', '002', '1', 'SCT', 'GENODEM1GLS', 'Le Space UG (haftungsbeschränkt)', value.replace(/\s/g, ''), 'EUR100.00', '', '', 'Support Open Source'].join('\n');
}

export function setupDonate() {
	const dialog = /** @type {HTMLDialogElement | null} */ (document.getElementById('donate'));
	if (!dialog) return;
	for (const btn of document.querySelectorAll('[data-donate]')) {
		btn.addEventListener('click', () => {
			document.getElementById('btn-menu')?.getAttribute('aria-expanded') === 'true' && document.getElementById('btn-menu')?.click();
			dialog.showModal();
		});
	}
	dialog.querySelector('[data-donate-close]')?.addEventListener('click', () => dialog.close());
	// A click on the backdrop lands on the dialog element itself, outside its box.
	dialog.addEventListener('click', (e) => {
		const r = dialog.getBoundingClientRect();
		const ev = /** @type {MouseEvent} */ (e);
		if (e.target === dialog && (ev.clientX < r.left || ev.clientX > r.right || ev.clientY < r.top || ev.clientY > r.bottom)) dialog.close();
	});
	for (const li of dialog.querySelectorAll('li[data-way]')) {
		const id = /** @type {HTMLElement} */ (li).dataset.way ?? '';
		const value = li.querySelector('code')?.textContent ?? '';
		const copyBtn = /** @type {HTMLButtonElement} */ (li.querySelector('[data-way-copy]'));
		const label = /** @type {HTMLElement} */ (copyBtn.querySelector('[data-i18n]'));
		/** @type {ReturnType<typeof setTimeout> | undefined} */
		let timer;
		copyBtn.addEventListener('click', async () => {
			try {
				await navigator.clipboard.writeText(value);
			} catch {
				// A browser that refuses the clipboard still shows the address; "copied" would be untrue.
				return;
			}
			label.textContent = `✓ ${t('donateCopied')}`;
			clearTimeout(timer);
			timer = setTimeout(() => (label.textContent = t('donateCopy')), 2000);
		});
		const qrBtn = /** @type {HTMLButtonElement} */ (li.querySelector('[data-way-qr]'));
		const wrap = /** @type {HTMLElement} */ (li.querySelector('.qr-wrap'));
		const plaque = /** @type {HTMLElement} */ (li.querySelector('.qr-plaque'));
		qrBtn.addEventListener('click', () => {
			const open = wrap.hidden;
			for (const other of dialog.querySelectorAll('li[data-way]')) {
				/** @type {HTMLElement} */ (other.querySelector('.qr-wrap')).hidden = true;
				other.querySelector('[data-way-qr]')?.setAttribute('aria-expanded', 'false');
			}
			if (!open) return;
			if (!plaque.firstChild) {
				const svg = new DOMParser().parseFromString(renderSVG(qrPayload(id, value), { border: 2 }), 'image/svg+xml').documentElement;
				plaque.append(document.importNode(svg, true));
			}
			wrap.hidden = false;
			qrBtn.setAttribute('aria-expanded', 'true');
		});
	}
}
