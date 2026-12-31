// SPDX-License-Identifier: AGPL-3.0-or-later
// Starts the API with the settings from the environment (.env.example).
import { readFileSync } from 'node:fs';
import { blocksFor } from '@eigenbeleg/pipeline';
import { createApp } from './app.js';
import { listen } from './listen.js';
import { createMailer } from './mail.js';
import { createNotifier } from './notify.js';
import { createRelayerWatch, linesFrom } from './relayer-watch.js';
import { createSalesNotices } from './sales-notices.js';
import { DOICHAIN } from '@le-space/pay/networks';
import { createOrderStore, createPaymentStore, pendingPayments } from './onchain.js';
import { createPaywall, createTestnetPaywall } from './paywall.js';
import { createHederaLedger } from './hedera-ledger.js';
import { createRateInput, dayCache, onChain, recordSale } from './rate-input.js';
import { parseRegistrations } from './agent-registration.js';
import { createEnsCard, ensRoute, expectedRecords, hederaEnsNames } from './ens-card.js';
import { DEV_TESTNET_FLAG, checkLightning, isProduction } from './release.js';
import { phoenixdReceiver } from '@le-space/pay/lightning';
import { createBtcQuote } from '@le-space/pay/btc-quote';
import { createLightningStore } from './lightning.js';
import { join } from 'node:path';
import { createLogoStore, startLogoSweep } from './logos.js';
import { keepSecret, redact } from '@le-space/pay/redact';
import { createStore, startScheduler } from './subscriptions.js';
import { controlSecret, createControl } from './control.js';
import { dayRates } from '@eigenbeleg/pipeline/rates';
import { createInvoiceStore, createInvoices, sellerFromEnv } from './invoices.js';

// A .env next to the repository root, if there is one (no dependency for it).
try {
	for (const line of readFileSync(new URL('../../../.env', import.meta.url), 'utf8').split('\n')) {
		const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
		if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^"(.*)"$/, '$1');
	}
} catch {
	// no .env
}

const env = process.env;
// Keys, private keys and keyed URLs never reach a log line or an answer (@le-space/pay/redact), wherever an error names them.
keepSecret(...Object.entries(env).filter(([k]) => /KEY|SECRET|TOKEN|PASSWORD|RPC|SMTP_URL/.test(k)).map(([, v]) => v));
// Per network, from the environment: PRICE_EIP155_1 is the price on eip155:1, EVM_RPC_EIP155_8453 its RPC.
const perNetwork = (/** @type {string} */ prefix) =>
	Object.fromEntries(
		Object.entries(env)
			.filter(([k, v]) => k.startsWith(prefix) && v && k !== 'PRICE_DOI')
			.map(([k, v]) => [k.slice(prefix.length).toLowerCase().replace('_', ':'), /** @type {string} */ (v)])
	);
// A production build takes mainnet payments only and refuses to start otherwise (release.js).
const production = isProduction(env);
// Payments in DOI are switched off until further notice: only PAY_DOI=on offers them (with DOI_XPUB or
// DOI_PAY_TO); an address alone no longer does. Off, the 402 and every text leave DOI out, and the
// ElectrumX servers are asked only to redeem a payment made before (docs/doi-payments.md).
const doi = (() => {
	const v = (env.PAY_DOI ?? '').trim().toLowerCase();
	if (v !== '' && v !== 'on' && v !== 'off') {
		console.error(`eigenbeleg API not started: PAY_DOI is on or off (unset: off), not ${env.PAY_DOI}`);
		process.exit(1);
	}
	return { on: v === 'on', address: Boolean(env.DOI_XPUB || env.DOI_PAY_TO), dir: env.PAYMENTS_DIR ?? '/var/lib/eigenbeleg/payments' };
})();
if (doi.on && !doi.address) {
	console.error('eigenbeleg API not started: PAY_DOI=on needs DOI_XPUB (an address per order) or DOI_PAY_TO (one address)');
	process.exit(1);
}
// Off, with an address still set: what was paid before stays redeemable, as long as there is any.
const pending = !doi.on && doi.address ? await pendingPayments({ dir: doi.dir }) : null;
const redeemDoi = Boolean(pending && (pending.payments || pending.orders));
// Bitcoin over Lightning (lightning.js): built, and switched off. Only with LN_INVOICE_URL, LN_INVOICE_PASSWORD
// and LN_PAYTO, and never in a production build, which refuses every LN_* setting (release.js).
const lightningOn = (() => {
	try {
		return checkLightning({ production, allowTestnet: env[DEV_TESTNET_FLAG] === '1', mode: env.PAYWALL ?? 'x402', env });
	} catch (e) {
		console.error(`eigenbeleg API not started: ${redact(/** @type {Error} */ (e).message)}`);
		process.exit(1);
	}
})();
const paywall = await createPaywall({
	production,
	lightning: lightningOn
		? {
				// The node is on another machine; this server holds a password that creates invoices and spends nothing.
				receiver: phoenixdReceiver({ url: /** @type {string} */ (env.LN_INVOICE_URL), password: /** @type {string} */ (env.LN_INVOICE_PASSWORD) }),
				payTo: /** @type {string} */ (env.LN_PAYTO).trim(),
				network: env.LN_NETWORK === 'testnet' ? 'testnet' : 'mainnet',
				store: createLightningStore({ dir: join(doi.dir, 'lnbtc') }),
				quote: createBtcQuote({ log: (l) => console.log(l) }),
				// The day's euro rate of BTC, as the documents and invoices take theirs (@le-space/rates).
				eurRate: (date) => dayRates().rateFor('BTC', date),
				publicUrl: /** @type {string} */ (env.PUBLIC_URL)
			}
		: undefined,
	allowTestnet: env[DEV_TESTNET_FLAG] === '1',
	mode: /** @type {any} */ (env.PAYWALL ?? 'x402'),
	price: env.PRICE,
	prices: perNetwork('PRICE_'),
	subscriptionPrice: env.PRICE_SUBSCRIPTION,
	subscriptionPrices: perNetwork('PRICE_SUBSCRIPTION_'),
	networks: (env.PAY_NETWORKS ?? env.PAY_NETWORK ?? '').split(',').map((n) => n.trim()).filter(Boolean),
	payTo: env.PAY_TO,
	relayerId: env.RELAYER_ACCOUNT_ID,
	relayerKey: env.RELAYER_SECRET_KEY,
	rpcUrl: env.NEAR_RPC_URL,
	payToEvm: env.PAY_TO_EVM,
	evmRelayerKey: env.EVM_RELAYER_KEY,
	evmRpcUrls: perNetwork('EVM_RPC_'),
	// The relayer's own Alchemy key (EVM_RELAYER_ALCHEMY_KEY), apart from the reads' ALCHEMY_KEY; else that one.
	evmRelayerAlchemyKey: env.EVM_RELAYER_ALCHEMY_KEY || undefined,
	alchemyKey: env.ALCHEMY_KEY,
	// hedera:mainnet in PAY_NETWORKS: USDC to HEDERA_PAY_TO through a hosted facilitator. With the ledger on
	// mainnet (HEDERA_LEDGER_NETWORK=mainnet) each sale is written there, without the payer.
	hedera: {
		payTo: env.HEDERA_PAY_TO || undefined,
		facilitatorUrl: env.HEDERA_FACILITATOR_URL || undefined,
		apiKey: env.HEDERA_FACILITATOR_API_KEY || undefined,
		onSettled: (sale) => (ledger && ledgerNetwork === 'hedera:mainnet' ? recordSale(/** @type {any} */ (ledger), null, sale) : undefined)
	},
	// Base through Coinbase's hosted facilitator (@le-space/pay/x402), and with it the x402 Bazaar: only with both values.
	cdp: { keyId: env.CDP_API_KEY_ID || undefined, keySecret: env.CDP_API_KEY_SECRET || undefined },
	publicUrl: env.PUBLIC_URL || undefined,
	timeoutSeconds: env.PAY_TIMEOUT_SECONDS ? Number(env.PAY_TIMEOUT_SECONDS) : undefined,
	pingApiKey: env.PING_API_KEY,
	pingUrl: env.PING_FACILITATOR_URL,
	pingAmountOut: env.PING_AMOUNT_OUT,
	// DOI beside USDC (onchain.js) only with PAY_DOI=on; a production build takes the published price only.
	onchain: doi.address && (doi.on || redeemDoi)
		? {
				offered: doi.on,
				network: DOICHAIN,
				payTo: env.DOI_PAY_TO || undefined,
				xpub: env.DOI_XPUB || undefined,
				orders: createOrderStore({ dir: doi.dir }),
				price: env.PRICE_DOI || undefined,
				confirmations: env.DOI_CONFIRMATIONS ? Number(env.DOI_CONFIRMATIONS) : undefined,
				servers: (env.DOI_ELECTRUM ?? '').split(',').map((u) => u.trim()).filter(Boolean),
				store: createPaymentStore({ dir: doi.dir })
			}
		: undefined
}).catch((/** @type {Error} */ e) => {
	console.error(`eigenbeleg API not started: ${redact(e)}`);
	process.exit(1);
});
// The agent's books on Hedera (hedera-ledger.js): with HEDERA_AGENT_ACCOUNT_ID and HEDERA_LEDGER_TOPIC_ID
// the ledger is public at GET /ledger; with HEDERA_AGENT_KEY too, every payment settled on Hedera is
// written to the topic, at the account's cost. HEDERA_LEDGER_NETWORK says which: testnet (the default)
// is the books of the account the test route is paid to; mainnet those of HEDERA_PAY_TO on the main
// route, whose entries never name the payer (customers are businesses; their account is not ours to publish).
// Beside a ledger on mainnet, the test route keeps its own books with TESTNET_HEDERA_AGENT_ACCOUNT_ID,
// TESTNET_HEDERA_LEDGER_TOPIC_ID and TESTNET_HEDERA_AGENT_KEY: GET /ledger shows both.
let ledger = null;
let testnetLedger = null;
const ledgerNetwork = `hedera:${env.HEDERA_LEDGER_NETWORK || 'testnet'}`;
// Inputs bought on Base Sepolia are checked there, against the wallet that paid (rateInput, below).
const checkInput = (/** @type {any} */ i) => (rateInput ? onChain({ ...i, from: rateInput.info.wallet }, { rpcUrl: env.BASE_SEPOLIA_RPC_URL || undefined }) : Promise.resolve(null));
// With an ENS name set, the testnet books also name a payer by its verified ENS name where it has one.
const testnetNames = () => (env.ENS_NAME ? hederaEnsNames({ mirrorUrl: 'https://testnet.mirrornode.hedera.com', network: /** @type {any} */ (env.ENS_NETWORK || 'sepolia'), rpcUrl: env.ENS_RPC_URL || undefined }) : undefined);
try {
	if (env.HEDERA_AGENT_ACCOUNT_ID || env.HEDERA_LEDGER_TOPIC_ID) {
		if (ledgerNetwork !== 'hedera:testnet' && ledgerNetwork !== 'hedera:mainnet') throw new Error(`HEDERA_LEDGER_NETWORK is testnet or mainnet, not ${env.HEDERA_LEDGER_NETWORK}`);
		if (production && ledgerNetwork === 'hedera:testnet' && env.HEDERA_PAY_TO) throw new Error('a ledger on testnet beside Hedera mainnet payments: set HEDERA_LEDGER_NETWORK=mainnet, so real sales are booked where they are paid');
		const paid = ledgerNetwork === 'hedera:mainnet' ? ['HEDERA_PAY_TO', env.HEDERA_PAY_TO] : ['TESTNET_HEDERA_PAY_TO', env.TESTNET_HEDERA_PAY_TO];
		if (paid[1] && paid[1] !== env.HEDERA_AGENT_ACCOUNT_ID) throw new Error(`the ledger is the books of the account that is paid: ${paid[0]} and HEDERA_AGENT_ACCOUNT_ID must be the same account`);
		const nameOf = ledgerNetwork === 'hedera:testnet' ? testnetNames() : undefined;
		ledger = createHederaLedger({ network: /** @type {any} */ (ledgerNetwork), accountId: env.HEDERA_AGENT_ACCOUNT_ID ?? '', topicId: env.HEDERA_LEDGER_TOPIC_ID ?? '', key: env.HEDERA_AGENT_KEY || undefined, keyType: env.HEDERA_AGENT_KEY_TYPE, nameOf, checkInput: /** @type {any} */ (checkInput) });
	}
	if (env.TESTNET_HEDERA_AGENT_ACCOUNT_ID || env.TESTNET_HEDERA_LEDGER_TOPIC_ID) {
		if (!ledger || ledgerNetwork !== 'hedera:mainnet') throw new Error('TESTNET_HEDERA_AGENT_ACCOUNT_ID and TESTNET_HEDERA_LEDGER_TOPIC_ID keep the test route\'s books beside a ledger on mainnet (HEDERA_LEDGER_NETWORK=mainnet); without one, the test route\'s books are HEDERA_AGENT_ACCOUNT_ID\'s');
		if (env.TESTNET_HEDERA_PAY_TO && env.TESTNET_HEDERA_PAY_TO !== env.TESTNET_HEDERA_AGENT_ACCOUNT_ID) throw new Error('the ledger is the books of the account that is paid: TESTNET_HEDERA_PAY_TO and TESTNET_HEDERA_AGENT_ACCOUNT_ID must be the same account');
		testnetLedger = createHederaLedger({ network: 'hedera:testnet', accountId: env.TESTNET_HEDERA_AGENT_ACCOUNT_ID ?? '', topicId: env.TESTNET_HEDERA_LEDGER_TOPIC_ID ?? '', key: env.TESTNET_HEDERA_AGENT_KEY || undefined, keyType: env.TESTNET_HEDERA_AGENT_KEY_TYPE, nameOf: testnetNames(), checkInput: /** @type {any} */ (checkInput) });
	}
} catch (e) {
	console.error(`eigenbeleg API not started: ${redact(e)}`);
	process.exit(1);
}
// The test route's books: the ledger itself on testnet, else those kept beside the mainnet ledger.
const testBooks = ledgerNetwork === 'hedera:testnet' ? ledger : testnetLedger;
// The agent's paid input (rate-input.js): with INPUT_RATE_SOURCES and TESTNET_EVM_KEY, each sale on the
// test route buys the ECB's EUR/USD over x402 in test USDC on Base Sepolia; the ledger values the sale
// in euros with it and books the purchase as a cost. Needs the ledger, whose entries it writes.
// INPUT_RATE_CACHE=day buys it once per ECB fixing instead (the sales until the next fixing use that
// rate), and after a restart reads the last rate bought from the ledger; sale (the default): per sale.
let rateInput = null;
try {
	const sources = (env.INPUT_RATE_SOURCES ?? '').split(',').map((s) => s.trim()).filter(Boolean);
	const cacheMode = env.INPUT_RATE_CACHE || 'sale';
	if (cacheMode !== 'sale' && cacheMode !== 'day') throw new Error(`INPUT_RATE_CACHE is sale (a rate per sale, the default) or day (a rate per ECB fixing), not ${cacheMode}`);
	if (sources.length) {
		// The input is paid in test USDC: it belongs to the testnet books, never to real ones.
		if (!testBooks) throw new Error('INPUT_RATE_SOURCES buys with test USDC on Base Sepolia and books the purchase in the test route\'s books: a ledger on testnet (HEDERA_AGENT_ACCOUNT_ID, HEDERA_LEDGER_TOPIC_ID, HEDERA_AGENT_KEY), or beside one on mainnet TESTNET_HEDERA_AGENT_ACCOUNT_ID, TESTNET_HEDERA_LEDGER_TOPIC_ID, TESTNET_HEDERA_AGENT_KEY');
		rateInput = await createRateInput({ key: env.TESTNET_EVM_KEY ?? '', sources, maxUsd: env.INPUT_MAX_USD || undefined, maxPerDay: env.INPUT_MAX_PER_DAY ? Number(env.INPUT_MAX_PER_DAY) : undefined, rpcUrl: env.BASE_SEPOLIA_RPC_URL || undefined });
		if (cacheMode === 'day') {
			const books = /** @type {any} */ (testBooks);
			rateInput = dayCache(rateInput, { recall: () => books.read() });
		}
	}
} catch (e) {
	console.error(`eigenbeleg API not started: ${redact(e)}`);
	process.exit(1);
}
// The test route (POST /testnet/eigenbeleg): testnet data for testnet money, beside the main
// paywall, in production too; only with TESTNET_PAY_TO (NEAR testnet) or TESTNET_HEDERA_PAY_TO
// (Hedera testnet, through the Blocky402 facilitator) (paywall.js, createTestnetPaywall).
const testnet = await createTestnetPaywall({
	payTo: env.TESTNET_PAY_TO,
	relayerId: env.TESTNET_RELAYER_ACCOUNT_ID,
	relayerKey: env.TESTNET_RELAYER_SECRET_KEY,
	rpcUrl: env.TESTNET_NEAR_RPC_URL,
	hedera: { payTo: env.TESTNET_HEDERA_PAY_TO || undefined, facilitatorUrl: env.TESTNET_HEDERA_FACILITATOR_URL || undefined, hbarPerUsd: env.TESTNET_HEDERA_HBAR_PER_USD || undefined, onSettled: testBooks ? (sale) => recordSale(/** @type {any} */ (testBooks), rateInput, sale) : undefined },
	timeoutSeconds: env.PAY_TIMEOUT_SECONDS ? Number(env.PAY_TIMEOUT_SECONDS) : undefined
}).catch((/** @type {Error} */ e) => {
	console.error(`eigenbeleg API not started: ${redact(e)}`);
	process.exit(1);
});
// The files by mail, when a request asks: SMTP_URL and MAIL_FROM; without them the API offers no mail.
const mailer = createMailer({ smtpUrl: env.SMTP_URL, from: env.MAIL_FROM });
// NEAR's archival RPC (balances, block times, storage refunds): NEAR_ARCHIVAL_RPC_URL instead of FastNEAR's,
// and FASTNEAR_API_KEY for FastNEAR's rate limits – @le-space/chains sends the key only to a FastNEAR host,
// in the authorization header, never in a URL; keepSecret above keeps it out of every log and answer.
const nearRpc = { ...(env.NEAR_ARCHIVAL_RPC_URL ? { rpc: env.NEAR_ARCHIVAL_RPC_URL } : {}), ...(env.FASTNEAR_API_KEY ? { rpcKey: env.FASTNEAR_API_KEY } : {}) };
const deps = { nearblocksKey: env.NEARBLOCKS_API_KEY, alchemyKey: env.ALCHEMY_KEY, ...(Object.keys(nearRpc).length ? { endpoints: { near: nearRpc } } : {}) };
// The proof of control's challenges (#145) carry an HMAC under this secret; unset, a fresh one per start
// (a restart voids the challenges still open, which hold ten minutes). Several instances need the same.
const controlKey = controlSecret(env.CONTROL_SECRET);
if (env.CONTROL_SECRET && !controlKey) {
	console.error('eigenbeleg API not started: CONTROL_SECRET must be at least 64 hex digits (openssl rand -hex 32)');
	process.exit(1);
}
const control = createControl(controlKey ? { secret: controlKey } : {});
// Subscriptions (#20): only with mail and SUBSCRIPTION_KEY; the files live in SUBSCRIPTION_DIR (a volume).
const subscriptions = mailer && env.SUBSCRIPTION_KEY ? createStore({ dir: env.SUBSCRIPTION_DIR ?? '/var/lib/eigenbeleg', key: env.SUBSCRIPTION_KEY }) : null;
// An invoice for every request paid with x402 (#124, invoices.js): only with INVOICE_KEY, which seals the kept
// invoices in INVOICE_DIR (default: invoices/ beside the subscriptions), and with the seller's own details
// (INVOICE_SELLER_*), as the operator's imprint has them. Nothing is made up: with the key set and a detail
// missing, the API does not start. Without the key no invoice is issued, and every text says "on request".
let invoices = null;
if (env.INVOICE_KEY) {
	try {
		const { seller, problems } = sellerFromEnv(env);
		if (problems.length) throw new Error(`INVOICE_KEY is set, so invoices are issued, but the seller on them is incomplete: ${problems.join('; ')}`);
		const store = createInvoiceStore({ dir: env.INVOICE_DIR || join(env.SUBSCRIPTION_DIR ?? '/var/lib/eigenbeleg', 'invoices'), key: env.INVOICE_KEY, ...(env.INVOICE_SERIES ? { series: env.INVOICE_SERIES } : {}) });
		// The token's euro rate of the day, as the documents take it (@le-space/rates); a fresh reader per
		// question, so a day without a rate yet is asked again (invoices.js keeps the rates it got).
		// INVOICE_OWN_PAYERS: the operator's own paying accounts (its agent on the NEAR AI Agent Market), by commas.
		invoices = createInvoices({ store, seller, rates: { rateFor: (asset, date) => dayRates().rateFor(asset, date) }, ownPayers: (env.INVOICE_OWN_PAYERS ?? '').split(',') });
	} catch (e) {
		console.error(`eigenbeleg API not started: ${redact(e)}`);
		process.exit(1);
	}
}
// A preview's logo, kept for 24 hours (logos.js): in LOGO_DIR, else beside the subscriptions where
// their directory is set; with neither the preview checks a picture and keeps none.
const logoDir = env.LOGO_DIR || (env.SUBSCRIPTION_DIR ? join(env.SUBSCRIPTION_DIR, 'logos') : '');
const logos = logoDir ? createLogoStore({ dir: logoDir }) : null;
// The agent's ENS name (ens-card.js): with ENS_NAME, GET /ens.json reads it live (ENS_NETWORK: sepolia,
// the default, or mainnet; ENS_RPC_URL, else a public RPC) and compares it with what this instance
// offers on the test route. It needs PUBLIC_URL: the records name this instance's own address.
let ens = null;
// The agent's entries in ERC-8004 registries (agent-registration.js): eip155:<chain id>:<registry>:<agentId>, by commas.
let registrations = /** @type {{ agentId: number, agentRegistry: string }[]} */ ([]);
// The agent's page on the NEAR AI Agent Market, e.g. https://market.near.ai/a/eigenbeleg: named in the
// registration file and /llms.txt.
const marketUrl = env.MARKET_LISTING_URL || undefined;
// The agent's resource page on x402scan, e.g. https://www.x402scan.com/server/<id>: named in the registration
// file and in the page's list of directories.
const x402scanUrl = env.X402SCAN_URL || undefined;
try {
	if (marketUrl && !/^https:\/\/[^\s"<>]+$/.test(marketUrl)) throw new Error(`MARKET_LISTING_URL: "${marketUrl}" is not an https URL`);
	if (x402scanUrl && !/^https:\/\/[^\s"<>]+$/.test(x402scanUrl)) throw new Error(`X402SCAN_URL: "${x402scanUrl}" is not an https URL`);
	registrations = parseRegistrations(env.ERC8004_REGISTRATIONS);
	if (env.ENS_NAME) {
		if (!env.PUBLIC_URL) throw new Error('ENS_NAME needs PUBLIC_URL: the name\'s records state this instance\'s public address');
		// A name on mainnet states the main route and its offers; one on Sepolia the test route's.
		const ensNetwork = env.ENS_NETWORK || 'sepolia';
		const route = ensRoute(ensNetwork);
		const offers = /** @type {any[]} */ ((route === 'main' ? paywall.info.accepts : testnet?.info.accepts) ?? []);
		if (route === 'main' && !offers.length) throw new Error('ENS_NETWORK=mainnet: the name states the main route, which offers nothing to pay with x402 here (PAYWALL=x402 and PAY_NETWORKS)');
		ens = createEnsCard({ name: env.ENS_NAME, network: /** @type {any} */ (ensNetwork), rpcUrl: env.ENS_RPC_URL || undefined, expected: expectedRecords({ publicUrl: env.PUBLIC_URL, offers, ledger: Boolean(ledger), route, registrations }) });
	}
} catch (e) {
	console.error(`eigenbeleg API not started: ${redact(e)}`);
	process.exit(1);
}
// The EVM relayers' gas (relayer-watch.js): read at the start and every RELAYER_CHECK_MINUTES (15);
// the operator hears of a low or dry relayer by Telegram (TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID) and
// by mail (ALERT_MAIL_TO, through SMTP_URL). A dry relayer's network leaves the 402 until refilled.
const notifier = createNotifier({ telegram: { token: env.TELEGRAM_BOT_TOKEN, chatId: env.TELEGRAM_CHAT_ID }, mailer, mailTo: env.ALERT_MAIL_TO || undefined, log: (l) => console.log(redact(l)) });
const gasRelayers = /** @type {import('./relayer-watch.js').Relayer[]} */ (/** @type {any} */ (paywall).relayers ?? []);
let relayerWatch = null;
// The operator hears of each paid request and, once a day, how many previews there were (sales-notices.js):
// only with a channel set (Telegram or ALERT_MAIL_TO); SALES_INSTANCE says which API it is (normal or confidential).
let sales = null;
try {
	sales = notifier.channels.telegram || notifier.channels.mail ? createSalesNotices({ notify: notifier.send, instance: env.SALES_INSTANCE || 'normal' }) : null;
	relayerWatch = gasRelayers.length ? createRelayerWatch({ relayers: gasRelayers, lines: linesFrom(env, gasRelayers.map((r) => r.network)), notify: notifier.send, log: (l) => console.log(redact(l)) }) : null;
	if (env.RELAYER_CHECK_MINUTES && !(Number(env.RELAYER_CHECK_MINUTES) >= 1)) throw new Error(`RELAYER_CHECK_MINUTES: "${env.RELAYER_CHECK_MINUTES}" is not a number of minutes, at least 1`);
} catch (e) {
	console.error(`eigenbeleg API not started: ${redact(e)}`);
	process.exit(1);
}
if (paywall.lightning) console.log(`Bitcoin over Lightning (${paywall.lightning.network}): built, not released; on for this development instance, ${paywall.lightning.ready ? 'the node answers' : 'the node does not answer yet, so no 402 offers it'}`);
// The API as an MCP server at POST /mcp (mcp.js): off unless MCP_ENABLED is 1.
const mcp = env.MCP_ENABLED === '1';
if (env.MCP_ENABLED && !mcp && env.MCP_ENABLED !== '0') {
	console.error(`eigenbeleg API not started: MCP_ENABLED: "${redact(env.MCP_ENABLED)}" is neither 1 nor 0`);
	process.exit(1);
}
const app = createApp({ paywall, mcp, testnet, ledger, testnetLedger, ens, registrations, marketUrl, x402scanUrl, videoUrl: env.HACKATHON_VIDEO_URL || undefined, filmDir: env.HACKATHON_FILM_DIR || undefined, deps, source: env.SOURCE_URL, publicUrl: env.PUBLIC_URL, mailer, subscriptions, logos, relayerWatch, sales, control, invoices });
// Behind a reverse proxy (Caddy): trust its X-Forwarded-Proto, so the x402
// resource URL says https. Express's syntax: e.g. "uniquelocal" or a subnet.
if (env.TRUST_PROXY) app.set('trust proxy', env.TRUST_PROXY);
const host = env.HOST ?? '127.0.0.1';
const port = Number(env.PORT ?? 4402);
listen(app, port, host, () => {
	console.log(`eigenbeleg API on http://${host}:${port} – ${production ? 'production (mainnet payments only)' : 'development'}, paywall: ${JSON.stringify(paywall.info)}, DOI payments: ${doi.on ? 'on' : redeemDoi && pending ? `off; still redeemed: ${pending.payments} payment(s) (${pending.unredeemed} not yet delivered) and ${pending.orders} open order(s), until ${pending.until}; restart after that, or unset DOI_XPUB/DOI_PAY_TO` : 'off'}, mail: ${mailer ? 'on' : 'off'}, subscriptions: ${subscriptions ? 'on' : 'off'}, invoices: ${invoices ? `on (seller ${invoices.seller.name})` : 'off (no INVOICE_KEY): on request'}, preview logos: ${logos ? 'kept 24 hours' : 'not kept'}, test route: ${testnet ? JSON.stringify(testnet.info.accepts) : 'off'}, Hedera ledger: ${ledger ? JSON.stringify(ledger.info) : 'off'}${testnetLedger ? `, test route's books beside it: ${JSON.stringify(testnetLedger.info)}` : ''}, ENS name: ${ens ? `${ens.info.name} (${ens.info.resolvedOn})` : 'none'}, sale notices: ${sales ? env.SALES_INSTANCE || 'normal' : 'off'}, relayer watch: ${relayerWatch ? `${gasRelayers.map((r) => r.network).join(', ')} (notices: ${[notifier.channels.telegram && 'telegram', notifier.channels.mail && 'mail'].filter(Boolean).join(', ') || 'log only'})` : 'off'}`);
	if (sales) sales.start();
	if (relayerWatch) relayerWatch.start(Number(env.RELAYER_CHECK_MINUTES || 15));
	if (logos) startLogoSweep({ store: logos, log: (l) => console.log(l) });
	if (subscriptions && mailer) startScheduler({ store: subscriptions, deps: { ...deps, blocks: blocksFor(deps) }, mailer, log: (l) => console.log(l), source: env.SOURCE_URL });
});
