// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Eigenbeleg's side of the chain films: the title cards in Le Space's brand
// (the signet the page uses as its favicon, the wordmark "LE SPACE eigenbeleg",
// Belege's night palette and the typeface Sora) and the narrator per language
// (ElevenLabs: George in English, Marc Philipp in German).

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const KIT = process.env.VIDEO_KIT;
if (!KIT || !existsSync(join(KIT, 'src/scene.js'))) throw new Error('VIDEO_KIT=<belege>/packages/video-kit (with its node_modules: pnpm install in belege)');
const { createCards } = await import(join(KIT, 'src/card.js'));
const { qrSvg } = await import(join(KIT, 'src/qr.js'));
const { createVoice } = await import(join(KIT, 'src/voice.js'));

export const NIGHT = '#0b0e15';
export const SITE = 'https://eigenbeleg.le-space.de';

/** ElevenLabs voices per language: George (calm, British) and Marc Philipp (warm, clear German). */
export const VOICES = { en: 'JBFqnCBsd6RMkjVDRZzb', de: 'HzBCRGsOskP44taMg2CT' };

/**
 * The narrator of one language. Lines are kept under their hash in out/voice/
 * (not in git), so a film re-recorded with the same words costs nothing.
 * DEMO_VOICE=say (macOS's voice) or none (silence) for a dry run.
 * @param {'de' | 'en'} lang
 */
export function narrator(lang) {
	return createVoice({
		dir: join(import.meta.dirname, 'out', 'voice', lang),
		voiceId: VOICES[lang],
		// "Eigenbeleg" in an English voice: its German sound.
		pronounce: lang === 'en' ? { Eigenbeleg: '/ˈaɪ̯ɡn̩bəˌleːk/' } : {}
	});
}

// The signet (coin and receipt), as in Belege's films; the coin draws itself, the receipt settles in.
const SIGNET = `<svg class="mark " viewBox="0 0 100 100" aria-hidden="true">
  <circle class="coin" cx="36" cy="38" r="27" fill="none" stroke-width="17" pathLength="100" transform="rotate(-90 36 38)"/>
  <path class="receipt" fill-rule="evenodd" d="M43 47 h50 a9 9 0 0 1 9 9 v37 a9 9 0 0 1 -9 9 h-50 a9 9 0 0 1 -9 -9 v-37 a9 9 0 0 1 9 -9 z M58 60 h20 a6 6 0 0 1 6 6 v17 a6 6 0 0 1 -6 6 h-20 a6 6 0 0 1 -6 -6 v-17 a6 6 0 0 1 6 -6 z"/>
</svg>`;

// Sora from Belege's film brand, beside the kit in the same checkout; else the system's sans.
const SORA = join(KIT, '..', '..', 'app', 'e2e-video', 'brand', 'sora-latin-wght-normal.woff2');
const font = existsSync(SORA) ? { family: 'Sora', src: `data:font/woff2;base64,${readFileSync(SORA).toString('base64')}` } : null;

/**
 * The cards of one film: the closing card shows the chain's link and its QR.
 * @param {string} link e.g. https://eigenbeleg.le-space.de/ui/?lang=en&chain=filecoin-pay
 */
export function cardsFor(link) {
	let qr = null;
	return createCards({
		name: 'Le Space Eigenbeleg',
		introTitle: 'eigenbeleg',
		mark: () => SIGNET,
		words: `<span class="words" aria-hidden="true"><span class="prefix">LE SPACE</span><span class="name">eigenbeleg</span></span>`,
		css: `.coin { stroke: var(--accent); stroke-linecap: round; stroke-dasharray: 100; stroke-dashoffset: 100; }
.receipt { fill: var(--snow); opacity: 0; transform: translateY(6px); }
.go .coin { animation: draw 900ms cubic-bezier(.2,.7,.2,1) 200ms forwards; }
.go .receipt { animation: settle 600ms cubic-bezier(.2,.7,.2,1) 800ms forwards; }
@keyframes draw { to { stroke-dashoffset: 0; } }
@keyframes settle { to { opacity: 1; transform: none; } }
.outro .url { font-size: 34px; }
`,
		stillCss: '.scene .coin{stroke-dashoffset:0;animation:none}.scene .receipt{opacity:1;transform:none;animation:none}',
		palette: { night: NIGHT, panel: '#161b26', snow: '#f4f6fb', muted: '#8a94a6', accent: '#ffc43d', accent2: '#b7a6ff', ink: '#0f1b2d', line: '#2a3140' },
		font,
		site: link.replace(/^https:\/\//, ''),
		get qr() {
			return (qr ??= qrSvg(link, { ink: '#0f1b2d' }));
		},
		texts: {
			en: { tagline: 'Receipts for blockchain payments', introSay: null, scene: 'Scene', facts: ['free, in your browser', 'open source, AGPL-3.0', 'pilot: your tax adviser decides'], outroSay: null, scan: 'Scan to open the link' },
			de: { tagline: 'Eigenbelege für Blockchain-Zahlungen', introSay: null, scene: 'Szene', facts: ['kostenlos, im Browser', 'Open Source, AGPL-3.0', 'Pilot: Ihre Steuerberatung entscheidet'], outroSay: null, scan: 'Scannen und den Link öffnen' }
		}
	});
}
