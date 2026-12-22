// SPDX-License-Identifier: AGPL-3.0-or-later
// Renders the header of the ENS name (1500×500 PNG) into apps/web/public/social/ens-header.png.
// Run from the repository root after `npm ci` (fonts) and `npm ci --prefix scripts/video`
// (Playwright): node scripts/video/ens-header.mjs

import { chromium } from 'playwright';

const out = new URL('../../apps/web/public/social/ens-header.png', import.meta.url);
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1500, height: 500 }, deviceScaleFactor: 1 });
await page.goto(new URL('ens-header.html', import.meta.url).href);
await page.evaluate(() => document.fonts.ready);
await page.screenshot({ path: out.pathname });
console.log('apps/web/public/social/ens-header.png');
await browser.close();
