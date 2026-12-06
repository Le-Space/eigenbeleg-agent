// SPDX-License-Identifier: AGPL-3.0-or-later
// The narrator, in the shape video-kit's scenes take ({ provider, prepare }).
//
//   DEMO_VOICE=takes  the builder's own voice: takes/<id>.m4a (or .wav, .aiff,
//                     .mp3), one file per line of lines.mjs. Silence at both
//                     ends is cut off; the scene waits for each take. A line
//                     without a take is held for its reading time, silent.
//   DEMO_VOICE=say    macOS's voice, for timing only (video-kit's voice.js).
//   DEMO_VOICE=none   silence; each line is held for its reading time.
//
// The ETHGlobal rules forbid text-to-speech in the submitted film: the final
// cut is `takes` or `none` with Nico speaking over it.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { ALL } from './lines.mjs';

const KIT = process.env.VIDEO_KIT;
const { createVoice, durationMs } = await import(join(KIT, 'src/voice.js'));

const TAKES = join(import.meta.dirname, 'takes');
const TRIMMED = join(import.meta.dirname, 'out', 'takes');

/** Reading time of a line without a voice: about 2.7 words a second. */
export const readingMs = (text) => Math.round(400 + (text.split(/\s+/).length / 2.7) * 1000);

function take(id) {
	for (const ext of ['m4a', 'wav', 'aiff', 'mp3']) {
		const src = join(TAKES, `${id}.${ext}`);
		if (!existsSync(src)) continue;
		mkdirSync(TRIMMED, { recursive: true });
		const out = join(TRIMMED, `${id}.m4a`);
		// Cut the silence before the first word and after the last one.
		const trim = 'silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.08';
		execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-i', src, '-af', `${trim},areverse,${trim},areverse,loudnorm=I=-16:TP=-1.5`, '-ar', '48000', '-ac', '1', '-c:a', 'aac', '-b:a', '160k', out]);
		return { file: out, durationMs: durationMs(out) };
	}
	return null;
}

export function narrator() {
	const kind = process.env.DEMO_VOICE ?? 'none';
	if (kind === 'takes') {
		const byText = new Map(ALL.map((l) => [l.text, l.id]));
		return {
			provider: () => 'takes',
			async prepare(texts) {
				const out = new Map();
				for (const t of texts) {
					const got = take(byText.get(t));
					if (got) out.set(t, got);
					else console.warn(`no take for line ${byText.get(t)}: held silent`);
				}
				return out;
			}
		};
	}
	if (kind !== 'say' && kind !== 'none') throw new Error('DEMO_VOICE=takes | say | none');
	return createVoice({ dir: join(import.meta.dirname, 'out', 'voice') });
}
