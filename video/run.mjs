// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The film's real run: the buyer agent pays eigenbeleg.eth 1 HBAR on Hedera
// testnet, starting from the ENS name alone, and its output is kept line by
// line with timestamps (out/run/transcript.json) for the terminal scene to
// replay. Each run is a real payment: run it once.
//
//   node video/run.mjs --day 2026-12-05
//
// The buyer's account and key come from the repository's .env, read by the
// agent itself (AGENT_HEDERA_ACCOUNT_ID, AGENT_HEDERA_KEY, AGENT_HEDERA_ASSET=hbar);
// nothing here reads or prints them. Lines that look like keys are dropped.

import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

const { values: v } = parseArgs({
	options: {
		ens: { type: 'string', default: 'eigenbeleg.eth' },
		address: { type: 'string', default: '0.0.11728050' },
		day: { type: 'string' }
	}
});
if (!/^\d{4}-\d{2}-\d{2}$/.test(v.day ?? '')) throw new Error('--day YYYY-MM-DD (a finished UTC day)');

const REPO = resolve(import.meta.dirname, '..');
const RUN = join(import.meta.dirname, 'out', 'run');
const PAYER = { name: 'Wolkenfabrik Hosting GmbH', postal: 'Musterstraße 1, 12345 Beispielstadt' };
const SECRET = /ed25519:|secp256k1:|302e0201|3030020100|0x[0-9a-f]{64}\b|\b[0-9a-f]{64}\b/i;

const args = ['--ens', v.ens, '--chain', 'hedera', '--network', 'testnet', '--address', v.address, '--from', v.day, '--to', v.day, '--document', 'kontoauszug', '--document-language', 'en', '--name', PAYER.name, '--postal', PAYER.postal, '--out', 'video/out/run'];

await mkdir(RUN, { recursive: true });
const t0 = Date.now();
const lines = [];
const child = spawn('node', ['apps/agent/src/cli.js', ...args], { cwd: REPO, env: { ...process.env, AGENT_HEDERA_ASSET: 'hbar' } });
for (const [stream, name] of [[child.stdout, 'out'], [child.stderr, 'err']]) {
	let buf = '';
	stream.on('data', (d) => {
		buf += d;
		let i;
		while ((i = buf.indexOf('\n')) >= 0) {
			const line = buf.slice(0, i);
			buf = buf.slice(i + 1);
			if (SECRET.test(line)) continue;
			lines.push({ t: Date.now() - t0, line, stream: name });
			console.log(line);
		}
	});
}
const code = await new Promise((r) => child.on('exit', r));
await writeFile(join(RUN, 'transcript.json'), JSON.stringify({ command: `npm run agent -- ${args.map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(' ').replace('--out video/out/run', '').trim()}`, code, lines }, null, 2));
console.log(`exit ${code}; ${lines.length} lines → ${join(RUN, 'transcript.json')}`);
