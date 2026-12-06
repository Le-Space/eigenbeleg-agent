// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Records the Hedera demo film (docs/hedera-video.md) with Belege's video-kit:
// each scene in Chromium (Playwright) on the live pages and on the real run
// captured by run.mjs, then laid together with ffmpeg into one film with
// subtitles. Nothing is typed into a page; no key is on screen.
//
//   VIDEO_KIT=~/Projects/belege/packages/video-kit DEMO_VOICE=none node video/record.mjs
//
// DEMO_VOICE: takes (the builder's own lines, takes/<id>.m4a), say (timing
// only), none (silent; each line held for its reading time). DEMO_CAPTIONS=0
// leaves the caption bar out of the picture (the .srt is written either way).
// --only <scene,…> re-records some scenes and joins the film again.
// Output: video/out/film/eigenbeleg-hedera.mp4 and .srt.

import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { LINES } from './lines.mjs';
import { narrator, readingMs } from './voice.mjs';

const KIT = process.env.VIDEO_KIT;
if (!KIT || !existsSync(join(KIT, 'src/scene.js'))) throw new Error('VIDEO_KIT=<belege>/packages/video-kit (with its node_modules: pnpm install in belege)');
const { startScene } = await import(join(KIT, 'src/scene.js'));
const { composeResults, composeFilm } = await import(join(KIT, 'src/compose.js'));
// Belege's Playwright, patched to record VP8 above 1 Mbit/s (sharp text).
const pw = await import(join(KIT, 'node_modules/@playwright/test/index.js'));
const chromium = pw.chromium ?? pw.default.chromium;

const { values: v } = parseArgs({ options: { only: { type: 'string' } } });
const HERE = import.meta.dirname;
const OUT = join(HERE, 'out');
const RESULTS = join(OUT, 'results');
const FILM = join(OUT, 'film');
const SITE = 'https://eigenbeleg.le-space.de';
const NIGHT = '#0b0e15';
const W = 1920;
const H = 1080;
const ID = 'eigenbeleg-hedera';

const run = JSON.parse(await readFile(join(OUT, 'run', 'transcript.json'), 'utf8'));
const paidUrl = /Paid: (\S+)/.exec(run.lines.map((l) => l.line).join('\n'))?.[1];
if (!paidUrl) throw new Error('the run has no payment: node video/run.mjs first');
const paidTx = decodeURIComponent(paidUrl.split('/').pop()); // 0.0.x@s.n
const ledger = await fetch(`${SITE}/ledger.json`).then((r) => r.json());
const sale = ledger.entries.find((e) => e.hashscan === paidUrl);
if (!sale || sale.kind !== 'revenue') throw new Error(`the payment is not revenue on /ledger yet (${sale?.kind ?? 'missing'}): reload in a minute`);
const saleAt = Date.parse(sale.at);
const near = (e) => Math.abs(Date.parse(e.at) - saleAt) < 60_000;
const costs = ledger.entries.filter((e) => e.kind === 'cost' && near(e) && Date.parse(e.at) >= saleAt);
const input = ledger.inputs.find((e) => near(e) && Date.parse(e.at) >= saleAt);

/** Static files: pages/ and out/run/. */
function serve() {
	const types = { '.html': 'text/html', '.json': 'application/json', '.png': 'image/png' };
	const server = createServer(async (req, res) => {
		const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
		const file = resolve(HERE, '.' + path);
		if (!file.startsWith(HERE) || !existsSync(file) || !/^\/(pages|out\/run)\//.test(path)) return res.writeHead(404).end();
		res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' }).end(await readFile(file));
	});
	return new Promise((r) => server.listen(0, '127.0.0.1', () => r({ url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() })));
}

const voice = narrator();

/** Scroll an element (selector or handle) to the middle of the view, smoothly. */
const scrollTo = (page, target, block = 'center') =>
	page.evaluate(async ([t, b]) => {
		const el = typeof t === 'string' ? document.querySelector(t) : t;
		el?.scrollIntoView({ behavior: 'smooth', block: b });
		await new Promise((r) => setTimeout(r, 900));
	}, [target, block]);
/** Ring the elements the narrator talks about. */
const ring = (page, sel) =>
	page.evaluate((s) => {
		for (const el of document.querySelectorAll('.film-ring')) el.classList.remove('film-ring');
		if (!document.getElementById('film-ring')) {
			const st = document.createElement('style');
			st.id = 'film-ring';
			st.textContent = '.film-ring{outline:3px solid #b7a6ff!important;outline-offset:2px;background:#b7a6ff22!important;transition:all .3s}';
			document.head.append(st);
		}
		const els = typeof s === 'function' ? [] : [...document.querySelectorAll(s)];
		for (const el of els) el.classList.add('film-ring');
		return els.length;
	}, sel);
/** HashScan asks for cookies: the privacy-preserving answer. */
async function rejectCookies(page) {
	const no = page.getByRole('button', { name: /^reject$/i });
	if (await no.isVisible().catch(() => false)) await no.click();
	await page.waitForTimeout(600);
}
/** The rows of a table whose link points at one of these URLs. */
const rowsWith = (urls) => urls.map((u) => `tr:has(a[href="${u}"])`).join(',');

const SCENES = {
	async title({ page, say, local }) {
		await page.goto(`${local}/pages/card.html#title`);
		return async () => {
			await page.waitForTimeout(600);
			await say('01');
			await page.waitForTimeout(800);
		};
	},
	async ens({ page, say }) {
		await page.goto(`${SITE}/hackathon`, { waitUntil: 'networkidle' });
		return async () => {
			await page.waitForTimeout(1500);
			await scrollTo(page, '#name', 'start');
			await say('02');
			await ring(page, '#name .rec .ok');
			const down = scrollTo(page, '#name > p.ok', 'end');
			await say('03');
			await down;
			await page.waitForTimeout(600);
		};
	},
	async terminal({ page, say, local }) {
		await page.goto(`${local}/pages/terminal.html`);
		await page.waitForFunction(() => window.ready);
		return async () => {
			await page.waitForTimeout(600);
			await page.evaluate(() => window.typeCommand());
			await page.evaluate(() => window.playUntil('Only these accounts'));
			await say('04');
			await page.evaluate(() => window.playUntil('^402:'));
			await say('05');
			await page.evaluate(() => window.playUntil('^Paid:'));
			await say('06');
			await page.evaluate(() => window.playUntil(null));
			await page.waitForTimeout(800);
		};
	},
	async hashscan({ page, say }) {
		await page.goto(paidUrl);
		await page.getByText('Hbar Transfers').first().waitFor({ timeout: 45_000 });
		await page.waitForTimeout(2500);
		await rejectCookies(page);
		return async () => {
			await page.waitForTimeout(800);
			await say('07');
			await page.mouse.wheel(0, 500);
			await page.waitForTimeout(1500);
		};
	},
	async pdf({ page, say, local }) {
		await page.goto(`${local}/pages/pdf.html`);
		await page.locator('#page').evaluate((img) => img.decode());
		return async () => {
			await page.waitForTimeout(600);
			const slow = page.evaluate(async () => {
				for (let y = 0; y < 900; y += 3) {
					window.scrollTo(0, y);
					await new Promise((r) => setTimeout(r, 30));
				}
			});
			await say('08');
			await slow;
			await page.waitForTimeout(600);
		};
	},
	async ledger({ page, say }) {
		await page.goto(`${SITE}/ledger`, { waitUntil: 'networkidle' });
		return async () => {
			await page.waitForTimeout(1200);
			await scrollTo(page, rowsWith([sale.hashscan]));
			await ring(page, rowsWith([sale.hashscan]));
			await say('09');
			await ring(page, rowsWith(costs.map((c) => c.hashscan)));
			await say('10');
			if (input) {
				await scrollTo(page, rowsWith([input.explorer]));
				await ring(page, rowsWith([input.explorer]));
			}
			await say('11');
			await scrollTo(page, 'table', 'center');
			await ring(page, 'table:first-of-type');
			await say('12');
			await page.waitForTimeout(600);
		};
	},
	async topic({ page, say, click }) {
		await page.goto(ledger.hashscan.topic);
		await page.getByText('Messages', { exact: true }).first().waitFor({ timeout: 45_000 });
		await page.waitForTimeout(2500);
		await rejectCookies(page);
		return async () => {
			await page.waitForTimeout(800);
			await click(page.getByText('Messages', { exact: true }).first());
			await page.waitForTimeout(1500);
			await ring(page, '#none');
			await page.evaluate(([tx, input]) => {
				for (const tr of document.querySelectorAll('tr')) if (tr.textContent.includes(tx) || (input && tr.textContent.includes(input))) tr.classList.add('film-ring');
			}, [paidTx.replace('@', '-').replace(/\.(\d+)$/, '-$1'), input?.transaction]);
			await say('13');
			await page.waitForTimeout(800);
		};
	},
	async closing({ page, say, local }) {
		await page.goto(`${local}/pages/card.html#closing`);
		return async () => {
			await page.waitForTimeout(600);
			await say('14');
			await page.waitForTimeout(1800);
		};
	}
};
// The film's own pages are laid out for 1080p; the live sites for a laptop, enlarged.
const ZOOM = { title: 1, terminal: 1, pdf: 1, closing: 1, ens: 1.5, ledger: 1.5, hashscan: 1.25, topic: 1.25 };

const srv = await serve();
const browser = await chromium.launch();
const only = v.only?.split(',');
const recorded = [];
try {
	for (const [name, setUp] of Object.entries(SCENES)) {
		if (only && !only.includes(name)) {
			if (existsSync(join(FILM, `${name}.mp4`))) recorded.push(name);
			continue;
		}
		const dir = join(RESULTS, name);
		await rm(dir, { recursive: true, force: true });
		const context = await browser.newContext({ viewport: { width: W, height: H }, colorScheme: 'dark', timezoneId: 'UTC', locale: 'en-US', recordVideo: { dir, size: { width: W, height: H } } });
		const page = await context.newPage();
		process.env.DEMO_ZOOM = String(ZOOM[name]);
		const lines = Object.fromEntries(LINES[name]);
		const scene = await startScene(page, context, Object.values(lines), { voice, night: NIGHT });
		const say = (id) => scene.say(lines[id], { hold: readingMs(lines[id]) });
		const act = await setUp({ page, say, click: scene.click, local: srv.url }).catch((e) => (console.warn(`${name}: ${e.message}`), null));
		if (!act) {
			console.warn(`${name}: left out`);
			await context.close();
			await rm(dir, { recursive: true, force: true });
			await rm(join(FILM, `${name}.mp4`), { force: true });
			continue;
		}
		await scene.moveTo(W - 6, H - 6); // the pointer out of the way
		scene.markStart();
		await act();
		await scene.finish(null, { name, dir });
		await context.close();
		recorded.push(name);
		console.log(`${name}: recorded (${scene.provider})`);
	}
} finally {
	await browser.close();
	srv.close();
}

await mkdir(FILM, { recursive: true });
composeResults({ results: RESULTS, out: FILM });
const film = join(OUT, `${ID}.json`);
await writeFile(film, JSON.stringify({ lang: 'en', parts: recorded.map((scene) => ({ scene })) }, null, 2));
composeFilm({ film, out: FILM, night: NIGHT });
console.log(`film: ${join(FILM, `${ID}.mp4`)}`);

// The script for the voice: each line with its id (the take's file name) and
// where it starts in the film.
const { ALL } = await import('./lines.mjs');
const idOf = new Map(ALL.map((l) => [l.text, l.id]));
const srt = await readFile(join(FILM, `${ID}.srt`), 'utf8');
const script = srt
	.trim()
	.split(/\n\s*\n/)
	.map((b) => b.split('\n'))
	.filter((b) => b.length >= 3)
	.map(([, time, ...text]) => {
		const t = text.join(' ');
		const [from, to] = time.split(' --> ').map((x) => x.slice(3, 8));
		return `[${from}–${to}]  take ${idOf.get(t) ?? '??'}  ${t}`;
	});
await writeFile(join(FILM, `${ID}.script.txt`), `eigenbeleg.eth – Hedera demo film: the lines to speak (record each as video/takes/<id>.m4a)\n\n${script.join('\n\n')}\n`);
console.log(`script: ${join(FILM, `${ID}.script.txt`)}`);
