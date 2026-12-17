// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Records a chain film of the web page (README.md beside this file): the
// opening card, the payer's payments on a public explorer, the chain's link
// opened and the form filled, the documents the page made, the CSV, the
// subscription, and the closing card with the link and its QR. Then ffmpeg
// lays it into one film with subtitles. One language per run.
//
//   VIDEO_KIT=~/Projects/belege/packages/video-kit node video/pwa/record.mjs --chain filecoin-pay --lang en
//
// The payer and the month come from video/pwa/demo.local.json (not in git; see
// demo.example.json). What the page reads from the chain's sources is recorded
// once into out/har/ and played back on every later run, so each take shows
// the same data and no source is asked again (--fresh records anew).
//
// DEMO_VOICE: unset (ElevenLabs, with a key in the keychain), say (macOS's
// voice, for timing), none (silent). --only app,csv re-records some scenes and
// joins the film again. Output: video/pwa/out/film/<chain>-<lang>.mp4 and .srt.

import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { cardsFor, narrator, NIGHT, SITE } from './brand.mjs';
import { FILMS } from './lines.mjs';

const KIT = /** @type {string} */ (process.env.VIDEO_KIT);
const { startScene } = await import(join(KIT, 'src/scene.js'));
const { composeResults, composeFilm } = await import(join(KIT, 'src/compose.js'));
// Belege's Playwright, patched to record VP8 above 1 Mbit/s (sharp text).
const pw = await import(join(KIT, 'node_modules/@playwright/test/index.js'));
const chromium = pw.chromium ?? pw.default.chromium;

const { values: v } = parseArgs({ options: { chain: { type: 'string' }, lang: { type: 'string', default: 'en' }, only: { type: 'string' }, fresh: { type: 'boolean' }, web: { type: 'string' } } });
const chain = String(v.chain);
const lang = /** @type {'de' | 'en'} */ (v.lang);
const texts = FILMS[/** @type {keyof typeof FILMS} */ (chain)]?.[lang];
if (!texts) throw new Error(`--chain ${Object.keys(FILMS).join(' | ')} --lang de | en`);

const HERE = import.meta.dirname;
const OUT = join(HERE, 'out');
const ID = `${chain}-${lang}`;
const RESULTS = join(OUT, 'results', ID);
const FILM = join(OUT, 'film');
const CLIPS = join(OUT, 'clips', ID);
const DOCS = join(OUT, 'docs', ID);
const W = 1920;
const H = 1080;

/** The payer and the month: demo.local.json, or DEMO_ADDRESS and DEMO_MONTH. */
const local = existsSync(join(HERE, 'demo.local.json')) ? JSON.parse(await readFile(join(HERE, 'demo.local.json'), 'utf8')) : {};
const demo = { ...local[chain], ...(process.env.DEMO_ADDRESS ? { address: process.env.DEMO_ADDRESS } : {}), ...(process.env.DEMO_MONTH ? { month: process.env.DEMO_MONTH } : {}) };
if (!demo.address || !/^\d{4}-\d{2}$/.test(demo.month ?? '')) throw new Error(`no payer for ${chain}: video/pwa/demo.local.json (see demo.example.json), or DEMO_ADDRESS and DEMO_MONTH`);
const ISSUER = { name: 'Wolkenfabrik Hosting GmbH', postal: 'Musterstraße 1\n12345 Beispielstadt' };

/** The link the pitch sends, and the page it lands on. */
const LINK = `${SITE}/?lang=${lang}&chain=${chain}`;
const PAGE = `${SITE}/ui/?lang=${lang}&chain=${chain}`;
const HAR = join(OUT, 'har', `${chain}-${demo.month}.har`);
/** Everything but the page itself comes from the HAR once it is recorded. */
const SOURCES = /^https:\/\/(?!eigenbeleg\.le-space\.de\/)/;

/** Static files: pages/ and out/docs/. */
function serve() {
	const types = { '.html': 'text/html', '.png': 'image/png', '.csv': 'text/csv; charset=utf-8' };
	const server = createServer(async (req, res) => {
		const path = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
		const file = resolve(HERE, '.' + path);
		if (!file.startsWith(HERE) || !existsSync(file) || !/^\/(pages|out\/docs)\//.test(path)) return res.writeHead(404).end();
		res.writeHead(200, { 'content-type': types[/** @type {keyof typeof types} */ (extname(file))] ?? 'application/octet-stream' }).end(await readFile(file));
	});
	return new Promise((r) => server.listen(0, '127.0.0.1', () => r({ url: `http://127.0.0.1:${/** @type {any} */ (server.address()).port}`, close: () => server.close() })));
}

/** Scroll an element to the middle of the view, smoothly. */
const scrollTo = (page, sel, block = 'center') =>
	page.evaluate(async ([s, b]) => {
		document.querySelector(s)?.scrollIntoView({ behavior: 'smooth', block: b });
		await new Promise((r) => setTimeout(r, 900));
	}, [sel, block]);
/** Ring what the narrator talks about (none: take the ring away). */
const ring = (page, sel) =>
	page.evaluate((s) => {
		for (const el of document.querySelectorAll('.film-ring')) el.classList.remove('film-ring');
		if (!document.getElementById('film-ring')) {
			const st = document.createElement('style');
			st.id = 'film-ring';
			st.textContent = '.film-ring{outline:4px solid #ffc43d!important;outline-offset:6px;border-radius:8px;transition:outline .3s}';
			document.head.append(st);
		}
		if (s) for (const el of document.querySelectorAll(s)) el.classList.add('film-ring');
	}, sel);
/** Scroll slowly down by `px` over `ms`. */
const glide = (page, px, ms) =>
	page.evaluate(async ([px, ms]) => {
		const from = window.scrollY;
		const steps = Math.max(1, Math.round(ms / 30));
		for (let i = 1; i <= steps; i++) {
			window.scrollTo(0, from + (px * i) / steps);
			await new Promise((r) => setTimeout(r, 30));
		}
	}, [px, ms]);

/** A context for the page: its own data from the HAR, the test-phase band already closed, the documents in the film's language. */
async function pageContext(browser, { record, video }) {
	const context = await browser.newContext({ viewport: { width: W, height: H }, colorScheme: 'light', timezoneId: 'Europe/Berlin', locale: lang === 'de' ? 'de-DE' : 'en-US', acceptDownloads: true, serviceWorkers: 'block', ...(video ? { recordVideo: { dir: video, size: { width: W, height: H } } } : {}) });
	// --web <dist>: a local build of the page under its own address, for a film before the release.
	if (v.web) {
		const dist = resolve(v.web);
		const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain' };
		await context.route(`${SITE}/ui/**`, async (r) => {
			const url = new URL(r.request().url());
			let path = url.pathname.replace(/^\/ui\//, '/');
			if (path === '/') path = url.searchParams.get('lang') === 'en' ? '/index.en.html' : '/index.html';
			const file = resolve(dist, '.' + path);
			if (!file.startsWith(dist) || !existsSync(file)) return r.fulfill({ status: 404 });
			await r.fulfill({ body: await readFile(file), contentType: types[/** @type {keyof typeof types} */ (extname(file))] ?? 'application/octet-stream' });
		});
	}
	await context.routeFromHAR(HAR, { url: SOURCES, update: record, updateContent: 'embed', notFound: 'fallback' });
	await context.addInitScript(() => {
		try {
			localStorage.setItem('pilot-band', 'closed');
		} catch {}
	});
	return context;
}

/** The chain's page, ready: its chains listed and the linked one chosen. */
async function openPage(page) {
	await page.goto(PAGE, { waitUntil: 'load' });
	await page.waitForFunction((c) => /** @type {HTMLSelectElement} */ (document.getElementById('chain'))?.value === c, chain, { timeout: 60_000 });
	await page.waitForTimeout(800);
}

/** The form, filled: `act` shows each step, without it everything is set at once (the HAR's first run). */
async function fillForm(page, act) {
	const { scene, say } = act ?? {};
	const typeIn = async (sel, text) => (scene ? scene.type(page.locator(sel), text) : page.locator(sel).fill(text));
	if (scene) await ring(page, '#chain-linked');
	const first = say?.('link', 0);
	await page.locator('#addresses').scrollIntoViewIfNeeded();
	await first;
	if (scene) await ring(page, null);
	const second = say?.('form', 0);
	await typeIn('#addresses', demo.address);
	await page.locator('#month').fill(demo.month);
	await page.locator('input[name="document"][value="beide"]').check();
	await page.locator('#document-language').selectOption(lang);
	// The numbers name the files, so the film finds each document by its name.
	await page.evaluate(() => {
		/** @type {HTMLInputElement} */ (document.getElementById('number')).value = 'EB-2026-001';
		/** @type {HTMLInputElement} */ (document.getElementById('statementNumber')).value = 'KA-2026-001';
	});
	if (scene) await scrollTo(page, '#name');
	await typeIn('#name', ISSUER.name);
	await typeIn('#postal', ISSUER.postal);
	await second;
	await page.locator('#pilot-ok').check();
	const third = say?.('create', 0);
	if (scene) await scene.click(page.locator('#btn-create'));
	else await page.locator('#btn-create').click();
	await page.locator('#step-result').waitFor({ state: 'visible', timeout: 300_000 });
	if (scene) {
		await scrollTo(page, '#step-result', 'start');
		await ring(page, '#downloads');
	}
	await third;
	if (scene) await page.waitForTimeout(1200);
}

/** The documents the page made, from its download links: saved, and each PDF's first pages as PNG. */
async function keepDocuments(page) {
	await rm(DOCS, { recursive: true, force: true });
	await mkdir(DOCS, { recursive: true });
	// The page's CSP forbids fetching its blob: links; a download is the person's own way to them.
	const files = [];
	for (const a of await page.locator('#downloads a').all()) {
		const [dl] = await Promise.all([page.waitForEvent('download'), a.click()]);
		const path = await dl.path();
		files.push({ name: dl.suggestedFilename(), data: await readFile(path) });
	}
	console.log(`downloads: ${files.map((f) => f.name).join(', ')}`);
	const kept = {};
	for (const f of files) {
		const kind = /^EB-/.test(f.name) && f.name.endsWith('.pdf') ? 'receipt' : /^KA-/.test(f.name) && f.name.endsWith('.pdf') ? 'statement' : f.name.endsWith('.csv') ? 'csv' : null;
		if (!kind || kept[kind]) continue;
		const file = join(DOCS, kind === 'csv' ? 'sheet.csv' : `${kind}.pdf`);
		await writeFile(file, f.data);
		if (kind !== 'csv') execFileSync('pdftoppm', ['-r', '120', '-png', '-l', '3', file, join(DOCS, kind)]);
		kept[kind] = true;
	}
	console.log(`documents: ${Object.keys(kept).join(', ') || 'none'} (${DOCS})`);
}

/** The pages of one document, for pages/doc.html. */
async function docImages(kind) {
	const names = (await readdir(DOCS)).filter((f) => f.startsWith(`${kind}-`) && f.endsWith('.png')).sort();
	if (!names.length) throw new Error(`no ${kind} in ${DOCS}: record the app scene first`);
	return names.map((n) => `img=${encodeURIComponent(`/out/docs/${ID}/${n}`)}`).join('&');
}

// ---- the film

const cards = cardsFor(LINK);
const PARTS = [
	{ card: 'intro', ...texts.intro },
	{ card: 'scene', eyebrow: texts.problem.eyebrow, title: texts.problem.title, sub: texts.problem.sub, say: null, hold: 4200 },
	{ scene: 'explorer' },
	{ scene: 'app' },
	{ scene: 'statement' },
	{ scene: 'receipt' },
	{ scene: 'csv' },
	{ scene: 'subscribe' },
	{ card: 'outro', ...texts.outro }
];
/** The browser scenes: set up (navigate, wait), then act (the part the film shows). */
const SCENES = {
	async explorer({ page }) {
		const base = chain === 'filecoin-pay' || chain === 'filecoin' ? 'https://filecoin.blockscout.com' : null;
		if (!base) throw new Error(`no explorer for ${chain}`);
		// Blockscout keeps a socket open: wait for the list, not for a quiet network.
		await page.goto(`${base}/address/${demo.address}?tab=token_transfers`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
		await page.waitForTimeout(6000);
		return async ({ say }) => {
			const down = glide(page, 500, 9000);
			await say('problem');
			await down;
		};
	},
	async app({ page }) {
		await openPage(page);
		await scrollTo(page, '#erstellen', 'start');
		return async ({ scene, say }) => {
			await page.waitForTimeout(500);
			await fillForm(page, { scene, say });
		};
	},
	async statement({ page, local }) {
		await page.goto(`${local}/pages/doc.html?${await docImages('statement')}`);
		await page.evaluate(() => /** @type {any} */ (window).ready);
		return async ({ say }) => {
			await page.waitForTimeout(600);
			const down = glide(page, 1100, 10_000);
			await say('statement');
			await down;
		};
	},
	async receipt({ page, local }) {
		await page.goto(`${local}/pages/doc.html?${await docImages('receipt')}`);
		await page.evaluate(() => /** @type {any} */ (window).ready);
		return async ({ say }) => {
			await page.waitForTimeout(600);
			const down = glide(page, 700, 8000);
			await say('receipt');
			await down;
		};
	},
	async csv({ page, local }) {
		if (!existsSync(join(DOCS, 'sheet.csv'))) throw new Error('no CSV: record the app scene first');
		await page.goto(`${local}/pages/csv.html?csv=${encodeURIComponent(`/out/docs/${ID}/sheet.csv`)}`);
		await page.evaluate(() => /** @type {any} */ (window).ready);
		return async ({ say }) => {
			await page.waitForTimeout(600);
			await say('csv');
		};
	},
	async subscribe({ page }) {
		await openPage(page);
		await scrollTo(page, '[data-i18n="subscriptionNote"]');
		return async ({ say }) => {
			await ring(page, '[data-i18n="subscriptionNote"]');
			await say('subscribe');
		};
	}
};
// The page and the explorer are laid out for a laptop, enlarged; the film's own pages for 1080p.
const ZOOM = { explorer: 1.4, app: 1.5, subscribe: 1.5, statement: 1, receipt: 1, csv: 1 };

const browser = await chromium.launch();
const srv = /** @type {{ url: string, close: () => void }} */ (await serve());
const voice = process.env.DEMO_VOICE === 'none' ? null : narrator(lang);
const only = v.only?.split(',');
try {
	// The sources' answers, once: the form run without a camera.
	if (v.fresh || !existsSync(HAR)) {
		await mkdir(join(OUT, 'har'), { recursive: true });
		const context = await pageContext(browser, { record: true });
		const page = await context.newPage();
		await openPage(page);
		await fillForm(page, null);
		await context.close();
		console.log(`sources recorded: ${HAR}`);
	}
	for (const [i, part] of PARTS.entries()) {
		const name = part.card ? cards.cardName(ID, i, part) : `${ID}-${part.scene}`;
		if (only && !only.includes(part.card ?? part.scene)) continue;
		const dir = join(RESULTS, name);
		await rm(dir, { recursive: true, force: true });
		if (part.card) {
			const card = cards.resolveCard(part, { lang });
			const context = await browser.newContext({ viewport: { width: W, height: H }, recordVideo: { dir, size: { width: W, height: H } } });
			const page = await context.newPage();
			const scene = await startScene(page, context, card.say ? [card.say] : [], { voice, night: NIGHT, lang, captions: false });
			await page.setContent(cards.cardHtml(card, scene.scale));
			await page.evaluate(() => document.fonts.ready);
			await page.evaluate(() => document.body.classList.add('go'));
			scene.markStart();
			await scene.beat(card.card === 'intro' ? 1600 : 1000);
			if (card.say) await scene.say(card.say, { after: 1200 });
			else await scene.beat(card.hold);
			await scene.finish(null, { name, dir });
			await context.close();
			console.log(`${name}: recorded (${scene.provider})`);
			continue;
		}
		const sceneName = /** @type {keyof typeof SCENES} */ (part.scene);
		const context = sceneName === 'explorer' || sceneName.match(/^(statement|receipt|csv)$/) ? await browser.newContext({ viewport: { width: W, height: H }, colorScheme: 'dark', recordVideo: { dir, size: { width: W, height: H } } }) : await pageContext(browser, { record: false, video: dir });
		const page = await context.newPage();
		process.env.DEMO_ZOOM = String(ZOOM[sceneName]);
		const said = Object.fromEntries(['problem', 'link', 'form', 'create', 'statement', 'receipt', 'csv', 'subscribe'].map((k) => [k, k === 'problem' ? texts.problem.say : texts[k]?.[0]]));
		const lines = [...new Set(Object.values(said).filter(Boolean))];
		const scene = await startScene(page, context, lines, { voice, night: NIGHT, lang });
		const say = (key) => scene.say(said[key], { hold: Math.round(400 + (said[key].split(/\s+/).length / 2.7) * 1000) });
		const act = await SCENES[sceneName]({ page, local: srv.url }).catch((e) => (console.warn(`${name}: ${e.message}`), null));
		if (!act) {
			await context.close();
			await rm(dir, { recursive: true, force: true });
			continue;
		}
		await scene.moveTo(W - 6, H - 6);
		scene.markStart();
		await act({ scene, say });
		await scene.finish(null, { name, dir });
		if (sceneName === 'app') await keepDocuments(page);
		await context.close();
		console.log(`${name}: recorded (${scene.provider})`);
	}
} finally {
	await browser.close();
	srv.close();
}

await mkdir(FILM, { recursive: true });
composeResults({ results: RESULTS, out: CLIPS });
const film = join(CLIPS, `${ID}.json`);
await writeFile(film, JSON.stringify({ lang, parts: PARTS.map((p) => (p.card ? p : { scene: `${ID}-${p.scene}` })) }, null, 2));
composeFilm({ film, out: CLIPS, night: NIGHT });
for (const ext of ['mp4', 'srt']) await writeFile(join(FILM, `${ID}.${ext}`), await readFile(join(CLIPS, `${ID}.${ext}`)));
console.log(`film: ${join(FILM, `${ID}.mp4`)}`);
