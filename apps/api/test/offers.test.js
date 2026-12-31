// SPDX-License-Identifier: AGPL-3.0-or-later
// The 402's offers of every network, document and route, against what was recorded (fixtures/offers.json):
// whoever pays this API sees the same offers whatever changes underneath. A price, a recipient's network or a
// text that changes on purpose is recorded anew:
//
//   RECORD_OFFERS=1 node --test apps/api/test/offers.test.js
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { test } from 'node:test';

import { recordOffers } from './support/offers.js';

const FIXTURE = new URL('./fixtures/offers.json', import.meta.url);

/** One line per request, so a diff shows which one changed. @param {Record<string, Record<string, unknown>>} recorded */
const written = (recorded) =>
	`{\n${Object.entries(recorded)
		.map(([name, answers]) => `\t${JSON.stringify(name)}: {\n${Object.entries(answers).map(([request, answer]) => `\t\t${JSON.stringify(request)}: ${JSON.stringify(answer)}`).join(',\n')}\n\t}`)
		.join(',\n')}\n}\n`;

test('the offers of every network, document and route are the recorded ones', async () => {
	const now = await recordOffers();
	if (process.env.RECORD_OFFERS === '1') await writeFile(FIXTURE, written(now));
	const recorded = JSON.parse(await readFile(FIXTURE, 'utf8'));
	assert.deepEqual(Object.keys(now), Object.keys(recorded));
	for (const [name, answers] of Object.entries(recorded)) {
		assert.deepEqual(Object.keys(now[name]), Object.keys(answers), name);
		for (const [request, answer] of Object.entries(answers)) {
			assert.equal(answer.status, 402, `${name}: ${request}`);
			assert.deepEqual(now[name][request], answer, `${name}: ${request}`);
		}
	}
});
