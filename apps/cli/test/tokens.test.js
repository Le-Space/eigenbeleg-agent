// SPDX-License-Identifier: AGPL-3.0-or-later
// --token 0x… (#93): a contract of a token the address only received becomes the request's `tokens`
// field, as --job takes it; the pipeline checks it, so a chain that takes none stops the command line
// before anything is read. Every contract and address here is made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { fakeAddress } from '@le-space/chains/testing/solana';

const run = promisify(execFile);
const CLI = fileURLToPath(new URL('../src/cli.js', import.meta.url));
const TOKEN = '0x00000000000000000000000000000000000000aa';

test('the command line lists --token', async () => {
	const { stdout } = await run(process.execPath, [CLI, '--help']);
	assert.match(stdout, /--token 0x… \(Ethereum and Base: a token contract; Solana: a mint; repeatable, up to 50\)/);
});

test('--token reaches the pipeline: a chain that takes no token contracts refuses it before reading', async () => {
	await assert.rejects(
		run(process.execPath, [CLI, '--chain', 'near', '--address', 'wolkenfabrik.near', '--month', '2026-10', '--document', 'kontoauszug', '--preview', '--token', TOKEN]),
		(/** @type {any} */ e) => e.code === 1 && /Error: tokens: near takes no token contracts/.test(e.stderr)
	);
	await assert.rejects(
		run(process.execPath, [CLI, '--chain', 'solana', '--address', fakeAddress('a wallet'), '--month', '2026-10', '--document', 'kontoauszug', '--preview', '--token', 'not a mint']),
		(/** @type {any} */ e) => e.code === 1 && /Error: tokens: a contract is /.test(e.stderr)
	);
});

test('--token with --job replaces the job\'s own tokens', async () => {
	const dir = await mkdtemp(join(tmpdir(), 'eb-tokens-'));
	const job = join(dir, 'job.json');
	await writeFile(job, JSON.stringify({ chain: 'near', network: 'mainnet', addresses: ['wolkenfabrik.near'], period: { month: '2026-10' }, document: 'kontoauszug' }));
	await assert.rejects(
		run(process.execPath, [CLI, '--job', job, '--preview', '--token', TOKEN]),
		(/** @type {any} */ e) => e.code === 1 && /Error: tokens: near takes no token contracts/.test(e.stderr)
	);
});
