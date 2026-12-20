// SPDX-License-Identifier: AGPL-3.0-or-later
// A link per chain (#162): `?chain=<id>` chooses the chain and folds the choice into one line; an id
// the page does not know changes nothing. The page runs from Vite's dev server in Chromium; every
// request off the page's own origin is refused and counted. Needs `npx playwright install chromium` once.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { langHref, linkedChain, withChain } from '../src/chain-link.js';
import { TEXTS } from '../src/i18n.js';

const IDS = ['near', 'akash', 'filecoin', 'filecoin-pay', 'aleph', 'ethereum', 'base'];

test('the chain a link names: a known id in lower case, nothing else', () => {
	assert.equal(linkedChain('?chain=filecoin-pay', IDS), 'filecoin-pay');
	assert.equal(linkedChain('?lang=en&chain=aleph', IDS), 'aleph');
	// No tickers, no other case, nothing unknown: the page offers every chain.
	for (const q of ['?chain=FIL', '?chain=fil', '?chain=Aleph', '?chain=', '?chain=nope', '', '?lang=en']) assert.equal(linkedChain(q, IDS), null, q);
	// The address keeps the language and the hash when the chain changes.
	assert.equal(withChain('https://example.com/ui/?lang=en&chain=aleph#agb', 'akash'), 'https://example.com/ui/?lang=en&chain=akash#agb');
	// The language switch keeps the chain.
	assert.equal(langHref('?chain=akash', 'en'), '?chain=akash&lang=en');
	assert.equal(langHref('?lang=en&chain=akash', 'de'), '?lang=de&chain=akash');
	assert.equal(langHref('', 'de'), '?lang=de');
});

test('a link per chain chooses it and folds the choice; another chain can still be chosen (#162)', async (t) => {
	let chromium;
	try {
		({ chromium } = await import('playwright'));
	} catch {
		t.skip('playwright is not installed (npm ci installs it; then npx playwright install chromium)');
		return;
	}
	const browser = await chromium.launch().catch((/** @type {Error} */ e) => {
		t.skip(`no Chromium for Playwright (npx playwright install chromium): ${e.message.split('\n')[0]}`);
		return null;
	});
	if (!browser) return;
	const { createServer } = await import('vite');
	const server = await createServer({ root: new URL('..', import.meta.url).pathname, logLevel: 'silent', server: { port: 0, host: '127.0.0.1' } });
	try {
		await server.listen();
		const origin = /** @type {string} */ (server.resolvedUrls?.local[0]).replace(/\/$/, '');
		const context = await browser.newContext();
		const page = await context.newPage();
		/** @type {string[]} */
		const outside = [];
		await page.route('**/*', (route) => {
			if (route.request().url().startsWith(origin)) return route.continue();
			outside.push(route.request().url());
			return route.abort();
		});
		/** @type {string[]} */
		const errors = [];
		page.on('pageerror', (e) => errors.push(String(e)));

		const select = page.locator('#chain');
		const pick = page.locator('#chain-pick');
		const line = page.locator('#chain-linked');
		const enLink = page.locator('.lang a[data-to="en"]');

		// Without a chain in the address: the start page, the form behind "App starten"; in it the select.
		await page.goto(`${origin}/?lang=de`);
		assert.equal(await page.locator('#start h1').isVisible(), true);
		assert.equal(await page.locator('#form').isHidden(), true, 'the start page shows no form');
		// A way in per chain: a link that names it.
		assert.equal(await page.locator('#chain-links a').count(), await select.locator('option').count());
		assert.equal(await page.locator('#chain-links a', { hasText: 'Filecoin Pay' }).getAttribute('href'), '?lang=de&chain=filecoin-pay#erstellen');
		await page.click('header.site .start-app');
		await page.locator('#form').waitFor();
		assert.equal(new URL(page.url()).hash, '#erstellen');
		assert.equal(await page.locator('#form').isVisible(), true);
		assert.equal(await page.locator('#start').isHidden(), true, 'the app shows no start page');
		assert.equal(await pick.isVisible(), true);
		assert.equal(await line.isHidden(), true);
		// The signet leads back; a folded part opens when a link names it.
		await page.click('header.site a.logo');
		await page.locator('#start h1').waitFor();
		assert.equal(await page.locator('#agents').getAttribute('open'), null);
		await page.click('#start a[href="#agents"]');
		await page.locator('#agents[open]').waitFor();

		// A chain link: that chain, as a line with a button; the select is still the form's field.
		await page.goto(`${origin}/?lang=en&chain=aleph`);
		assert.equal(await select.inputValue(), 'aleph');
		assert.equal(await pick.isHidden(), true);
		assert.equal(await line.isVisible(), true);
		assert.match((await page.locator('#chain-linked-name').textContent()) ?? '', /^Aleph Cloud/);
		assert.equal((await page.locator('#chain-change').textContent())?.trim(), TEXTS.en.chainChange);
		// The chain's own form: Aleph reads whole months.
		assert.equal(await page.locator('#chain-note').isVisible(), true);
		// The language switch keeps the chain.
		assert.equal(await page.locator('.lang a[data-to="de"]').getAttribute('href'), '?lang=de&chain=aleph');

		// Another chain: the select comes back; the address and the language link follow the choice.
		await page.click('#chain-change');
		assert.equal(await pick.isVisible(), true);
		assert.equal(await line.isHidden(), true);
		await select.selectOption('filecoin-pay');
		assert.equal(new URL(page.url()).searchParams.get('chain'), 'filecoin-pay');
		assert.equal(new URL(page.url()).searchParams.get('lang'), 'en');
		assert.equal(await page.locator('.lang a[data-to="de"]').getAttribute('href'), '?lang=de&chain=filecoin-pay');

		// Switching the language in place keeps the chain in the address.
		await page.goto(`${origin}/?chain=akash`);
		assert.equal(await select.inputValue(), 'akash');
		await enLink.click();
		assert.equal(new URL(page.url()).searchParams.get('chain'), 'akash');
		assert.equal(new URL(page.url()).searchParams.get('lang'), 'en');
		assert.equal(await line.isVisible(), true);

		// A ticker or an unknown id: every chain on offer, nothing folded.
		for (const q of ['?chain=FIL', '?chain=nope']) {
			await page.goto(`${origin}/${q}`);
			assert.equal(await pick.isVisible(), true, q);
			assert.equal(await line.isHidden(), true, q);
		}

		// A device that remembers another chain: the link's chain wins, with its own kept addresses.
		await page.evaluate(() =>
			localStorage.setItem('accounts', JSON.stringify({ chain: 'near', network: 'mainnet', lists: { 'near/mainnet': 'wolkenfabrik.near', 'aleph/mainnet': '0x0000000000000000000000000000000000c0ffee' } }))
		);
		await page.goto(`${origin}/?chain=aleph`);
		assert.equal(await select.inputValue(), 'aleph');
		assert.equal(await page.locator('#addresses').inputValue(), '0x0000000000000000000000000000000000c0ffee');
		assert.equal(await page.locator('#remember-accounts').isChecked(), true);
		await page.goto(`${origin}/`);
		assert.equal(await select.inputValue(), 'near', 'without a link the remembered chain, as before');

		// The hash still opens the terms with a chain in the query.
		await page.goto(`${origin}/?chain=aleph#agb`);
		assert.equal(await page.locator('#agb').getAttribute('open'), '');
		assert.equal(await page.locator('#form').isHidden(), true, 'the terms are on the start page');
		assert.equal(await select.inputValue(), 'aleph');

		assert.deepEqual(outside, [], 'nothing was asked of a chain or a rate source');
		assert.deepEqual(errors, []);
		await context.close();
	} finally {
		await browser.close();
		await server.close();
	}
});
