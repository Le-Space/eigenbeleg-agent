// SPDX-License-Identifier: AGPL-3.0-or-later
// The page: the form → the pipeline, in this browser → summary and downloads.
// The same code as the API (@eigenbeleg/pipeline): it checks the request,
// reads the chain from the data sources directly, values in EUR and draws the
// PDFs here. No request goes to a server of ours; name and address never
// leave the page. Text from the chain is only ever set with textContent.
// Ethereum and Base need an Alchemy key (#25): the person's own, entered in
// the form, which goes from here to Alchemy only and is never in the request.

// Brand typefaces, bundled and served with the page (SIL Open Font License 1.1); no font CDN.
import '@fontsource-variable/sora';
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/ibm-plex-mono/500.css';
// Only the request check, the list of chains and the data sources load with the page.
import { CURRENCIES, ISSUER_LOGO_MAX_BYTES, MAX_HISTORY, NoEigenbelegNeeded, RequestError, issuerLogoImage, parseRequest } from '@eigenbeleg/pipeline/request';
import { BLOCKS, LOCAL_BLOCKS, describeBlocks } from '@eigenbeleg/pipeline/blocks';
import { KEYED_BLOCKS, blocksFor, isAlchemyKey, keyedSources } from '@eigenbeleg/pipeline/keyed';
import { dataSources } from '@eigenbeleg/pipeline/sources';
import { bundleZip } from '@eigenbeleg/pipeline/bundle';
import { detectLang, lang, locale, setLang, t } from './i18n.js';
import { setupDonate } from './donate.js';
import { fileName, isNearblocksKey, splitAddresses, keptAddresses, rememberAccounts, rememberKey, rememberNearblocksKey, rememberPayer, rememberedAccounts, rememberedKey, rememberedNearblocksKey, rememberedPayer, requestBody, referenceEur } from './request.js';
import { AKASH_INDEXER } from './config.js';
import { registerServiceWorker } from './pwa.js';
import { langHref, linkedChain, withChain } from './chain-link.js';
import { addressExample } from './address-example.js';
import { offersEigenbelege } from './result.js';
import { SOURCE_URL, localStamp, parseBuild, utcStamp } from './build.js';

const $ = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));
const form = /** @type {HTMLFormElement} */ ($('form'));
const chainSel = /** @type {HTMLSelectElement} */ ($('chain'));
// The instance that takes USDFC (#166) serves the badge unhidden (apps/api/src/app.js); it stands beside a Filecoin chain only.
const usdfcBadge = $('usdfc-badge');
const usdfcOffered = !usdfcBadge.hidden;
const FILECOIN_CHAINS = new Set(['filecoin', 'filecoin-pay']);
const networkSel = /** @type {HTMLSelectElement} */ ($('network'));
const remember = /** @type {HTMLInputElement} */ ($('remember'));
const rememberAcc = /** @type {HTMLInputElement} */ ($('remember-accounts'));
const addressesBox = /** @type {HTMLTextAreaElement} */ ($('addresses'));
const keyInput = /** @type {HTMLInputElement} */ ($('alchemy-key'));
const rememberKeyBox = /** @type {HTMLInputElement} */ ($('remember-key'));
const nbInput = /** @type {HTMLInputElement} */ ($('nearblocks-key'));
const rememberNbBox = /** @type {HTMLInputElement} */ ($('remember-nb-key'));
const logoInput = /** @type {HTMLInputElement} */ ($('issuer-logo'));
const currencySel = /** @type {HTMLSelectElement} */ ($('currency'));

/**
 * The issuer's own logo, as the documents will carry it (checked, a PNG laid on white, a JPEG
 * without its EXIF), or null. It goes to the drawing in this browser and nowhere else.
 * @type {{ bytes: Uint8Array, type: 'png' | 'jpeg', width: number, height: number } | null}
 */
let issuerLogo = null;
/** The blob: address of the picture shown beside the field. */
let logoUrl = '';

/** Shows the chosen logo beside its field, or nothing. */
function showLogo() {
	if (logoUrl) URL.revokeObjectURL(logoUrl);
	logoUrl = issuerLogo ? URL.createObjectURL(new Blob([/** @type {BlobPart} */ (issuerLogo.bytes)], { type: `image/${issuerLogo.type}` })) : '';
	const img = /** @type {HTMLImageElement} */ ($('logo-preview'));
	if (logoUrl) img.src = logoUrl;
	else img.removeAttribute('src');
	img.alt = issuerLogo ? t('logoAlt') : '';
	$('logo-info').textContent = issuerLogo ? t('logoInfo', { width: issuerLogo.width, height: issuerLogo.height }) : '';
	$('logo-chosen').hidden = !issuerLogo;
}

/**
 * A file as the logo: checked like the request checks it; what cannot be a logo is said so and not used.
 * @param {Uint8Array | null} bytes null: no logo
 * @param {string} [refused] why the file was not even read
 */
function takeLogo(bytes, refused = '') {
	let why = refused;
	issuerLogo = null;
	if (bytes && !why) {
		try {
			issuerLogo = issuerLogoImage(bytes);
		} catch (err) {
			if (!(err instanceof RequestError)) throw err;
			why = err.message.replace(/^issuerLogo: /, '');
		}
	}
	$('logo-error').textContent = why ? t('badLogo', { error: why }) : '';
	if (!issuerLogo) logoInput.value = '';
	showLogo();
}

// Every block, for the form; the ones that need a key are offered only with one (syncKey).
// Monero (LOCAL_BLOCKS): read from the wallet's export, a file that stays in this browser.
const blocks = describeBlocks({ ...BLOCKS, ...KEYED_BLOCKS, ...LOCAL_BLOCKS });
const historyInput = /** @type {HTMLInputElement} */ ($('history-file'));
/** The person's own Alchemy key as typed, or undefined when it is none. */
const alchemyKey = () => (isAlchemyKey(keyInput.value.trim()) ? keyInput.value.trim() : undefined);
/** The person's own NearBlocks key as typed (#5), or undefined when it is none. */
const nearblocksKey = () => (isNearblocksKey(nbInput.value.trim()) ? nbInput.value.trim() : undefined);
/** A typed NearBlocks key that does not look like one is said so, and not sent. */
const syncNbKey = () => say('nb-key-error', nbInput.value.trim() && !nearblocksKey() ? t('badNbKey') : '');
// Akash's older history comes through the CORS proxy; without one, only what the public node keeps.
const endpoints = { akash: { indexer: AKASH_INDEXER ?? '' } };

/** what is on screen, so a language switch can draw it again */
/** @type {{ out: Awaited<ReturnType<typeof import('@eigenbeleg/pipeline/generate').generate>>, which: 'eigenbelege' | 'kontoauszug' | 'beide', addresses: number, created: Date } | null} */
let shown = null;

/** @returns {import('./request.js').FormValues} */
function values() {
	const fd = new FormData(form);
	const s = (/** @type {string} */ k) => String(fd.get(k) ?? '');
	return {
		chain: s('chain'),
		network: s('network'),
		addresses: s('addresses'),
		periodMode: /** @type {'month' | 'range'} */ (s('periodMode') || 'month'),
		month: s('month'),
		from: s('from'),
		to: s('to'),
		name: s('name'),
		postal: s('postal'),
		number: s('number'),
		statementNumber: s('statementNumber'),
		includeKinds: fd.getAll('includeKinds').map(String),
		logo: fd.get('logo') === 'on',
		chart: fd.get('chart') === 'on',
		issuerLogo: issuerLogo?.bytes ?? null,
		document: /** @type {'eigenbelege' | 'kontoauszug' | 'beide'} */ (s('document') || 'eigenbelege'),
		currency: s('currency') || 'EUR',
		documentLanguage: s('documentLanguage') === 'en' ? 'en' : 'de',
		referenceEur: s('referenceEur'),
		referenceFrom: s('referenceFrom'),
		// only for a chain whose asset no price source quotes (Doichain)
		referenceAsset: blocks.find((b) => b.chain === s('chain'))?.referenceAssets?.[0] ?? '',
		// only for a chain that takes token contracts (Ethereum, Base, Solana; #93)
		tokens: blocks.find((b) => b.chain === s('chain'))?.tokens ? s('tokens') : ''
	};
}

/** @param {string} id @param {string} text */
function say(id, text) {
	$(id).textContent = text;
}

function lastMonth() {
	const d = new Date();
	d.setUTCDate(1);
	d.setUTCMonth(d.getUTCMonth() - 1);
	return d.toISOString().slice(0, 7);
}

/** How the chains are written for people; the value stays the block's id. */
const CHAIN_NAMES = /** @type {Record<string, string>} */ ({ near: 'NEAR', akash: 'Akash (AKT)', nyx: 'Nym (NYM, NYX)', filecoin: 'Filecoin (FIL, USDFC)', doichain: 'Doichain (DOI)', bitcoin: 'Bitcoin (BTC)', hedera: 'Hedera (HBAR, USDC)', solana: 'Solana (SOL, EURC, USDC)', 'filecoin-pay': 'Filecoin Pay (USDFC)', aleph: 'Aleph Cloud (Credits)', monero: 'Monero (XMR)', ethereum: 'Ethereum (ETH, USDC, ALEPH)', base: 'Base (ETH, USDC, ALEPH)' });

/** The currencies a document can be in, EUR first; the choice is kept when the options are drawn again. */
function fillCurrencies() {
	const chosen = currencySel.value || 'EUR';
	currencySel.replaceChildren(...CURRENCIES.map((c) => new Option(c, c)));
	currencySel.value = chosen;
	labelCurrencies();
}

/** Each currency as its code and its name in the chosen language (the browser's own names, Intl.DisplayNames). */
function labelCurrencies() {
	/** @type {Intl.DisplayNames | null} */
	let names = null;
	try {
		names = new Intl.DisplayNames([locale()], { type: 'currency' });
	} catch {
		// an old browser: the codes alone
	}
	for (const o of currencySel.options) {
		const name = names?.of(o.value);
		o.textContent = name && name !== o.value ? `${o.value} – ${name}` : o.value;
	}
}

function fillChains() {
	chainSel.replaceChildren(...blocks.map((b) => new Option('', b.chain)));
	labelChains();
	syncKey();
	fillNetworks();
}

/** The chains' names in the chosen language; a keyed one says it is read with the person's own key. */
function labelChains() {
	for (const o of chainSel.options) o.textContent = (CHAIN_NAMES[o.value] ?? o.value) + (blocks.find((b) => b.chain === o.value)?.needs ? t('withKey') : '');
	$('chain-linked-name').textContent = chainSel.selectedOptions[0]?.textContent ?? '';
	chainLinks();
	usdfcBadge.hidden = !(usdfcOffered && FILECOIN_CHAINS.has(chainSel.value));
}

/** The start page's way in per chain: a link that names it (#162) and opens the app. */
function chainLinks() {
	$('chain-links').replaceChildren(
		...[...chainSel.options].map((o) => {
			const a = document.createElement('a');
			const params = new URLSearchParams(location.search);
			params.set('chain', o.value);
			a.href = `?${params}#erstellen`;
			// The name alone: its assets, in brackets in the form's list, would make the row long.
			a.textContent = (CHAIN_NAMES[o.value] ?? o.value).replace(/ \(.*\)$/, '');
			const li = document.createElement('li');
			li.append(a);
			return li;
		})
	);
}

/**
 * A link that names the chain (#162) shows it as one line with a button to choose another, in place of
 * the select; the select stays in the form, so the request is the same.
 * @param {boolean} fold
 */
function foldChain(fold) {
	$('chain-pick').hidden = fold;
	$('chain-linked').hidden = !fold;
	labelChains();
}

/** DE | EN link to the same address in the other language: what the address names besides (the chain) stays. */
function langLinks() {
	for (const a of document.querySelectorAll('.lang a')) a.setAttribute('href', langHref(location.search, /** @type {HTMLElement} */ (a).dataset.to === 'en' ? 'en' : 'de'));
}

/**
 * A typed key that does not look like one is said so. Ethereum and Base can always be chosen (#115);
 * choosing one opens the key's field (syncChain), and without a key the form says so on "create".
 */
function syncKey() {
	const key = alchemyKey();
	say('key-error', keyInput.value.trim() && !key ? t('badKey') : '');
	// Nothing chosen yet: the first chain that needs no key.
	if (!chainSel.value) {
		chainSel.value = blocks.find((b) => !b.needs)?.chain ?? '';
		fillNetworks();
	}
}

function fillNetworks() {
	const b = blocks.find((x) => x.chain === chainSel.value);
	networkSel.replaceChildren(...(b?.networks ?? []).map((n) => new Option(n, n)));
	syncChain();
	swapAddresses();
	showExample();
}

/** The empty field shows an example in the chosen chain's and network's own address format (address-example.js). */
function showExample() {
	addressesBox.placeholder = addressExample(chainSel.value, networkSel.value);
}

/** The chain and network whose addresses the field shows (#115). */
let listShown = { chain: '', network: '' };

/**
 * Another chain or network: while "remember" is ticked, the field's addresses are kept as the list of the
 * chain and network they were for, and the new one's list comes in (empty when there is none). Unticked,
 * nothing is kept and the field stays as it is.
 */
function swapAddresses() {
	const now = { chain: chainSel.value, network: networkSel.value };
	const was = listShown;
	if (now.chain === was.chain && now.network === was.network) return;
	listShown = now;
	if (!rememberAcc.checked || !was.chain) return;
	rememberAccounts({ ...was, addresses: addressesBox.value });
	addressesBox.value = keptAddresses(rememberedAccounts(), now.chain, now.network);
	rememberAccounts({ ...now, addresses: addressesBox.value });
}

/** A block that gives only some documents, or reads whole months (Aleph): the form offers only those. */
/** The chain the kind boxes were last set for: another chain sets them to its own default. */
let kindsChain = '';

function syncChain() {
	const b = blocks.find((x) => x.chain === chainSel.value);
	const docs = /** @type {NodeListOf<HTMLInputElement>} */ (form.querySelectorAll('input[name="document"]'));
	for (const r of docs) r.disabled = Boolean(b?.documents && !b.documents.includes(r.value));
	if ([...docs].find((r) => r.checked)?.disabled) {
		const first = [...docs].find((r) => !r.disabled);
		if (first) first.checked = true;
	}
	const monthly = b?.period === 'month';
	for (const r of /** @type {NodeListOf<HTMLInputElement>} */ (form.querySelectorAll('input[name="periodMode"]'))) {
		r.disabled = monthly && r.value !== 'month';
		if (monthly) r.checked = r.value === 'month';
	}
	$('chain-note').hidden = !monthly;
	// Which month-only chain: each says what its statement is. The key goes on the element, so a change of
	// language (applyLang) writes this chain's note again, not Aleph's.
	const noteKey = chainSel.value === 'filecoin-pay' ? 'monthlyOnlyFilecoinPay' : 'monthlyOnly';
	$('chain-note').dataset.i18n = noteKey;
	$('chain-note').textContent = t(noteKey);
	$('nb-keys').hidden = chainSel.value !== 'near';
	// Ethereum or Base: the field for the person's own Alchemy key opens right away, with its note (#115).
	if (b?.needs) /** @type {HTMLDetailsElement} */ ($('keys')).open = true;
	$('reference').hidden = !b?.referenceAssets?.length;
	// Ethereum, Base and Solana: contracts of tokens only received, to put on the statement (#93).
	$('tokens').hidden = !b?.tokens;
	// Monero: the wallet's exported history, read here.
	$('history').hidden = b?.input !== 'export';
	// A swap is a credit purchase on Aleph, a swap at a DEX elsewhere.
	const swapKey = chainSel.value === 'aleph' ? 'kindSwap' : 'kindSwapDex';
	$('kind-swap').dataset.i18n = swapKey;
	$('kind-swap').textContent = t(swapKey);
	// Only the kinds this chain has; a box that comes back gets its default again.
	const kinds = b?.kinds ?? [];
	for (const c of /** @type {NodeListOf<HTMLInputElement>} */ (form.querySelectorAll('input[name="includeKinds"]'))) {
		const label = /** @type {HTMLElement} */ (c.closest('label'));
		const on = kinds.includes(c.value);
		if (!on) c.checked = false;
		// The chain's own default where it has one (Aleph: no credit purchase, a prepayment, #116).
		else if (label.hidden || chainSel.value !== kindsChain) c.checked = b?.defaultKinds ? b.defaultKinds.includes(c.value) : c.defaultChecked;
		label.hidden = !on;
	}
	$('kinds').hidden = kinds.length === 0;
	kindsChain = chainSel.value;
	syncPeriod();
}

function showSources() {
	$('sources-list').replaceChildren(
		...[...dataSources({ akashIndexer: AKASH_INDEXER }), ...keyedSources({ whose: 'your own' })].map((s) => {
			const li = document.createElement('li');
			li.textContent = `${new URL(s.origin).host}: ${s.what} – ${s.learns === 'addresses' ? t('learnsAddresses') : t('learnsAssets')}`;
			return li;
		})
	);
}

function clearResult() {
	shown = null;
	$('step-result').hidden = true;
	for (const u of blobUrls) URL.revokeObjectURL(u);
	blobUrls = [];
	$('downloads').replaceChildren();
}

/** @param {SubmitEvent} e */
async function onCreate(e) {
	e.preventDefault();
	say('form-error', '');
	clearResult();
	const f = values();
	if (f.referenceAsset) {
		const given = f.referenceEur.trim();
		// Empty: the default value (0.04 EUR per DOI), named as such on the documents.
		if (given && (!referenceEur(given) || !f.referenceFrom)) return say('form-error', t('badReference'));
	}
	if (f.name.trim().length < 2 || f.postal.trim().length < 5) return say('form-error', t('needPayer'));
	if (!pilotOk.checked) return say('form-error', t('pilotNeeded'));
	rememberPilot();
	const kept = rememberPayer(remember.checked ? { name: f.name.trim(), postal: f.postal.trim(), logo: issuerLogo?.bytes ?? null } : null);
	if (!kept) say('logo-error', t('logoNotKept'));
	rememberAccounts(rememberAcc.checked ? { chain: f.chain, network: f.network, addresses: f.addresses.trim() } : null);
	const key = alchemyKey();
	rememberKey(rememberKeyBox.checked ? key ?? null : null);
	const nbKey = nearblocksKey();
	rememberNearblocksKey(rememberNbBox.checked ? nbKey ?? null : null);
	if (blocks.find((x) => x.chain === f.chain)?.needs && !key) return say('form-error', t('needKey'));
	// What this browser can serve now: the keyless blocks, Ethereum and Base with the key, Monero from its export.
	const served = blocksFor({ alchemyKey: key, local: true });
	/** @type {Record<string, string> | undefined} the wallet's export by address: read here, in no request to anyone, never kept */
	let histories;
	if (blocks.find((x) => x.chain === f.chain)?.input === 'export') {
		const file = historyInput.files?.[0];
		const addresses = splitAddresses(f.addresses);
		if (addresses.length !== 1) return say('form-error', t('oneHistory'));
		if (!file) return say('form-error', t('needHistory'));
		if (file.size > MAX_HISTORY) return say('form-error', t('badHistory', { max: String(MAX_HISTORY / 1e6) }));
		histories = { [addresses[0]]: await file.text() };
	}
	let req;
	try {
		req = parseRequest({ ...requestBody(f), ...(histories ? { histories } : {}) }, { blocks: served, keys: true });
	} catch (err) {
		// No kind on an Eigenbeleg (#116): fees, rewards, deposits and swaps are documented by the statement.
		if (err instanceof NoEigenbelegNeeded) return say('form-error', t('noEigenbelegForm'));
		return say('form-error', t('refused', { error: String(/** @type {Error} */ (err).message) }));
	}
	const btn = /** @type {HTMLButtonElement} */ ($('btn-create'));
	running = true;
	syncCreate();
	btn.textContent = t('btnReading');
	try {
		// The readers, rates and PDF code (and its fonts) load only now, on the first run.
		const { generate } = await import('@eigenbeleg/pipeline/generate');
		/** @param {string} a a long address, shortened for the button */
		const short = (a) => (a.length > 20 ? `${a.slice(0, 10)}…${a.slice(-6)}` : a);
		const out = await generate(req, { endpoints, blocks: served, alchemyKey: key, nearblocksKey: nbKey }, {
			onProgress: (p) => {
				btn.textContent = p.step === 'read' ? t('progressRead', { account: short(p.account), n: String(p.index + 1), of: String(p.count) }) : p.step === 'rates' ? t('progressRates') : p.step === 'draw' && p.rows ? t('progressDrawRows', { n: p.rows.toLocaleString(locale()), of: (p.of ?? 0).toLocaleString(locale()) }) : t('progressDraw');
			}
		});
		// Asked for both with no kind on an Eigenbeleg, the statement alone comes out (req.document).
		shown = { out, which: req.document, addresses: req.addresses.length, created: new Date() };
		showResult();
		setStep('4');
		$('step-result').scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
	} catch (err) {
		const message = String(/** @type {Error} */ (err)?.message ?? err).slice(0, 200);
		// A refused Alchemy key answers without CORS headers, so a browser sees it as "not reachable": say so.
		const keyed = Boolean(blocks.find((x) => x.chain === f.chain)?.needs);
		say('form-error', err instanceof RequestError ? t('refused', { error: message }) : t(keyed ? 'unreadableKeyed' : 'unreadable', { error: message }));
	} finally {
		running = false;
		syncCreate();
		btn.textContent = t('btnCreate');
	}
}

/** An amount in the documents' currency (EUR unless another was chosen). @param {unknown} v @param {string} [currency] */
const money = (v, currency = 'EUR') => {
	const n = Number(v);
	const places = currency === 'ISK' ? 0 : 2;
	return Number.isFinite(n) ? n.toLocaleString(locale(), { style: 'currency', currency, minimumFractionDigits: places, maximumFractionDigits: Math.max(places, 4) }) : String(v);
};

/** @type {string[]} */
let blobUrls = [];

/** @param {string} label @param {BlobPart} data @param {string} type @param {string} name */
function download(label, data, type, name) {
	const a = document.createElement('a');
	a.className = 'button';
	a.href = URL.createObjectURL(new Blob([data], { type }));
	a.download = name;
	a.textContent = label;
	blobUrls.push(a.href);
	return a;
}

/** Draws summary and downloads from `shown`. */
function showResult() {
	if (!shown) return;
	const { out, which, addresses, created } = shown;
	const s = out.summary;
	const rows = [
		...(which === 'kontoauszug' ? [] : [[t('sumEigenbelege'), `${s.eigenbelege.length} (${s.number})`]]),
		...(s.noEigenbeleg ? [[t('sumEigenbelege'), t('noEigenbeleg')]] : []),
		[t('sumChain'), `${s.chain} (${s.network})`],
		[t('sumPeriod'), t('sumPeriodValue', { from: s.period.from, to: s.period.to })],
		[t('sumPositions'), String(s.positions)],
		[t('sumNotOnIt'), String(s.notOnIt)],
		// A payment whose value was not believed (#64): booked at the list price, to be checked against its transaction.
		...(s.priceChecks?.length ? [[t('sumPriceChecks'), t('priceChecksValue', { count: String(s.priceChecks.length) })]] : []),
		// A payment asked for whose day no rate source had (#64): not on an Eigenbeleg, to be added by hand.
		...(s.unvalued?.length ? [[t('sumUnvalued'), t('unvaluedValue', { count: String(s.unvalued.length) })]] : []),
		[t('sumTotal'), money(s.totalEur, s.currency)],
		...Object.entries(s.quantities ?? {}).map(([asset, q]) => [t('sumQuantity', { asset }), String(q)])
	];
	for (const k of s.kontoauszuege) {
		rows.push([t('sumStatement', { number: k.number }), `${k.account} (${k.method === 'archive' ? t('reconciled') : k.method === 'wallet' ? t('byWallet') : k.method === 'sum' ? t('bySum') : t('derived')})`]);
		for (const a of k.assets) rows.push([`  ${a.asset}`, `${a.opening} → ${a.closing}${a.reconciled === true ? ' ✓' : a.reconciled === false ? t('difference') : ''}`]);
	}
	$('summary').replaceChildren(
		...rows.flatMap(([k, v]) => {
			const dt = document.createElement('dt');
			dt.textContent = k;
			const dd = document.createElement('dd');
			dd.textContent = v;
			return [dt, dd];
		})
	);
	say('result-note', offersEigenbelege(s, which) || out.statements.length ? '' : t('nothing'));
	for (const u of blobUrls) URL.revokeObjectURL(u);
	blobUrls = [];
	const links = [];
	const first = fileName(s.eigenbelege[0] ?? s.number);
	if (out.pdf && offersEigenbelege(s, which)) links.push(download(t('dlEigenbelege', { n: s.eigenbelege.length }), out.pdf, 'application/pdf', `${first}.pdf`));
	for (const k of out.statements) links.push(download(t('dlStatement', { account: k.account }), k.pdf, 'application/pdf', `${fileName(k.number)}.pdf`));
	if (out.csv) links.push(download(t('dlCsv'), out.csv, 'text/csv;charset=utf-8', `${which === 'kontoauszug' ? fileName(out.statements[0]?.number ?? first) : first}.csv`));
	// Every file in one ZIP, HINWEIS.txt (NOTICE.txt) first: the test phase's notice goes with the files when they are passed on.
	if (links.length) {
		const build = parseBuild($('build').dataset);
		const bundle = bundleZip(out, { document: which, addresses, created, terms: `${location.origin}${location.pathname}#agb`, build: { version: build?.release.replace(/^v/, '') ?? '', commit: build?.commit ?? '' } });
		links.unshift(download(t('dlZip'), bundle.zip, 'application/zip', bundle.name));
	}
	$('downloads').replaceChildren(...links);
	$('step-result').hidden = false;
}

function syncPeriod() {
	const v = values();
	$('l-number').hidden = v.document === 'kontoauszug';
	$('l-statement').hidden = v.document === 'eigenbelege';
	const range = v.periodMode === 'range';
	$('l-month').hidden = range;
	$('l-from').hidden = !range;
	$('l-to').hidden = !range;
}

/**
 * The footer's build stamp: version, the commit's instant in the reader's locale and zone (UTC on
 * hover), the commit linked on GitHub. Left out where the build knew no commit.
 */
function showBuild() {
	const el = $('build');
	const build = parseBuild(el.dataset);
	el.replaceChildren();
	el.hidden = !build;
	if (!build) return;
	const sep = () => document.createTextNode(' · ');
	const time = document.createElement('time');
	time.dateTime = build.when.toISOString();
	time.title = utcStamp(build.when);
	time.textContent = localStamp(build.when, locale());
	const link = document.createElement('a');
	link.href = `${SOURCE_URL}/commit/${build.commit}`;
	link.rel = 'noopener noreferrer';
	link.className = 'mono';
	link.textContent = build.short;
	el.append(sep(), ...(build.release ? [document.createTextNode(build.release), sep()] : []), document.createTextNode(`${t('build')} `), time, document.createTextNode(' '), link);
}

// On a phone the sections fold into a menu (the header, as the style guide sets it); a section
// chosen, Escape or a tap elsewhere closes it again.
const menuBtn = $('btn-menu');
const siteNav = $('site-nav');
function labelMenu() {
	const open = menuBtn.getAttribute('aria-expanded') === 'true';
	menuBtn.setAttribute('aria-label', t(open ? 'navClose' : 'navMenu'));
}
/** @param {boolean} open */
function setMenu(open) {
	menuBtn.setAttribute('aria-expanded', String(open));
	siteNav.classList.toggle('open', open);
	labelMenu();
}
menuBtn.addEventListener('click', () => setMenu(menuBtn.getAttribute('aria-expanded') !== 'true'));
siteNav.addEventListener('click', (e) => {
	if (/** @type {Element} */ (e.target).closest('a')) setMenu(false);
});
document.addEventListener('keydown', (e) => {
	if (e.key === 'Escape' && siteNav.classList.contains('open')) {
		setMenu(false);
		menuBtn.focus();
	}
});
document.addEventListener('click', (e) => {
	if (siteNav.classList.contains('open') && !(/** @type {Element} */ (e.target).closest('header.site'))) setMenu(false);
});

/** Sets every static text, then draws what is on screen again in the chosen language. */
function applyLang() {
	const l = lang();
	document.documentElement.lang = l;
	document.title = t('metaTitle');
	document.querySelector('meta[name="description"]')?.setAttribute('content', t('metaDescription'));
	for (const el of document.querySelectorAll('[data-i18n]')) {
		const key = /** @type {HTMLElement} */ (el).dataset.i18n;
		if (key) el.textContent = t(/** @type {any} */ (key));
	}
	for (const a of document.querySelectorAll('.lang a')) {
		if (/** @type {HTMLElement} */ (a).dataset.to === l) a.setAttribute('aria-current', 'true');
		else a.removeAttribute('aria-current');
	}
	langLinks();
	for (const btn of document.querySelectorAll('button[data-copy]')) btn.setAttribute('aria-label', t('copy'));
	// Labels that are only read out (and shown on hover where the element has a title).
	for (const el of document.querySelectorAll('[data-i18n-aria]')) {
		const text = t(/** @type {any} */ (/** @type {HTMLElement} */ (el).dataset.i18nAria));
		el.setAttribute('aria-label', text);
		if (el.hasAttribute('title')) el.setAttribute('title', text);
	}
	for (const el of document.querySelectorAll('[data-i18n-alt]')) el.setAttribute('alt', t(/** @type {any} */ (/** @type {HTMLElement} */ (el).dataset.i18nAlt)));
	labelMenu();
	// Texts written in both languages in the markup (the privacy policy), and the Impressum on le-space.de.
	for (const el of document.querySelectorAll('[data-lang]')) /** @type {HTMLElement} */ (el).hidden = /** @type {HTMLElement} */ (el).dataset.lang !== l;
	/** @type {HTMLAnchorElement} */ ($('link-imprint')).href = l === 'de' ? 'https://le-space.de/#impressum' : 'https://le-space.de/#imprint';
	/** @type {HTMLTextAreaElement} */ ($('postal')).placeholder = t('postalPlaceholder');
	showLogo();
	labelChains();
	labelCurrencies();
	syncKey();
	syncNbKey();
	showSources();
	showResult();
	showBuild();
	labelFilm();
}

setLang(detectLang());
applyLang();
setupDonate();
// DE | EN: real links (each language has its own address, for search engines and a cmd-click), while a
// plain click switches in place and keeps what is filled in and where the reader is.
for (const a of document.querySelectorAll('.lang a')) {
	a.addEventListener('click', (e) => {
		const ev = /** @type {MouseEvent} */ (e);
		if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey || ev.button !== 0) return;
		ev.preventDefault();
		const to = /** @type {HTMLElement} */ (a).dataset.to === 'en' ? 'en' : 'de';
		if (to === lang()) return;
		setLang(to, true);
		// The address names the language, so a link shared from here opens in it.
		const url = new URL(location.href);
		url.searchParams.set('lang', lang());
		history.replaceState(null, '', url);
		applyLang();
	});
}
/** @type {HTMLInputElement} */ ($('month')).value = lastMonth();
const saved = rememberedPayer();
if (saved) {
	/** @type {HTMLInputElement} */ ($('name')).value = saved.name;
	/** @type {HTMLTextAreaElement} */ ($('postal')).value = saved.postal;
	remember.checked = true;
	// A kept logo is checked again like a new one: what the storage holds is not trusted either.
	if (saved.logo) takeLogo(saved.logo);
}
remember.addEventListener('change', () => {
	if (!remember.checked) rememberPayer(null);
});
logoInput.addEventListener('change', async () => {
	const file = logoInput.files?.[0];
	// The size is asked before the file is read: a video chosen by mistake is not loaded.
	if (file && file.size > ISSUER_LOGO_MAX_BYTES) takeLogo(null, `the file has ${Math.ceil(file.size / 1024)} kB; at most ${Math.floor(ISSUER_LOGO_MAX_BYTES / 1024)} kB`);
	else takeLogo(file ? new Uint8Array(await file.arrayBuffer()) : null);
});
$('logo-remove').addEventListener('click', () => takeLogo(null));
// The prompt and the curl lines: a button copies the block next to it.
for (const btn of document.querySelectorAll('button[data-copy]')) {
	btn.addEventListener('click', async () => {
		const pre = btn.parentElement?.querySelector('pre');
		const label = /** @type {HTMLElement} */ (btn.querySelector('span'));
		try {
			await navigator.clipboard.writeText(pre?.textContent ?? '');
			label.textContent = t('copied');
		} catch {
			// no clipboard (insecure context, denied): select the text so the person copies it
			if (pre) getSelection()?.selectAllChildren(pre);
			label.textContent = '';
		}
		setTimeout(() => (label.textContent = ''), 1500);
	});
}
// The page is the start page or the app (the form and its result), never both: the app for #erstellen,
// for a link that names a chain (#162) and for the installed app, which opens without an address of
// its own; the start page for everything else. A place on the start page that is folded (the policy,
// the terms, help, the part for agents) opens when a link names it or something inside it.
const APP_HASH = '#erstellen';
const installed = () => matchMedia('(display-mode: standalone)').matches;
function view() {
	const hash = location.hash;
	const app = hash === APP_HASH || hash === '#step-result' || (!hash && (new URLSearchParams(location.search).has('chain') || installed()));
	document.documentElement.classList.toggle('view-app', app);
	if (app || hash.length < 2) return;
	const target = document.getElementById(decodeURIComponent(hash.slice(1)));
	for (let el = target; el; el = el.parentElement) if (el instanceof HTMLDetailsElement) el.open = true;
	// The fold was closed when the browser looked for the place: go there now.
	if (target && target.id !== 'start') target.scrollIntoView({ block: 'start' });
	else if (target) window.scrollTo(0, 0);
}
view();
window.addEventListener('hashchange', view);
// The stepper above the form follows the focus; the result is step 4.
/** @param {string} step */
function setStep(step) {
	for (const li of document.querySelectorAll('.steps li')) {
		if (li.getAttribute('data-step') === step) li.setAttribute('aria-current', 'step');
		else li.removeAttribute('aria-current');
	}
}
form.addEventListener('focusin', (e) => {
	const step = /** @type {HTMLElement | null} */ (/** @type {Element} */ (e.target).closest('[data-step]'))?.dataset.step;
	if (step) setStep(step);
});
// The jump bar marks the section in view.
const jumpLinks = [...document.querySelectorAll('.jump a')];
const spied = jumpLinks.map((a) => document.getElementById(a.getAttribute('href')?.slice(1) ?? '')).filter(Boolean);
let spying = false;
function spy() {
	spying = false;
	const line = window.scrollY + 120;
	// None above the first of them (the start page's head), and none in the app, where they are hidden.
	let current = null;
	if (!document.documentElement.classList.contains('view-app')) for (const el of spied) if (el && el.offsetTop <= line) current = el;
	for (const a of jumpLinks) {
		if (current && a.getAttribute('href') === `#${current.id}`) a.setAttribute('aria-current', 'true');
		else a.removeAttribute('aria-current');
	}
}
window.addEventListener('scroll', () => {
	if (!spying) {
		spying = true;
		requestAnimationFrame(spy);
	}
}, { passive: true });
window.addEventListener('hashchange', () => setTimeout(spy, 50));
spy();
// The test-phase band: shown until closed once; the browser remembers that.
const band = $('pilot-band');
let bandSeen = false;
try {
	bandSeen = localStorage.getItem('pilot-band') === 'closed';
} catch {
	// no storage: show it every time
}
band.hidden = bandSeen;
$('pilot-band-close').addEventListener('click', () => {
	band.hidden = true;
	try {
		localStorage.setItem('pilot-band', 'closed');
	} catch {
		// then it comes back next time
	}
});
// The person's own Alchemy key, before the chains are filled: with it, Ethereum and Base can be chosen.
const savedKey = rememberedKey();
if (savedKey) {
	keyInput.value = savedKey;
	rememberKeyBox.checked = true;
}
keyInput.addEventListener('input', syncKey);
rememberKeyBox.addEventListener('change', () => rememberKey(rememberKeyBox.checked ? alchemyKey() ?? null : null));
const savedNbKey = rememberedNearblocksKey();
if (savedNbKey) {
	nbInput.value = savedNbKey;
	rememberNbBox.checked = true;
}
nbInput.addEventListener('input', syncNbKey);
rememberNbBox.addEventListener('change', () => rememberNearblocksKey(rememberNbBox.checked ? nearblocksKey() ?? null : null));
fillCurrencies();
fillChains();
chainSel.addEventListener('change', fillNetworks);
// An address that names the chain names the one on screen, so a link copied from here opens it.
chainSel.addEventListener('change', () => {
	labelChains();
	if (!new URLSearchParams(location.search).has('chain')) return;
	history.replaceState(null, '', withChain(location.href, chainSel.value));
	langLinks();
});
networkSel.addEventListener('change', swapAddresses);
networkSel.addEventListener('change', showExample);
// A link that names a chain (#162): that chain, even when this device remembers another.
const linked = linkedChain(location.search, [...chainSel.options].map((o) => o.value));
// What this device keeps (an older single list comes back as the list of the chain it was saved with).
const savedAccounts = rememberedAccounts();
if (savedAccounts) {
	const chain = linked ?? savedAccounts.chain;
	if ([...chainSel.options].some((o) => o.value === chain)) chainSel.value = chain;
	fillNetworks();
	if ([...networkSel.options].some((o) => o.value === savedAccounts.network)) networkSel.value = savedAccounts.network;
	listShown = { chain: chainSel.value, network: networkSel.value };
	showExample();
	addressesBox.value = keptAddresses(savedAccounts, chainSel.value, networkSel.value);
	rememberAcc.checked = true;
} else if (linked) {
	chainSel.value = linked;
	fillNetworks();
}
foldChain(Boolean(linked));
$('chain-change').addEventListener('click', () => {
	foldChain(false);
	chainSel.focus();
});
// Ticked: this chain's list is kept beside the others. Unticked: every list on this device is forgotten,
// not only this chain's, as the note under the box says.
rememberAcc.addEventListener('change', () => {
	const f = values();
	rememberAccounts(rememberAcc.checked ? { chain: f.chain, network: f.network, addresses: f.addresses } : null);
});
// The test phase, confirmed before anything is made (AGB section 9a). This browser remembers the
// confirmation with the date of the terms, so a change of the terms asks again.
const PILOT_TERMS = '2026-11-23';
const pilotOk = /** @type {HTMLInputElement} */ ($('pilot-ok'));
try {
	pilotOk.checked = localStorage.getItem('pilot-ok') === PILOT_TERMS;
} catch {
	// blocked storage: asked on every visit
}
function rememberPilot() {
	try {
		localStorage.setItem('pilot-ok', PILOT_TERMS);
	} catch {
		// blocked storage: asked again next time
	}
}
// The create button is inactive until the box is ticked, and while a run reads (#120). The submit
// handler checks the box once more, for a submit that comes another way.
let running = false;
function syncCreate() {
	const off = running || !pilotOk.checked;
	const btn = /** @type {HTMLButtonElement} */ ($('btn-create'));
	btn.disabled = off;
	btn.setAttribute('aria-disabled', String(off));
	$('pilot-reason').hidden = pilotOk.checked;
}
syncCreate();
pilotOk.addEventListener('change', () => {
	syncCreate();
	if (pilotOk.checked) return;
	try {
		localStorage.removeItem('pilot-ok');
	} catch {
		// nothing kept
	}
});
form.addEventListener('submit', onCreate);
form.addEventListener('change', syncPeriod);
registerServiceWorker();

// The film on the start page: the sample sheet opens into the player. The build names the films in
// public/films (`<chain>-<lang>`); the button shows the first one in the page's language, and nothing of
// the film is loaded before the click.
/** The film of the page's language, as `<chain>-<lang>`, or none. */
function filmHere() {
	const l = document.documentElement.lang === 'en' ? 'en' : 'de';
	return ($('film-open').dataset.films ?? '').split(' ').find((f) => f.endsWith(`-${l}`) && f.slice(0, -3) in CHAIN_NAMES) ?? null;
}
function labelFilm() {
	const film = filmHere();
	$('film-open').hidden = !film;
	if (film) $('film-label').textContent = t('filmOpen').replace('{chain}', (CHAIN_NAMES[film.slice(0, -3)] ?? '').replace(/ \(.*\)$/, ''));
}
{
	const dialog = /** @type {HTMLDialogElement} */ ($('film'));
	const video = /** @type {HTMLVideoElement} */ ($('film-video'));
	/** @param {() => void} change */
	const morph = (change) => {
		const start = /** @type {any} */ (document).startViewTransition;
		if (start && !matchMedia('(prefers-reduced-motion: reduce)').matches) start.call(document, change);
		else change();
	};
	$('film-open').addEventListener('click', () => {
		const film = filmHere();
		if (!film) return;
		const chain = film.slice(0, -3);
		video.poster = `./films/${chain}.jpg`;
		video.src = `./films/${film}.mp4`;
		video.replaceChildren(Object.assign(document.createElement('track'), { kind: 'captions', srclang: film.slice(-2), src: `./films/${film}.vtt`, default: true }));
		morph(() => {
			document.documentElement.classList.add('film-on');
			dialog.showModal();
		});
		video.play().catch(() => {});
	});
	const shut = () => morph(() => dialog.close());
	$('film-close').addEventListener('click', shut);
	// A click beside the film, on the backdrop, closes it too.
	dialog.addEventListener('click', (e) => {
		if (e.target === dialog) shut();
	});
	dialog.addEventListener('close', () => {
		video.pause();
		video.removeAttribute('src');
		video.load();
		document.documentElement.classList.remove('film-on');
	});
	labelFilm();
}
