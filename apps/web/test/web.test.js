// SPDX-License-Identifier: AGPL-3.0-or-later
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import { parseRequest } from '@eigenbeleg/pipeline';
import { samplePng } from '@le-space/pdf/testing/sample-images';
import { fileName, isNearblocksKey, keptAddresses, listKey, rememberAccounts, rememberKey, rememberNearblocksKey, rememberedAccounts, rememberedKey, rememberedNearblocksKey, rememberedPayer, rememberPayer, requestBody, splitAddresses, bytesToText, textToBytes } from '../src/request.js';

/** @type {import('../src/request.js').FormValues} */
const form = {
	chain: 'near',
	network: 'testnet',
	addresses: 'wolkenfabrik.testnet\n wolkenfabrik.testnet, lager.testnet',
	periodMode: 'month',
	month: '2026-10',
	from: '',
	to: '',
	name: ' Wolkenfabrik Hosting GmbH ',
	postal: 'Musterstraße 1\n12345 Beispielstadt',
	number: 'EB-2026-007',
	statementNumber: 'KA-2026-10',
	includeKinds: ['fee', 'storage'],
	document: 'beide'
};

test('the form becomes the request the pipeline checks, as the API would', () => {
	assert.deepEqual(splitAddresses(form.addresses), ['wolkenfabrik.testnet', 'lager.testnet']);
	const body = requestBody(form);
	assert.deepEqual(body.period, { month: '2026-10' });
	assert.equal(body.format, 'json');
	assert.deepEqual(body.payer, { name: 'Wolkenfabrik Hosting GmbH', address: 'Musterstraße 1\n12345 Beispielstadt' });
	assert.deepEqual(requestBody({ ...form, periodMode: 'range', from: '2026-10-01', to: '2026-10-15' }).period, { from: '2026-10-01', to: '2026-10-15' });
	const req = parseRequest(body, { today: '2026-11-06' });
	assert.equal(req.document, 'beide');
	assert.deepEqual(req.addresses, ['wolkenfabrik.testnet', 'lager.testnet']);
	assert.equal(req.number, 'EB-2026-007');
	// The statement's diagram: on unless the form's box is unticked.
	assert.equal(req.chart, true);
	assert.equal(parseRequest(requestBody({ ...form, chart: false }), { today: '2026-11-06' }).chart, false);
	// The documents' currency: EUR unless the dropdown says another; EUR is not even written into the body.
	assert.equal(req.currency, 'EUR');
	assert.ok(!('currency' in requestBody({ ...form, currency: 'EUR' })));
	assert.equal(parseRequest(requestBody({ ...form, currency: 'CHF' }), { today: '2026-11-06' }).currency, 'CHF');
	assert.equal(fileName('EB-2026/007 ä'), 'EB-2026_007__');
});

test('the issuer’s own logo goes into the request as its bytes, and is kept only with the payer', () => {
	assert.ok(!('issuerLogo' in requestBody(form)));
	const req = parseRequest(requestBody({ ...form, issuerLogo: samplePng() }), { today: '2026-11-06' });
	assert.deepEqual(req.issuerLogo, samplePng());
	assert.deepEqual(textToBytes(bytesToText(samplePng())), samplePng());
	const large = Uint8Array.from({ length: 200_000 }, (_, i) => i % 251);
	assert.deepEqual(textToBytes(bytesToText(large)), large);
	assert.equal(textToBytes('not base64!'), null);

	const store = new Map();
	globalThis.localStorage = /** @type {any} */ ({ getItem: (/** @type {string} */ k) => store.get(k) ?? null, setItem: (/** @type {string} */ k, /** @type {string} */ v) => store.set(k, v), removeItem: (/** @type {string} */ k) => store.delete(k) });
	try {
		const payer = { name: 'Wolkenfabrik Hosting GmbH', postal: 'Musterstraße 1\n12345 Beispielstadt' };
		assert.equal(rememberPayer(payer), true);
		assert.deepEqual(rememberedPayer(), { ...payer, logo: null });
		rememberPayer({ ...payer, logo: samplePng() });
		assert.deepEqual(rememberedPayer(), { ...payer, logo: samplePng() });
		assert.deepEqual([...store.keys()], ['payer'], 'one entry: the logo is forgotten with the payer');
		rememberPayer(null);
		assert.equal(store.size, 0);
		// A full or blocked storage keeps nothing, and says so.
		globalThis.localStorage = /** @type {any} */ ({ setItem: () => { throw new Error('quota'); } });
		assert.equal(rememberPayer({ ...payer, logo: samplePng() }), false);
	} finally {
		delete (/** @type {any} */ (globalThis).localStorage);
	}
});

test('chain, network and addresses are kept only while their "remember" is ticked', () => {
	const store = new Map();
	globalThis.localStorage = /** @type {any} */ ({ getItem: (/** @type {string} */ k) => store.get(k) ?? null, setItem: (/** @type {string} */ k, /** @type {string} */ v) => store.set(k, v), removeItem: (/** @type {string} */ k) => store.delete(k) });
	try {
		assert.equal(rememberedAccounts(), null);
		rememberAccounts({ chain: 'near', network: 'testnet', addresses: 'wolkenfabrik.testnet' });
		assert.deepEqual(rememberedAccounts(), { chain: 'near', network: 'testnet', lists: { 'near/testnet': 'wolkenfabrik.testnet' } });
		assert.deepEqual([...store.keys()], ['accounts']);
		rememberAccounts(null);
		assert.equal(rememberedAccounts(), null);
		assert.equal(store.size, 0);
		// The person's own Alchemy key (#25): kept only while ticked, and only when it looks like a key.
		rememberKey('not a key!');
		assert.equal(rememberedKey(), null);
		assert.equal(store.size, 0);
		rememberKey('abc123_-ABC');
		assert.equal(rememberedKey(), 'abc123_-ABC');
		assert.deepEqual([...store.keys()], ['alchemyKey']);
		rememberKey(null);
		assert.equal(rememberedKey(), null);
		assert.equal(store.size, 0);
		// The person's own NearBlocks key (#5): the same.
		assert.ok(!isNearblocksKey('has space') && !isNearblocksKey('short') && isNearblocksKey('nb_key-0123.4567'));
		rememberNearblocksKey('nb_key-0123.4567');
		assert.deepEqual([...store.keys()], ['nearblocksKey']);
		assert.equal(rememberedNearblocksKey(), 'nb_key-0123.4567');
		rememberNearblocksKey(null);
		assert.equal(store.size, 0);
	} finally {
		delete (/** @type {any} */ (globalThis)).localStorage;
	}
});

test('one address list per chain and network (#115): kept side by side, the old single list migrated, unticking forgets all', () => {
	const store = new Map();
	globalThis.localStorage = /** @type {any} */ ({ getItem: (/** @type {string} */ k) => store.get(k) ?? null, setItem: (/** @type {string} */ k, /** @type {string} */ v) => store.set(k, v), removeItem: (/** @type {string} */ k) => store.delete(k) });
	// Made-up addresses only.
	const eth = '0x1111111111111111111111111111111111111111';
	const fil = 'f1abcdefghijklmnopqrstuvwxyz0123456789ab';
	try {
		// An earlier version kept one list: it becomes the list of the chain and network it was saved with.
		store.set('accounts', JSON.stringify({ chain: 'ethereum', network: 'mainnet', addresses: eth }));
		const migrated = rememberedAccounts();
		assert.deepEqual(migrated, { chain: 'ethereum', network: 'mainnet', lists: { 'ethereum/mainnet': eth } });
		assert.equal(keptAddresses(migrated, 'ethereum', 'mainnet'), eth);
		assert.equal(keptAddresses(migrated, 'filecoin', 'mainnet'), '', 'Filecoin does not get the Ethereum addresses');
		// Another chain's list goes beside it; the last chosen chain and network are what comes back.
		rememberAccounts({ chain: 'filecoin', network: 'mainnet', addresses: ` ${fil}\n` });
		const both = rememberedAccounts();
		assert.deepEqual(both, { chain: 'filecoin', network: 'mainnet', lists: { 'ethereum/mainnet': eth, 'filecoin/mainnet': fil } });
		assert.equal(keptAddresses(both, 'ethereum', 'mainnet'), eth);
		// Networks have lists of their own.
		rememberAccounts({ chain: 'filecoin', network: 'calibration', addresses: 't1madeupaddress' });
		assert.equal(keptAddresses(rememberedAccounts(), 'filecoin', 'mainnet'), fil);
		assert.equal(keptAddresses(rememberedAccounts(), 'filecoin', 'calibration'), 't1madeupaddress');
		assert.equal(listKey('filecoin', 'calibration'), 'filecoin/calibration');
		// An emptied list is dropped, the others stay.
		rememberAccounts({ chain: 'filecoin', network: 'calibration', addresses: '  ' });
		assert.deepEqual(Object.keys(/** @type {any} */ (rememberedAccounts()).lists).sort(), ['ethereum/mainnet', 'filecoin/mainnet']);
		// Whatever else the storage holds is not taken as a list.
		store.set('accounts', JSON.stringify({ chain: 'near', network: 'mainnet', lists: { 'near/mainnet': 'a.near', bad: 'x', 'near/testnet': 7 } }));
		assert.deepEqual(/** @type {any} */ (rememberedAccounts()).lists, { 'near/mainnet': 'a.near' });
		// Unticking "remember" forgets every chain's list, not only the one on screen.
		rememberAccounts(null);
		assert.equal(rememberedAccounts(), null);
		assert.equal(store.size, 0);
	} finally {
		delete (/** @type {any} */ (globalThis)).localStorage;
	}
});

test('the page swaps the address list with the chain and network, and opens the Alchemy key for Ethereum and Base (#115)', async () => {
	const main = await readFile(new URL('../src/main.js', import.meta.url), 'utf8');
	// A chain or network change swaps the list in, only while "remember" is ticked.
	assert.match(main, /chainSel\.addEventListener\('change', fillNetworks\)/);
	assert.match(main, /networkSel\.addEventListener\('change', swapAddresses\)/);
	assert.match(main, /if \(!rememberAcc\.checked \|\| !was\.chain\) return;/);
	// Unticking forgets them all.
	assert.match(main, /rememberAccounts\(rememberAcc\.checked \? \{[^}]*\} : null\)/);
	// Ethereum and Base are never disabled; choosing one opens the key's field.
	assert.doesNotMatch(main, /o\.disabled/);
	assert.match(main, /if \(b\?\.needs\) \/\*\* @type \{HTMLDetailsElement\} \*\/ \(\$\('keys'\)\)\.open = true;/);
	const { TEXTS } = await import('../src/i18n.js');
	for (const l of /** @type {const} */ (['de', 'en'])) {
		assert.doesNotMatch(TEXTS[l].keyNote, /ausgegraut|greyed out/, l);
		assert.match(TEXTS[l].keyNote, /Alchemy/, l);
		assert.match(TEXTS[l].rememberAccountsNote, /alle|every/, l);
	}
	const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
	assert.match(html, /<details class="more" id="keys">/);
	assert.match(html, /data-i18n="rememberAccountsNote"/);
});

test('the page has no wallet, no payment and no call to an API of ours', async () => {
	const src = (await Promise.all(['../src/main.js', '../src/request.js', '../src/pwa.js', '../index.html'].map((f) => readFile(new URL(f, import.meta.url), 'utf8')))).join('\n');
	assert.doesNotMatch(src, /near-connect|@x402|PAYMENT-|\/eigenbeleg\/preview|fetch\(['"`]\//);
	// The only key on the page is the person's own Alchemy key (#25): never in the request body, kept
	// only under its own "remember", and the CSP lets the page reach Alchemy for it.
	const { requestBody: body } = await import('../src/request.js');
	assert.ok(!('alchemyKey' in body(form)) && !('nearblocksKey' in body(form)) && !/lchemy|earblocks/.test(JSON.stringify(body(form))));
	const config = await readFile(new URL('../vite.config.js', import.meta.url), 'utf8');
	assert.match(config, /keyedSources\(\)\.map/);
	assert.match(src, /blocksFor\(\{ alchemyKey: key, local: true \}\)/);
	// Monero's export (#148) is read from the chosen file into the request for this run only: never in the form's
	// request body, never kept (no storage call names it).
	assert.ok(!('histories' in body(form)));
	assert.match(src, /histories = \{ \[addresses\[0\]\]: await file\.text\(\) \}/);
	assert.doesNotMatch(src, /localStorage[^\n]*histor/i);
	// Without a key the keyless blocks are what the page serves; the keyed ones can be chosen and ask for the key.
	const { describeBlocks } = await import('@eigenbeleg/pipeline/blocks');
	assert.ok(describeBlocks().length > 0 && !describeBlocks().some((b) => b.needs), 'the keyless blocks need no key');
	// The pipeline modules that load with the page never import the keyed ones; keyed.js is the page's own import.
	for (const m of ['blocks', 'request', 'generate', 'sources', 'rates']) {
		const code = await readFile(new URL(`../../../packages/pipeline/src/${m}.js`, import.meta.url), 'utf8');
		assert.doesNotMatch(code, /^import .*(keyed\.js|readers\/evm\.js|chains\/alchemy)/m, `pipeline/src/${m}.js`);
	}
	const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
	// uqr only draws the donate dialog's QR codes, in the browser; it connects to nothing.
	assert.deepEqual(Object.keys(pkg.dependencies).sort(), ['@eigenbeleg/pipeline', '@fontsource-variable/sora', '@fontsource/ibm-plex-mono', 'uqr']);
});

test('German and English have the same texts and placeholders; German is the default', async () => {
	const { TEXTS, t, setLang, lang, detectLang } = await import('../src/i18n.js');
	const vars = (/** @type {string} */ s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
	assert.deepEqual(Object.keys(TEXTS.en).sort(), Object.keys(TEXTS.de).sort());
	for (const k of Object.keys(TEXTS.de)) assert.equal(vars(TEXTS.en[/** @type {keyof typeof TEXTS.en} */ (k)]), vars(TEXTS.de[/** @type {keyof typeof TEXTS.de} */ (k)]), k);
	assert.equal(lang(), 'de');
	assert.equal(t('sumPeriodValue', { from: '2026-10-01', to: '2026-10-31' }), '2026-10-01 bis 2026-10-31');
	setLang('en');
	try {
		assert.equal(t('btnCreate'), 'Read and create');
	} finally {
		setLang('de');
	}
	// Without a language in the address or a saved choice: German, whatever the browser's language
	// (a crawler renders /ui/ with an English browser; seo.js).
	assert.equal(detectLang(), 'de');
	// Every data-i18n key in the page has a text.
	const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
	for (const m of html.matchAll(/data-i18n="(\w+)"/g)) assert.ok(m[1] in TEXTS.de, m[1]);
	// The terms of business and the privacy policy are in the markup in both languages; the Impressum is le-space.de's.
	assert.deepEqual([...html.matchAll(/data-lang="(\w+)"/g)].map((m) => m[1]), ['de', 'en', 'de', 'en', 'de', 'en', 'de', 'en']);
	assert.match(html, /href="https:\/\/le-space\.de\/#impressum"/);
});

test('the footer names the version, the commit and its instant, in the reader\'s terms', async () => {
	const { buildStamp } = await import('../build-info.js');
	const { localStamp, parseBuild, utcStamp } = await import('../src/build.js');
	// From git or from SOURCE_COMMIT: a commit and its instant, else nothing (the build clock never).
	assert.deepEqual(buildStamp({ commit: 'ABCDEF0123456789ABCDEF0123456789ABCDEF01', date: '2026-11-13T10:15:00+01:00', version: '0.1.0' }), { release: 'v0.1.0', commit: 'abcdef0123456789abcdef0123456789abcdef01', date: '2026-11-13T09:15:00.000Z' });
	assert.deepEqual(buildStamp({ commit: '', date: '2026-11-13T10:15:00+01:00', version: '0.1.0' }), { release: 'v0.1.0', commit: '', date: '' });
	assert.deepEqual(buildStamp({ commit: 'abcdef0', date: 'yesterday' }), { release: '', commit: '', date: '' });
	// The page: the placeholders are filled by the build; unfilled ones hide the stamp.
	assert.equal(parseBuild({ release: '__BUILD_RELEASE__', commit: '__BUILD_COMMIT__', date: '__BUILD_DATE__' }), null);
	const build = parseBuild({ release: 'v0.1.0', commit: 'abcdef0123456789abcdef0123456789abcdef01', date: '2026-11-13T09:15:00.000Z' });
	assert.ok(build);
	assert.equal(build.short, 'abcdef0');
	assert.equal(utcStamp(build.when), '2026-11-13 09:15 UTC');
	assert.equal(localStamp(build.when, 'de-DE', 'Europe/Berlin'), '13.11.2026, 10:15 MEZ');
	assert.equal(localStamp(build.when, 'en-US', 'America/New_York'), '11/13/2026, 04:15 AM EST');
	const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
	assert.match(html, /id="build" data-release="__BUILD_RELEASE__" data-commit="__BUILD_COMMIT__" data-date="__BUILD_DATE__"/);
	const config = await readFile(new URL('../vite.config.js', import.meta.url), 'utf8');
	for (const m of ['__BUILD_RELEASE__', '__BUILD_COMMIT__', '__BUILD_DATE__']) assert.ok(config.includes(`'${m}'`), `vite.config.js fills ${m}`);
	// The container build copies no .git: the image workflow hands the commit in.
	const docker = await readFile(new URL('../../../Dockerfile', import.meta.url), 'utf8');
	const image = await readFile(new URL('../../../.github/workflows/image.yml', import.meta.url), 'utf8');
	for (const v of ['SOURCE_COMMIT', 'SOURCE_COMMIT_DATE']) {
		assert.match(docker, new RegExp(`ARG ${v}=`));
		assert.match(image, new RegExp(`${v}=`));
	}
});

test('the service worker keeps the placeholders the build fills with every file to precache', async () => {
	const sw = await readFile(new URL('../public/sw.js', import.meta.url), 'utf8');
	const config = await readFile(new URL('../vite.config.js', import.meta.url), 'utf8');
	for (const marker of ['const PRECACHE = /** @type {string[]} */ ([]);', "const CACHE = 'eigenbeleg-dev';"]) {
		assert.ok(sw.includes(marker), `sw.js: ${marker}`);
		assert.ok(config.includes(marker.replace(/'/g, '"')) || config.includes(marker), `vite.config.js replaces ${marker}`);
	}
	// Never a data source's answer in the cache: only requests to the worker's own scope are handled.
	assert.match(sw, /url\.origin !== scope\.origin/);
});

test('the page shows the published prices and pays on mainnet only', async () => {
	const { TEXTS } = await import('../src/i18n.js');
	const { coinPriceFor, eurGuide, priceFor, timesMonths, usdc } = await import('@eigenbeleg/pipeline/prices');
	assert.equal(TEXTS.de.payNearPrice, `${usdc(priceFor('near:mainnet'), 'de')} (${eurGuide(priceFor('near:mainnet'), 'de')})`);
	assert.equal(TEXTS.en.payEthPrice, `${usdc(priceFor('eip155:1'), 'en')} (${eurGuide(priceFor('eip155:1'), 'en')})`);
	assert.equal(eurGuide('$0.10', 'de'), 'rund 0,09 €');
	assert.equal(eurGuide('$0.10', 'en'), 'about €0.09');
	// Below a cent three decimals, never "0,00 €".
	assert.equal(eurGuide('$0.005', 'de'), 'rund 0,005 €');
	assert.equal(eurGuide('$0.005', 'en'), 'about €0.005');
	assert.equal(usdc('$0.005', 'de'), '0,005 USDC');
	assert.equal(usdc('$0.005', 'en'), '0.005 USDC');
	// The Kontoauszug has its own price; the subscription's year names each document's.
	assert.equal(TEXTS.de.payNearStatement, `${usdc(priceFor('near:mainnet', 'kontoauszug'), 'de')} (${eurGuide(priceFor('near:mainnet', 'kontoauszug'), 'de')})`);
	assert.equal(TEXTS.en.payEthStatement, `${usdc(priceFor('eip155:1', 'kontoauszug'), 'en')} (${eurGuide(priceFor('eip155:1', 'kontoauszug'), 'en')})`);
	for (const d of /** @type {const} */ (['eigenbelege', 'kontoauszug', 'beide'])) assert.ok(TEXTS.de.subscriptionNote.includes(usdc(timesMonths(priceFor('near:mainnet', d)), 'de')), d);
	assert.ok(TEXTS.de.payNote.includes(usdc(priceFor('near:mainnet', 'beide'), 'de')));
	// The example asks for both documents, so its ceiling is their sum.
	assert.ok(TEXTS.en.prompt.includes(`Pay at most ${usdc(priceFor('near:mainnet', 'beide'), 'en')}.`));
	// DOI on Doichain, at its published price, only where the API offers it (PAY_DOI=on): the parts that say so
	// are [data-pay-doi] and hidden in the build; the API unhides them (apps/api/src/app.js, mountUi).
	assert.equal(TEXTS.de.payDoiPrice, `${String(coinPriceFor('doichain')).replace('.', ',')} DOI`);
	assert.equal(TEXTS.en.payDoiPrice, `${coinPriceFor('doichain')} DOI`);
	assert.equal(TEXTS.de.payDoiStatement, `${coinPriceFor('doichain', 'kontoauszug')} DOI`);
	for (const lang of /** @type {const} */ (['de', 'en'])) {
		assert.match(TEXTS[lang].agentsDoi, /DOI auf Doichain|DOI on Doichain/, lang);
		for (const key of ['agentsText', 'payNote', 'subscriptionNote']) assert.doesNotMatch(String(TEXTS[lang][/** @type {keyof typeof TEXTS.de} */ (key)]), /DOI/, `${lang}.${key}`);
	}
	// index.html's German text (what shows before the script runs) is the same as TEXTS.de.
	const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
	// Every element that says DOI can be paid with is hidden until the API shows it.
	const doiParts = [...html.matchAll(/<(\w+)([^>]*)data-pay-doi([^>]*)>/g)];
	assert.equal(doiParts.length, 2, 'the line in agentsText and the row of the table');
	for (const m of doiParts) assert.match(m[0], / data-pay-doi hidden/);
	assert.match(html, /<tr data-pay-doi hidden><td>Doichain/);
	// USDFC on Filecoin (#166): the badge beside the chain and the row of the table, hidden until the API takes it.
	const usdfcParts = [...html.matchAll(/<(\w+)([^>]*)data-pay-usdfc([^>]*)>/g)];
	assert.equal(usdfcParts.length, 2, 'the badge and the row of the table');
	for (const m of usdfcParts) assert.match(m[0], / data-pay-usdfc hidden/);
	assert.equal(TEXTS.de.payUsdfcPrice, `${usdc(priceFor('eip155:314'), 'de').replace('USDC', 'USDFC')} (${eurGuide(priceFor('eip155:314'), 'de')})`);
	const unescape = (/** @type {string} */ s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
	for (const key of ['payNearPrice', 'payBasePrice', 'payEthPrice', 'payDoiPrice', 'payDoiHow', 'payUsdfcPrice', 'payUsdfcStatement', 'payUsdfcHow', 'usdfcBadge', 'usdfcBadgeLink', 'payNote', 'businessOnly', 'subscriptionNote', 'agentsPrompt', 'prompt', 'agentsText', 'agentsDoi']) {
		const m = new RegExp(`data-i18n="${key}">([^<]*)<`).exec(html);
		assert.ok(m, key);
		assert.equal(unescape(m[1]), TEXTS.de[/** @type {keyof typeof TEXTS.de} */ (key)], key);
	}
	// No payment on a testnet is offered or suggested on the page.
	for (const lang of /** @type {const} */ (['de', 'en'])) {
		for (const key of ['payNote', 'agentsPrompt', 'prompt', 'agentsText', 'subscriptionNote']) {
			assert.doesNotMatch(String(TEXTS[lang][/** @type {keyof typeof TEXTS.de} */ (key)]), /testnet/i, `${lang}.${key}`);
		}
	}
});

test('the paid API is for businesses only; the terms are on the page in both languages and say so', async () => {
	const { TEXTS } = await import('../src/i18n.js');
	const { VAT } = await import('@eigenbeleg/pipeline/prices');
	const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
	const terms = html.slice(html.indexOf('<details id="agb"'), html.indexOf('</details>', html.indexOf('<details id="agb"')));
	assert.ok(terms.length > 1000, 'the terms are in the page');
	const [de, en] = terms.split('<div data-lang="en" hidden>');
	assert.match(de, /ausschließlich an Unternehmer im Sinne von § 14 BGB/);
	assert.match(de, /Ein Widerrufsrecht für Verbraucher besteht daher nicht/);
	assert.match(de, new RegExp(`${VAT} % Umsatzsteuer`));
	assert.match(en, /exclusively to businesses within the meaning of § 14 BGB/);
	assert.match(en, new RegExp(`${VAT}% German VAT`));
	assert.match(en, /German version is binding/);
	assert.match(html, /<a href="#agb" data-i18n="navTerms">/);
	assert.match(TEXTS.de.businessOnly, /nur für Unternehmer/);
	assert.match(TEXTS.de.payNote, new RegExp(`inkl. ${VAT} % USt`));
	assert.match(TEXTS.en.payNote, new RegExp(`${VAT}% German VAT`));
	// Section 6 of the privacy policy names every payment network, not NEAR alone.
	assert.match(html, /auf der gewählten Blockchain \(NEAR, Base, Ethereum, Filecoin oder Hedera\)/);
	assert.match(html, /Hedera-Journal geführt wird, steht dort je Zahlung Transaktion, Asset und Betrag, nie das zahlende Konto/);
	assert.match(html, /on the chosen blockchain \(NEAR, Base, Ethereum, Filecoin or Hedera\)/);
});

test('help and support: the addresses, what to send, never a secret, and the private way for weaknesses, in both languages', async () => {
	const { TEXTS } = await import('../src/i18n.js');
	const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
	const start = html.indexOf('<details id="hilfe" class="fold">');
	assert.ok(start > 0, 'folded, like the other parts of the start page');
	const end = html.indexOf('</details>', start);
	const help = html.slice(start, end);
	// The warning is the one sentence said without a click: it stands after the folded part.
	const shown = html.slice(end, html.indexOf('</section>', end));
	assert.doesNotMatch(help, /class="warn"/);
	const [de, en] = help.split('<div data-lang="en" hidden>');
	for (const part of [de, en]) {
		assert.match(part, /href="mailto:eigenbeleg@le-space\.de"/);
		assert.match(part, /href="mailto:support@le-space\.de"/);
		// The repository is public: the way to report is the mail, never GitHub; the policy is the page /security.
		assert.doesNotMatch(part, /github\.com\/Le-Space\/eigenbeleg-agent\/(security|blob)/);
		assert.match(part, /href="\/security(#en)?"/);
		assert.match(part, /href="mailto:security@le-space\.de"/);
		assert.match(part, /90/);
		// No answer time is promised.
		assert.doesNotMatch(part, /\b(Stunden|Werktag|hours|business day|within)\b/i);
	}
	assert.match(shown, /<p class="warn" data-lang="de"><strong>Le Space fragt nie nach Seed-Phrase, Passkey, privatem Schlüssel oder Token/);
	assert.match(shown, /<p class="warn" data-lang="en" hidden><strong>Le Space never asks for a seed phrase, a passkey, a private key or a token/);
	assert.match(de, /Bitte nicht mitschicken: Belege/);
	assert.match(en, /Please do not send: documents/);
	assert.equal((html.match(/href="#hilfe" data-i18n="navHelp"/g) ?? []).length, 2, 'in the jump bar and the footer');
	assert.equal(TEXTS.de.hHelp, 'Hilfe & Support');
	assert.equal(TEXTS.en.hHelp, 'Help & support');
	const { SECURITY_HTML } = await import('../../api/src/security-page.js');
	const [sde, sen] = SECURITY_HTML.split('<article id="en" lang="en">');
	for (const h of ['Eine Sicherheitslücke melden', 'Coordinated Disclosure', 'Guter Glaube', 'Regeln', 'Geltungsbereich', 'Kein Bounty']) assert.ok(sde.includes(`<h2>${h}</h2>`), h);
	for (const h of ['Reporting a weakness', 'Coordinated disclosure', 'Good faith', 'Rules', 'Scope', 'No bounty']) assert.ok(sen.includes(`<h2>${h}</h2>`), h);
	assert.match(sde, /kein rechtlicher Verzicht/);
	assert.match(sen, /it is not a legal waiver/);
	assert.doesNotMatch(sde, /Entwurf, noch nicht anwaltlich geprüft|Safe Harbor/);
	assert.doesNotMatch(sen, /Draft, not yet reviewed by our lawyer|Safe harbor/);
	for (const part of [sde, sen]) {
		assert.match(part, /href="mailto:security@le-space\.de"/);
		assert.match(part, /90/);
		assert.doesNotMatch(part, /github\.com/, 'no link to GitHub: a report goes by mail, never into the public repository');
	}
	assert.match(sde, /Kein Denial of Service/);
	assert.match(sde, /Kein Social Engineering/);
	assert.match(sen, /No denial of service/);
	assert.match(sen, /No social engineering/);
	const security = await readFile(new URL('../../../SECURITY.md', import.meta.url), 'utf8');
	assert.match(security, /https:\/\/eigenbeleg\.le-space\.de\/security/);
	assert.doesNotMatch(security, /security\/advisories/);
});

test('Le Space addresses: contact@ (legal), eigenbeleg@ (help), support@ (payments, credits), security@; no other', async () => {
	const { execFileSync } = await import('node:child_process');
	const root = new URL('../../../', import.meta.url);
	const found = execFileSync('git', ['grep', '-h', '-o', '-E', '[A-Za-z0-9._%+-]+@le-space\\.de', '--', '.', ':!package-lock.json'], { cwd: root, encoding: 'utf8' });
	const used = new Set(found.split('\n').filter(Boolean));
	assert.deepEqual([...used].sort(), ['contact@le-space.de', 'eigenbeleg@le-space.de', 'security@le-space.de', 'support@le-space.de'].filter((a) => used.has(a)));
	assert.ok(used.has('contact@le-space.de') && used.has('eigenbeleg@le-space.de'));
	const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
	assert.match(html, /Fragen zum Datenschutz: <a href="mailto:contact@le-space\.de">/);
});

test('each language has its own address: head, alternates and markup in that language (seo.js)', async () => {
	const { SEO_SLOT, englishPage, jsonLd, seoHead } = await import('../seo.js');
	const { TEXTS, urlLang } = await import('../src/i18n.js');
	const source = await readFile(new URL('../index.html', import.meta.url), 'utf8');
	assert.ok(source.includes(SEO_SLOT), 'index.html keeps the place for the head');
	const built = source.replace(SEO_SLOT, seoHead('de'));

	// The German page: /ui/ itself, canonical to itself, German and x-default both there.
	assert.match(built, /<link rel="canonical" href="__PUBLIC_URL__\/ui\/" \/>/);
	assert.ok(!built.includes('__PUBLIC_URL__/ui/?lang=de'), 'no second German address');
	for (const [lang, url] of [['de', '/ui/'], ['en', '/ui/?lang=en'], ['x-default', '/ui/']]) {
		assert.ok(built.includes(`<link rel="alternate" hreflang="${lang}" href="__PUBLIC_URL__${url}" />`), lang);
	}
	assert.ok(built.includes(`<title>${TEXTS.de.metaTitle}</title>`));

	const en = englishPage(built);
	assert.match(en, /<html lang="en">/);
	assert.match(en, /<link rel="canonical" href="__PUBLIC_URL__\/ui\/\?lang=en" \/>/);
	assert.match(en, /og:image" content="__PUBLIC_URL__\/ui\/social\/eigenbeleg-en\.png"/);
	assert.match(en, /og:locale" content="en_GB"/);
	assert.ok(en.includes(`<title>${TEXTS.en.metaTitle}</title>`));
	// Every text of the markup is the English one, and none is left in German.
	for (const m of en.matchAll(/data-i18n="(\w+)"[^>]*>([^<]*)</g)) {
		const text = m[2].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"');
		assert.equal(text, /** @type {any} */ (TEXTS.en)[m[1]], m[1]);
	}
	// The blocks written in both languages: the English ones show, the German ones do not.
	assert.equal((en.match(/data-lang="en" hidden/g) ?? []).length, 0);
	assert.equal((en.match(/data-lang="de" hidden/g) ?? []).length, (built.match(/data-lang="en" hidden/g) ?? []).length);
	assert.ok((en.match(/data-lang="de" hidden/g) ?? []).length >= 3);

	// A build that knows its origin has put it in before the variants are made.
	const fill = (/** @type {string} */ s) => s.replaceAll('__PUBLIC_URL__', 'https://eigenbeleg.example.org');
	assert.match(englishPage(fill(built), fill), /<link rel="canonical" href="https:\/\/eigenbeleg\.example\.org\/ui\/\?lang=en" \/>/);
	assert.throws(() => englishPage(source), /German head/);

	// Structured data: a data block that parses, free, and cannot close its own tag.
	const data = JSON.parse(jsonLd('en', 'https://eigenbeleg.example.org/ui/?lang=en'));
	assert.equal(data['@type'], 'WebApplication');
	assert.equal(data.offers.price, '0');
	assert.equal(data.inLanguage, 'en');
	assert.ok(!jsonLd('de', 'https://x.example/</script>').includes('</script>'));

	// The address names the language; anything else leaves it to the saved choice and the browser.
	assert.equal(urlLang('?lang=en'), 'en');
	assert.equal(urlLang('?lang=de'), 'de');
	assert.equal(urlLang('?lang=fr'), null);
	assert.equal(urlLang(''), null);
});

test('a chain without a published rate (Doichain): the form\'s own reference value goes into the request', async () => {
	const { requestBody, referenceEur } = await import('../src/request.js');
	assert.deepEqual([referenceEur('0,05'), referenceEur(' 0.05 '), referenceEur('0'), referenceEur('fünf'), referenceEur('-1')], ['0.05', '0.05', null, null, null]);
	const f = { chain: 'doichain', network: 'mainnet', addresses: 'dc1qexample', periodMode: /** @type {const} */ ('month'), month: '2026-10', from: '', to: '', name: 'Wolkenfabrik Hosting GmbH', postal: 'Musterstraße 1, 12345 Beispielstadt', number: '', statementNumber: '', includeKinds: ['fee'], logo: false, chart: true, document: /** @type {const} */ ('eigenbelege') };
	assert.deepEqual(requestBody({ ...f, referenceAsset: 'DOI', referenceEur: '0,05', referenceFrom: '2026-01-01' }).reference, { DOI: { eur: '0.05', from: '2026-01-01' } });
	assert.equal('reference' in requestBody({ ...f, referenceAsset: 'DOI', referenceEur: '', referenceFrom: '' }), false);
	// another chain never carries one, whatever is left in the fields
	assert.equal('reference' in requestBody({ ...f, chain: 'near', referenceAsset: '', referenceEur: '0,05', referenceFrom: '2026-01-01' }), false);
});

test('Ethereum, Base and Solana: contracts of tokens only received go into the request as `tokens` (#93)', async () => {
	const { blocksFor } = await import('@eigenbeleg/pipeline/keyed');
	// Made-up contracts and a made-up key.
	const a = '0x00000000000000000000000000000000000000aa';
	const b = '0x00000000000000000000000000000000000000bb';
	const f = { ...form, chain: 'ethereum', network: 'mainnet', addresses: '0x00000000000000000000000000000000000000a1', includeKinds: [], tokens: `${a}\n${b.toUpperCase().replace('0X', '0x')}, ${a}` };
	assert.deepEqual(requestBody(f).tokens, [a, b.toUpperCase().replace('0X', '0x')]);
	const served = blocksFor({ alchemyKey: 'fakeAlchemyKey_0123456789abcdef', local: true });
	assert.deepEqual(parseRequest(requestBody(f), { today: '2026-11-06', blocks: served, keys: true }).tokens, [a, b], 'lower-cased and once each');
	assert.equal('tokens' in requestBody({ ...f, tokens: ' \n ' }), false, 'an empty field sends none');
	assert.equal('tokens' in requestBody({ ...f, tokens: undefined }), false);
	// A chain that takes none refuses them; the page sends the field only where the chain takes it.
	assert.throws(() => parseRequest(requestBody({ ...form, tokens: a }), { today: '2026-11-06' }), /tokens: near takes no token contracts/);
	const main = await readFile(new URL('../src/main.js', import.meta.url), 'utf8');
	assert.match(main, /\$\('tokens'\)\.hidden = !b\?\.tokens;/);
	assert.match(main, /tokens: blocks\.find\(\(b\) => b\.chain === s\('chain'\)\)\?\.tokens \? s\('tokens'\) : ''/);
	const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
	assert.match(html, /<fieldset id="tokens" hidden>/);
	assert.match(html, /<textarea name="tokens"/);
	const { TEXTS } = await import('../src/i18n.js');
	for (const l of /** @type {const} */ (['de', 'en'])) assert.match(TEXTS[l].tokensNote, /50/, l);
});

test('the header has DE | EN as two links, the source on GitHub and a menu for the sections; the footer links each part of the source', async () => {
	const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
	const { TEXTS } = await import('../src/i18n.js');
	const header = html.slice(html.indexOf('<header class="site">'), html.indexOf('</header>'));
	assert.match(header, /<a href="\?lang=de" hreflang="de" lang="de" data-to="de"/);
	assert.match(header, /<a href="\?lang=en" hreflang="en" lang="en" data-to="en"/);
	assert.match(header, /<a class="round" href="https:\/\/github\.com\/Le-Space\/eigenbeleg-agent"/);
	assert.match(header, /<button type="button" class="menu" id="btn-menu" aria-expanded="false" aria-controls="site-nav"/);
	assert.match(header, /<nav class="jump" id="site-nav"/);
	// Every label that is only read out is in both languages, and the German one is the markup's.
	for (const [, key, label] of html.matchAll(/aria-label="([^"]+)"[^>]*data-i18n-aria="(\w+)"/g).map((m) => [m, m[2], m[1]])) {
		assert.equal(TEXTS.de[key], label, key);
		assert.ok(TEXTS.en[key], key);
	}
	const footer = html.slice(html.indexOf('<footer>'));
	for (const path of ['eigenbeleg-agent/tree/main/apps/web', 'eigenbeleg-agent/tree/main/plugin/skills', 'eigenbeleg-agent/tree/main/apps/agent', 'belege/tree/main/packages']) assert.ok(footer.includes(`https://github.com/Le-Space/${path}"`), path);
});

test('the test phase: the band says it, the form asks for it before creating, the result recalls it, and the terms carry it (draft)', async () => {
	const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
	const main = await readFile(new URL('../src/main.js', import.meta.url), 'utf8');
	const { TEXTS } = await import('../src/i18n.js');
	for (const l of /** @type {const} */ (['de', 'en'])) {
		assert.match(TEXTS[l].bandText, /eigenbeleg@le-space\.de/);
		assert.match(TEXTS[l].pilotConfirm, /eigenbeleg@le-space\.de/);
		assert.match(TEXTS[l].pilotCheck, /eigenbeleg@le-space\.de/);
	}
	assert.match(html, /<input type="checkbox" id="pilot-ok" required aria-describedby="pilot-reason" \/>/);
	assert.ok(html.indexOf('id="pilot-ok"') < html.indexOf('id="btn-create"'), 'before the button');
	assert.match(main, /if \(!pilotOk\.checked\) return say\('form-error', t\('pilotNeeded'\)\);/);
	assert.match(html, /<h3>9a\. Kostenlose Seite und Vorschau \(Pilotbetrieb\)<\/h3>/);
	assert.match(html, /<h3>9a\. Free page and preview \(pilot\)<\/h3>/);
	assert.match(html, /für sie gilt nur Ziffer 9a\./);
	// The terms as of 27 Dec 2026: the invoice of a paid request and what is kept for it (#124). The privacy policy as of
	// 28 Dec 2026: Coinbase's facilitator as a recipient of a payment on Base, where an instance uses it.
	assert.equal((html.match(/<p>Stand: 27\. Dezember 2026<\/p>/g) ?? []).length, 1, 'the terms');
	assert.equal((html.match(/<p>Last updated: 27 December 2026<\/p>/g) ?? []).length, 1);
	assert.equal((html.match(/<p>Stand: 28\. Dezember 2026<\/p>/g) ?? []).length, 1, 'the privacy policy');
	assert.equal((html.match(/<p>Last updated: 28 December 2026<\/p>/g) ?? []).length, 1);
	assert.match(html, /Wo wir für Zahlungen auf Base den Facilitator von Coinbase einsetzen[^<]*Sanktionslisten[^<]*Den Inhalt der Anfrage[^<]*erhält er nicht\./);
	assert.match(html, /Where we use Coinbase's facilitator for payments on Base[^<]*sanctions lists[^<]*It does not receive the content of the request/);
	// The invoice (#124): the build says "on request"; what an API that issues invoices says instead is in the page,
	// hidden, and the API swaps the two (apps/api/src/app.js, mountUi). Each part exists in both variants.
	const onRequest = [...html.matchAll(/<span[^>]*\bdata-no-invoice>/g)];
	const withInvoice = [...html.matchAll(/<span[^>]*\bdata-invoice hidden>/g)];
	assert.equal(onRequest.length, 7, 'the note under the prices, and the terms and the privacy policy in both languages');
	assert.equal(withInvoice.length, onRequest.length);
	assert.equal((html.match(/data-invoice/g) ?? []).length, withInvoice.length, 'every data-invoice part is hidden in the build');
	assert.match(html, /<span data-i18n="payInvoiceOnRequest" data-no-invoice>Rechnung auf Anforderung\.<\/span><span data-i18n="payInvoice" data-invoice hidden>/);
	assert.match(html, /<span data-invoice hidden>Zu jeder per x402 bezahlten Anfrage stellt Le Space eine Rechnung[^<]*ZUGFeRD \/ Factur-X[^<]*kostenlos erneut abrufen/);
	assert.match(html, /<span data-invoice hidden>For every request paid with x402 Le Space issues an invoice[^<]*fetched again, free/);
	assert.match(html, /<span data-invoice hidden>zu jeder per x402 bezahlten Anfrage stellen wir außerdem eine Rechnung aus[^<]*§ 14b UStG, § 147 AO: acht Jahre[^<]*nie die Adressen selbst[^<]*nur einen Hashwert/);
	assert.match(html, /<span data-invoice hidden>for every request paid with x402 we also issue an invoice[^<]*eight years[^<]*never the addresses themselves[^<]*only a hash/);
	assert.doesNotMatch(TEXTS.de.payNote + TEXTS.en.payNote, /Rechnung|[Ii]nvoice/);
	assert.match(html, /stellt uns die Hetzner Online GmbH in Deutschland als Auftragsverarbeiter bereit \(Art\. 28 DSGVO\)/);
	assert.match(html, /is provided to us by Hetzner Online GmbH in Germany as a processor \(Art\. 28 GDPR\)/);
	assert.match(html, /über eine Challenge, die unser Server ausgegeben hat[^<]*gespeichert oder protokolliert wird davon nichts/);
	assert.match(html, /over a challenge our server gave out[^<]*none of it is stored or logged/);
	assert.match(html, /Filecoin: Glif, api\.node\.glif\.io/);
	assert.match(html, /auf Filecoin in USDFC/);
	assert.ok(html.lastIndexOf('Stand: 28. Dezember 2026') > html.indexOf('5. Speicherung in Ihrem Browser'), 'the date is the privacy policy’s');
	assert.doesNotMatch(html, /5a\. Zahlung in DOI|5a\. Payment in DOI|Ziffer 5a|section 5a/);
	// Jobs through the NEAR AI Agent Market: their own section of the privacy policy, and outside these terms.
	assert.match(html, /<h3>7\. Aufträge über den NEAR AI Agent Market<\/h3>/);
	assert.match(html, /<h3>7\. Jobs through the NEAR AI Agent Market<\/h3>/);
	assert.match(html, /<h3>10\. Ihre Rechte<\/h3>/);
	assert.match(html, /<h3>10\. Your rights<\/h3>/);
	assert.match(html, /Für Aufträge an unseren Agenten über den NEAR AI Agent Market \(market\.near\.ai\) gelten diese Bedingungen nicht/);
	assert.match(html, /Jobs for our agent through the NEAR AI Agent Market \(market\.near\.ai\) are not governed by these terms/);
	// The app has no server backend, and says where Akash is the exception (deploy/akash-proxy).
	assert.match(html, /eine App ohne Server-Backend \(eine Progressive Web App\)/);
	assert.match(html, /an app without a server backend \(a progressive web app\)/);
	assert.match(html, /Pfad \(ohne Query-Parameter\)/);
	assert.doesNotMatch(html, /wenn eingerichtet, einen von uns betriebenen Proxy|where set up, a proxy we run/);
	assert.doesNotMatch(html, /Nichts geht an unsere Server|Nothing goes to our servers/);
	assert.match(html, /<a href="#datenschutz" data-i18n="privacyApiLink">/);
	assert.match(html, /Der Preis richtet sich nach der angefragten Dokumentart: Eigenbelege, Kontoauszug oder beide; beide zusammen kosten die Summe der beiden Preise\./);
	assert.match(html, /The price depends on the kind of document asked for: the self-issued receipts, the account statement, or both; both together cost the sum of the two prices\./);
	assert.doesNotMatch(html, /noch nicht freigegeben|not yet approved/);
});

test('the documents’ language: a choice in the form, German unless English is chosen, sent as documentLanguage', async () => {
	const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
	const { TEXTS } = await import('../src/i18n.js');
	assert.match(html, /<select name="documentLanguage" id="document-language"><option value="de" lang="de" selected>Deutsch<\/option><option value="en" lang="en">English<\/option><\/select>/);
	assert.equal('documentLanguage' in requestBody(form), false, 'German: nothing sent, the default');
	assert.equal(requestBody({ ...form, documentLanguage: 'de' }).documentLanguage, undefined);
	assert.equal(requestBody({ ...form, documentLanguage: 'en' }).documentLanguage, 'en');
	for (const l of /** @type {const} */ (['de', 'en'])) {
		assert.match(TEXTS[l].docLangNote, /§ 87 AO/);
		assert.doesNotMatch(TEXTS[l].currencyNote, /bleiben deutsch|stay in German/);
	}
});

test('the English page says self-issued receipt; Eigenbeleg only in brackets, the brand aside', async () => {
	const { TEXTS } = await import('../src/i18n.js');
	const values = Object.values(TEXTS.en).filter((v) => typeof v === 'string');
	const german = values.flatMap((v) => [...v.matchAll(/\b(Eigenbelege?|Kontoauszug|Verbrauchsauszug)\b/g)].map((m) => ({ v, at: m.index ?? 0 })));
	// Allowed: the German name in brackets right after its English one, at first mention.
	for (const { v, at } of german) assert.equal(v[at - 1], '(', v.slice(0, 80));
	assert.equal(TEXTS.en.title, 'Self-issued receipts for blockchain payments');
	assert.equal(TEXTS.en.dlEigenbelege, 'Self-issued receipts (PDF/A, {n})');
});

test('Nym (Nyx): its name on the page, and the privacy policy names every Nyx host the browser asks, in both languages', async () => {
	const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
	const main = await readFile(new URL('../src/main.js', import.meta.url), 'utf8');
	const { TEXTS } = await import('../src/i18n.js');
	const { dataSources } = await import('@eigenbeleg/pipeline');
	assert.match(main, /nyx: 'Nym \(NYM, NYX\)'/);
	assert.match(TEXTS.de.forWhom, /Solana oder Nym bezahlen/);
	assert.match(TEXTS.en.forWhom, /Solana or Nym \(/);
	const hosts = dataSources().filter((s) => s.chain === 'nyx').map((s) => new URL(s.origin).host);
	assert.deepEqual(hosts, ['rpc.nymtech.net', 'api.nymtech.net', 'rpc.nyx.nodes.guru', 'api.nyx.nodes.guru']);
	const de = html.slice(html.indexOf('<h3>4. Dienste, die Ihr Browser fragt</h3>'), html.indexOf('<h3>5. Speicherung in Ihrem Browser</h3>'));
	const en = html.slice(html.indexOf('<h3>4. Services your browser asks</h3>'), html.indexOf('<h3>5. Storage in your browser</h3>'));
	for (const part of [de, en]) {
		assert.ok(part.length > 100);
		for (const h of hosts) assert.ok(part.includes(h), h);
		assert.match(part, /IP-Adresse|IP address/);
	}
	assert.match(de, /nur für einen Zeitraum, den der Knoten von Nym nicht mehr vorhält/);
	assert.match(en, /only for a period Nym's node no longer keeps/);
});
