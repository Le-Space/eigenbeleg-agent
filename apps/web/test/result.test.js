// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { offersEigenbelege } from '../src/result.js';

test('the result offers the Eigenbelege of payments and of a month\'s consumption, not for a statement alone', () => {
	// A payment's Eigenbeleg: positions.
	assert.equal(offersEigenbelege({ eigenbelege: ['EB-2026-001'], positions: 3 }, 'eigenbelege'), true);
	// A month's consumption (Filecoin Pay, Aleph, Akash): one Eigenbeleg in sums, no positions of its own.
	assert.equal(offersEigenbelege({ eigenbelege: ['EB-2026-001'], positions: 0 }, 'beide'), true);
	assert.equal(offersEigenbelege({ eigenbelege: [], positions: 0 }, 'beide'), false);
	assert.equal(offersEigenbelege({ eigenbelege: ['EB-2026-001'], positions: 2 }, 'kontoauszug'), false);
});
