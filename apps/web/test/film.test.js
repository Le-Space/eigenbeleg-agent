// SPDX-License-Identifier: AGPL-3.0-or-later
// The film on the start page: the sample sheet opens into it. The build names the films in public/films;
// here the page is handed that list, so the test does not depend on which films this checkout holds.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

test('the start page offers a chain\'s film only when the build found one, in the page\'s language, and loads it on the click', async (t) => {
	/** @type {typeof import('playwright').chromium} */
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
		// Without the service worker: it would answer the second visit itself, past the list set here.
		const page = await (await browser.newContext({ serviceWorkers: 'block' })).newPage();
		let films = '';
		/** @type {string[]} */
		const asked = [];
		await page.route('**/*', async (route) => {
			const url = new URL(route.request().url());
			if (url.origin !== origin) return route.abort();
			if (url.pathname.startsWith('/films/')) {
				asked.push(url.pathname);
				return route.fulfill({ status: 200, contentType: url.pathname.endsWith('.vtt') ? 'text/vtt' : 'application/octet-stream', body: url.pathname.endsWith('.vtt') ? 'WEBVTT\n' : '' });
			}
			if (url.pathname !== '/') return route.continue();
			// Asked anew each time (no "not modified"), so every visit gets the list the test set.
			const { 'if-none-match': _etag, 'if-modified-since': _since, ...headers } = route.request().headers();
			const res = await route.fetch({ headers });
			return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', headers: { 'cache-control': 'no-store' }, body: (await res.text()).replace(/data-films="[^"]*"/, `data-films="${films}"`) });
		});
		/** @type {string[]} */
		const errors = [];
		page.on('pageerror', (e) => errors.push(String(e)));
		const button = page.locator('#film-open');
		const dialog = page.locator('#film');
		// The page's script has run once it has filled the chains' links.
		const ready = () => page.waitForFunction(() => document.readyState === 'complete' && Boolean(document.querySelector('#chain-links a')));
		const gone = async () => {
			await ready();
			await button.waitFor({ state: 'hidden' });
		};

		// No film in the build: no button, and the sheet stays a picture.
		await page.goto(`${origin}/?lang=de`);
		await gone();

		// A German film only: offered on the German page, named by its chain, not on the English one.
		films = 'filecoin-pay-de';
		await page.goto(`${origin}/?lang=de`);
		await button.waitFor();
		assert.equal((await button.innerText()).trim(), 'Film: Filecoin Pay in 90 Sekunden');
		await page.click('.lang a[data-to="en"]');
		await page.waitForFunction(() => document.documentElement.lang === 'en');
		await gone();

		// Both languages: the English page offers the English film. Nothing of it is asked before the click.
		films = 'filecoin-pay-de filecoin-pay-en';
		await page.goto(`${origin}/?lang=en`);
		await page.waitForFunction(() => document.documentElement.lang === 'en');
		await button.waitFor();
		assert.equal((await button.innerText()).trim(), 'Film: Filecoin Pay in 90 seconds');
		assert.deepEqual(asked, []);
		await button.click();
		await dialog.locator('video').waitFor();
		assert.equal(await dialog.evaluate((d) => /** @type {HTMLDialogElement} */ (d).open), true);
		assert.match(await dialog.locator('video').evaluate((v) => /** @type {HTMLVideoElement} */ (v).src), /\/films\/filecoin-pay-en\.mp4$/);
		assert.match(await dialog.locator('track').getAttribute('src') ?? '', /films\/filecoin-pay-en\.vtt$/);
		assert.equal(await dialog.locator('track').getAttribute('srclang'), 'en');
		// Closed: the dialog is gone and the film let go of.
		await page.click('#film-close');
		await page.waitForFunction(() => !(/** @type {HTMLDialogElement} */ (document.getElementById('film')).open));
		assert.equal(await dialog.locator('video').evaluate((v) => v.hasAttribute('src')), false);

		// In the app the film is not offered.
		await page.goto(`${origin}/?lang=en#erstellen`);
		await page.locator('#form').waitFor();
		await gone();
		// A film of a chain the page does not know is not offered.
		films = 'nosuchchain-de nosuchchain-en';
		await page.goto(`${origin}/`);
		await gone();
		assert.deepEqual(errors, []);
	} finally {
		await server.close();
		await browser.close();
	}
});

test('a film is watched online: the build keeps it out of the precache, and the service worker does not answer for it', async () => {
	const config = await readFile(new URL('../vite.config.js', import.meta.url), 'utf8');
	assert.match(config, /!f\.startsWith\('films\/'\)/);
	const sw = await readFile(new URL('../public/sw.js', import.meta.url), 'utf8');
	assert.match(sw, /if \(url\.pathname\.startsWith\(`\$\{scope\.pathname\}films\/`\)\) return;/);
	// No film in the repository yet says who pays in it: the folder holds its README only.
	const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
	assert.match(html, /id="film-open" data-films="__FILMS__" hidden/);
});
