// SPDX-License-Identifier: AGPL-3.0-or-later
// The HTTP API.
//
//   GET  /             what this is, the price and how to pay (JSON); a browser is sent to /ui/
//   GET  /blocks       the building blocks by chain, for agents
//   GET  /health
//   POST /eigenbeleg   the Eigenbeleg, behind the x402 paywall; paid in a chain's own coin (DOI): 202 until its block, then the files
//        an empty body without a payment gets the 402 (price and what to send), not a 400
//   GET  /eigenbeleg   the same 402, for crawlers that look first; buys nothing (405 with a payment)
//   POST /eigenbeleg/preview  free: positions and total, never the payer
//   POST /eigenbeleg/challenge  free: per address, a challenge to sign with the account's key, for "control" (#145, control.js)
//   POST /eigenbeleg/subscribe  twelve monthly Kontoauszüge by mail, paid once (#20)
//   POST /eigenbeleg/subscribe/:months  the same for 1 to 12 months, at months × the price
//   GET  /eigenbeleg/subscribe/:id/cancel?token=…  the link in each mail; deletes the subscription
//   GET  /invoice/:transaction?key=…  the invoice of a paid request again, free, for whoever holds its key (#124)
//   POST /testnet/eigenbeleg  the test route: testnet data only, paid in testnet USDC, every PDF
//        marked TESTNET; a few per hour per IP; on only with a testnet paywall (TESTNET_PAY_TO)
//   GET  /ui/          the web UI (apps/web/dist), when it is built: German; ?lang=en is the English page
//   GET  /robots.txt, /sitemap.xml   for crawlers, with the UI: the page's addresses
//   GET  /.well-known/agent-registration.json   the agent's ERC-8004 registration file (agent-registration.js)
//   GET  /.well-known/x402   the paid routes, for x402 catalogues such as x402scan (404 without an x402 paywall)
//
// No storage beyond the request: the body (payer's name and address, and an
// e-mail address when the files are wanted by mail) lives in memory until the
// response is sent and the mail, if any, is out. Logs carry method, path,
// status and duration only. The exceptions: a subscription, kept encrypted
// until its last month or its cancellation (subscriptions.js); the invoice of
// a paid request, kept encrypted with the payer's name and postal address for
// as long as an invoice has to be kept (invoices.js, #124); and a payment in a
// chain's own coin: its txid, amount, time and a hash of the request, so that
// it is redeemed once (onchain.js).

import { randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import express from 'express';

import { CURRENCIES, NO_EIGENBELEG, NoEigenbelegNeeded, RequestError, blocksFor, checkBlock, describeBlocks, generate, isUsageStatement, issuerLogoImage, parseRequest, PILOT_NOTICES, bundleZip } from '@eigenbeleg/pipeline';
import { isCountryCode } from '@le-space/einvoice';
import { paymentOf } from './sales-notices.js';
import { VAT, byDocument } from '@eigenbeleg/pipeline/prices';
import { composeMail } from './mail.js';
import { apiBuild, buildFields } from './build.js';
import { CONTROL_CHAINS, openapi } from './describe.js';
import { SECURITY_HTML, SECURITY_MAIL, SECURITY_PATH } from './security-page.js';
import { ledgerHtml } from './hedera-ledger.js';
import { hackathonCsp, hackathonHtml } from './hackathon-page.js';
import { REGISTRATION_PATH, agentRegistration } from './agent-registration.js';
import { INTERNAL_HEADER, INTERNAL_IP_HEADER, MCP_PATH, createMcp } from './mcp.js';
import { listingsFrom, listingsHtml } from './directories.js';
import { MONTHS, cancelUrl, dueDate, newSubscription, subscriptionJob, tokenMatches } from './subscriptions.js';
import { redact, redactError } from '@le-space/pay/redact';
import { ControlRefused, createControl } from './control.js';
import { PAID_IN, TRANSACTION } from './invoices.js';
import { money } from './invoice-document.js';

/** The preview image of GET /hackathon, read once. */
const OG_PNG = readFileSync(new URL('../static/og.png', import.meta.url));

/**
 * @param {object} o
 * @param {{ middleware: import('express').RequestHandler | null, info: Record<string, unknown>, step?: import('express').RequestHandler, keepBody?: (req: any, res: any, buf: Buffer) => void }} o.paywall
 * @param {ReturnType<typeof import('./sales-notices.js').createSalesNotices> | null} [o.sales] notices to the operator
 *   (sales-notices.js): one per paid request, a daily count of the previews; never a customer's data
 * @param {ReturnType<typeof import('./relayer-watch.js').createRelayerWatch> | null} [o.relayerWatch] the EVM relayers' gas (relayer-watch.js):
 *   a network whose relayer is dry leaves the 402, and GET /health shows each relayer's balance
 *   `step`: in front of the middleware, for a payment that is final only after a block (onchain.js)
 * @param {Parameters<typeof generate>[1]} [o.deps] with `alchemyKey` (ALCHEMY_KEY) the API also serves Ethereum and Base;
 *   the key goes to their reads only, never into an answer or a log
 * @param {(line: string) => void} [o.log]
 * @param {string} [o.source] where the source of this running version is (AGPL-3.0-or-later, section 13)
 * @param {import('./build.js').Build} [o.build] which build this is (build.js); from the environment or git when not given
 * @param {string | null} [o.web] the built web UI (apps/web/dist); null: no UI
 * @param {{ max: number, windowMs: number }} [o.previewLimit] free previews per IP
 * @param {import('./mail.js').Mailer | null} [o.mailer] sends the files by mail when a request asks (`email`); null: not offered here
 * @param {import('./subscriptions.js').Store | null} [o.subscriptions] where subscriptions are kept (#20); null, or no mailer: not offered here
 * @param {import('./logos.js').LogoStore | null} [o.logos] where a preview's logo is kept for 24 hours (logos.js); null: the preview checks a picture and keeps none
 * @param {{ middleware: import('express').RequestHandler | null, info: Record<string, unknown> } | null} [o.testnet] the test
 *   route's paywall (paywall.js, createTestnetPaywall); null: the test route is off
 * @param {{ max: number, windowMs: number }} [o.testnetLimit] requests to the test route per IP, the 402s included
 * @param {number} [o.testnetMailsPerDay] the test route's mails per day, all callers together
 * @param {{ info: Record<string, unknown>, read: () => Promise<any> } | null} [o.ledger] the agent's revenue and cost ledger on
 *   Hedera (hedera-ledger.js): GET /ledger and /ledger.json; null: 404
 * @param {{ info: Record<string, unknown>, read: () => Promise<any> } | null} [o.testnetLedger] the test route's books beside a
 *   ledger on mainnet: shown on GET /ledger after the mainnet books, alone at GET /testnet/ledger(.json), and on GET /hackathon
 * @param {{ info: Record<string, unknown>, expected: Record<string, string>, read: () => Promise<any> } | null} [o.ens] this agent's ENS
 *   name (ens-card.js): GET /ens.json, and on GET /hackathon; null: 404
 * @param {string} [o.videoUrl] the demo video, linked on GET /hackathon
 * @param {string} [o.filmDir] a folder with film.mp4 (and film.vtt, poster.jpg): the demo video, served by this
 *   instance at /hackathon/film.mp4 and shown on GET /hackathon, so watching it asks no third party
 * @param {{ agentId: number, agentRegistry: string }[]} [o.registrations] the agent's entries in ERC-8004 registries
 *   (ERC8004_REGISTRATIONS), named in its registration file at GET /.well-known/agent-registration.json
 * @param {string} [o.marketUrl] the agent's page on the NEAR AI Agent Market (MARKET_LISTING_URL), named in the
 *   registration file and /llms.txt; unset: named nowhere
 * @param {string} [o.x402scanUrl] the agent's resource page on x402scan (X402SCAN_URL), named in the registration
 *   file and in the page's list of directories; unset: named nowhere
 * @param {string} [o.publicUrl] this instance's public origin, e.g. https://eigenbeleg.le-space.de, for the share
 *   cards' absolute URLs; unset: taken from the request's Host (and X-Forwarded-Proto)
 * @param {ReturnType<typeof import('./invoices.js').createInvoices> | null} [o.invoices] the invoices (#124, invoices.js): one
 *   for every request paid with x402 on a mainnet network, in the answer and at GET /invoice/<transaction>?key=…;
 *   null: none is issued here, and every text says "on request" as before
 * @param {{ max: number, windowMs: number }} [o.invoiceLimit] fetches of an invoice per IP
 * @param {boolean} [o.mcp] serve the API as an MCP server at POST /mcp (mcp.js; MCP_ENABLED): the same routes as
 *   tools, named in the registration file, GET / and /llms.txt; false: 404, and named nowhere
 * @param {ReturnType<typeof createControl>} [o.control] the proof of control (#145, control.js): its secret
 *   (CONTROL_SECRET) and how it reads NEAR's RPC and Hedera's Mirror Node; a fresh secret and `deps`' fetch when not given
 */
/** Where to get help; what to send is on the page (/ui/#hilfe). */
/**
 * The test phase, said wherever documents are offered or delivered (AGB sections 3 and 9a): in GET /,
 * /llms.txt, the preview, the answer with the documents, and as a header on the paid request.
 */
export const PILOT_NOTICE = PILOT_NOTICES.en;

export const SUPPORT = Object.freeze({
	help: 'eigenbeleg@le-space.de',
	payments: 'support@le-space.de',
	security: SECURITY_MAIL,
	policy: SECURITY_PATH,
	page: '/ui/#hilfe',
	never: 'Le Space never asks for a seed phrase, passkey, private key or token'
});

/** Where the terms of business are: a folded section of the web UI. */
export const TERMS_PATH = '/ui/#agb';

/**
 * What a browser's visit to / keeps on its way to /ui/: the page's own parameters, `lang` (de, en)
 * and `chain` (a building block's id, #162), each only in its plain form; everything else is dropped.
 * @param {Record<string, unknown>} query Express's parsed query
 */
export function uiQuery(query) {
	const params = new URLSearchParams();
	if (query.lang === 'de' || query.lang === 'en') params.set('lang', query.lang);
	if (typeof query.chain === 'string' && /^[a-z0-9-]{1,32}$/.test(query.chain)) params.set('chain', query.chain);
	const q = params.toString();
	return q ? `?${q}` : '';
}

export function createApp({
	paywall,
	deps: given = {},
	log = (l) => console.log(l),
	source = 'https://github.com/Le-Space/eigenbeleg-agent',
	build = apiBuild(),
	web = WEB_DIST,
	previewLimit = { max: 10, windowMs: 60_000 },
	mailer = null,
	subscriptions = null,
	logos = null,
	relayerWatch = null,
	sales = null,
	testnet = null,
	testnetLimit = { max: 30, windowMs: 3_600_000 },
	testnetMailsPerDay = TESTNET_MAILS_PER_DAY,
	ledger = null,
	testnetLedger = null,
	ens = null,
	videoUrl,
	filmDir,
	registrations = [],
	marketUrl,
	x402scanUrl,
	publicUrl,
	invoices = null,
	invoiceLimit = { max: 10, windowMs: 60_000 },
	mcp = false,
	control: controlGiven
}) {
	// The blocks this instance serves: the keyless ones, and Ethereum and Base where an Alchemy key is set.
	const blocks = blocksFor(given);
	const deps = { ...given, blocks };
	const control = controlGiven ?? createControl({ fetch: given.fetch, endpoints: given.endpoints, now: given.now });
	/**
	 * The host a challenge names and a NEAR wallet signs for: this instance's, as the requester reaches it.
	 * @param {import('express').Request} req
	 */
	const controlDomain = (req) => {
		const o = origin(req, publicUrl);
		if (!o) throw new RequestError('control: this request names no plain host (Host header), so no challenge can name it');
		return new URL(o).host.toLowerCase();
	};
	/** Invoices are written for payments this server settles with x402; PingPay and a chain's own coin get none. */
	const billing = invoices && (paywall.info.mode === 'x402' || paywall.info.mode === 'near') ? invoices : null;
	/** Subscriptions need somewhere to keep them and a way to send them. */
	const subs = mailer && subscriptions ? subscriptions : null;
	const today = () => (deps.now?.() ?? new Date()).toISOString().slice(0, 10);
	/**
	 * A body that names a preview's picture (`issuerLogoId`) becomes one that carries it. The id is
	 * the key to the picture and goes nowhere else: not into the job, an answer or a log line.
	 * @param {any} body
	 */
	const withKeptLogo = async (body) => {
		if (!body || typeof body !== 'object' || Array.isArray(body) || body.issuerLogoId === undefined || body.issuerLogoId === null) return body;
		if (body.issuerLogo !== undefined && body.issuerLogo !== null) throw new RequestError('issuerLogoId: either the id a preview answered with or issuerLogo, not both');
		if (!logos) throw new RequestError('issuerLogoId: this instance keeps no pictures; send the file as issuerLogo');
		const kept = await logos.get(body.issuerLogoId);
		if (!kept) throw new RequestError('issuerLogoId: no such picture (a preview\'s picture is kept for 24 hours); send the file as issuerLogo');
		const { issuerLogoId: _id, ...rest } = body;
		return { ...rest, issuerLogo: kept.bytes };
	};
	/** Payments in a chain's own coin, where this instance offers one (paywall.js, onchain.js). */
	const coins = /** @type {{ network: string, name: string, asset: string, price: string, prices?: { eigenbelege: string, kontoauszug: string, beide: string }, payTo: string, confirmations: number, wait: string, redeemableDays: number, explorer: string, servers: string[], perOrder: boolean, orderHeader: string | null, orderHours: number }[]} */ (/** @type {any} */ (paywall.info).coins ?? []);
	// The paywall, with a network whose relayer is dry out of the 402 (relayer-watch.js).
	const paid = paywall.middleware && relayerWatch ? relayerWatch.guard(paywall.middleware) : paywall.middleware;
	/**
	 * Tells the operator of a paid request once its answer is out (sales-notices.js): only what was
	 * bought, for which chain, and what we were paid; settled means a PAYMENT-RESPONSE (x402) or a
	 * payment in a chain's own coin. Never awaited, never a customer's data.
	 * @param {import('express').Request} req @param {import('express').Response} res
	 * @param {{ route: 'documents' | 'subscription' | 'testnet', chain: string, network: string, document: string, months?: number }} what
	 */
	const toldOfSale = (req, res, what) => {
		if (!sales) return;
		res.on('finish', () => {
			if (res.statusCode >= 300) return;
			const settled = res.getHeader('payment-response');
			const payment = settled ? paymentOf(req.get('payment-signature') ?? req.get('x-payment')) : res.locals.paidOnchain ? { network: 'doichain', paid: 'DOI' } : null;
			if (payment) sales.sale({ ...what, payNetwork: payment.network, paid: payment.paid });
		});
	};
	/** @param {import('express').Request} req */
	const paysWith = (req) => Boolean(req.get('payment-signature') || req.get('x-payment'));
	/**
	 * The buyer's country for the invoice, where the body names one (`payer.country`): an ISO 3166-1 code, checked
	 * before anything is paid. Without one the invoice takes the country the address ends on, else DE.
	 * @param {any} body
	 */
	const payerCountry = (body) => {
		const c = body?.payer?.country;
		if (c === undefined || c === null) return undefined;
		if (typeof c !== 'string' || !isCountryCode(c)) throw new RequestError('payer.country: an ISO 3166-1 alpha-2 code such as DE or AT (optional; the buyer\'s country on the invoice)');
		return c;
	};
	/**
	 * Before the payment is settled: what its invoice will say (invoices.js, draft), with the day's euro rate of
	 * the token the payer chose. Kept in res.locals for `invoiced`, which issues it after the settlement. Nothing
	 * where this instance writes no invoices, the request carries no payment, or it pays on a testnet.
	 * @param {import('express').Request} req @param {import('express').Response} res
	 * @param {{ payer: { name: string, address: string }, service: { title: string, details: string[] }, kept: Record<string, unknown>, language?: 'de' | 'en' }} what
	 * @throws when the token has no euro rate today: the caller answers 502, and nothing is charged
	 */
	const draftInvoice = async (req, res, what) => {
		if (!billing || !paysWith(req)) return;
		let accepted;
		try {
			accepted = JSON.parse(Buffer.from(String(req.get('payment-signature') ?? req.get('x-payment')), 'base64').toString('utf8'))?.accepted;
		} catch {
			return;
		}
		if (!accepted || !Object.hasOwn(PAID_IN, String(accepted.network))) return;
		res.locals.invoiceDraft = await billing.draft({ network: String(accepted.network), amount: String(accepted.amount ?? ''), country: payerCountry(req.body), ...what });
	};
	/** What an invoice's service line says of the documents. @param {string} document @param {string} chain @param {'de' | 'en'} lang */
	const documentName = (document, chain, lang) => {
		const statement = isUsageStatement(chain) ? (lang === 'de' ? 'Verbrauchsauszug' : 'usage statement') : lang === 'de' ? 'Kontoauszug' : 'account statement';
		const receipts = lang === 'de' ? 'Eigenbelege' : 'self-issued receipts';
		return document === 'kontoauszug' ? statement : document === 'eigenbelege' ? receipts : `${receipts} ${lang === 'de' ? 'und' : 'and'} ${statement}`;
	};
	/** @param {number} n @param {'de' | 'en'} lang */
	const addressCount = (n, lang) => (lang === 'de' ? `${n} Blockchain-Adresse${n === 1 ? '' : 'n'}` : `${n} blockchain address${n === 1 ? '' : 'es'}`);
	/**
	 * The invoice as the JSON answers carry it: number, amounts, the file, and how to fetch it again.
	 * @param {{ number: string, key: string, pdf: Uint8Array, date: string, eur: { net: string, vat: string, gross: string }, url: string }} inv
	 */
	const invoiceField = (inv) => ({
		number: inv.number,
		date: inv.date,
		currency: 'EUR',
		net: money(inv.eur.net, 'en').replace('EUR ', ''),
		vat: money(inv.eur.vat, 'en').replace('EUR ', ''),
		gross: money(inv.eur.gross, 'en').replace('EUR ', ''),
		format: 'ZUGFeRD / Factur-X: PDF/A-3b with the EN 16931 XML (factur-x.xml) embedded',
		file: `${inv.number}.pdf`,
		pdf: Buffer.from(inv.pdf).toString('base64'),
		url: inv.url,
		key: inv.key,
		note: 'Keep the url (or the transaction hash and the key): it gives this invoice again, free, without a payment. The key is shown only here; the transaction hash alone opens nothing.'
	});
	/**
	 * In front of the paywall on the paid routes: holds the answer back until the payment is settled (the x402
	 * middleware settles after the route and only then lets the answer out), then issues the invoice of that
	 * payment and puts it into the answer: a field of a JSON answer, a file of a ZIP (res.locals.withInvoice makes
	 * the body again), and for every format the headers X-Eigenbeleg-Invoice (the number) and
	 * X-Eigenbeleg-Invoice-Url (where it is fetched again). An answer that was not settled (a 402, a 4xx, a 5xx)
	 * passes unchanged and uses no number. Should issuing fail after the money moved, the documents still go
	 * out, the header says so, and the log names the transaction for the operator.
	 * @type {import('express').RequestHandler}
	 */
	const invoiced = (req, res, next) => {
		if (!billing || !paysWith(req)) return next();
		const original = { writeHead: res.writeHead.bind(res), write: res.write.bind(res), end: res.end.bind(res) };
		/** @type {Buffer[]} */
		const chunks = [];
		/** @type {any[] | null} */
		let head = null;
		let ended = false;
		const keep = (/** @type {any} */ chunk, /** @type {any} */ encoding) => {
			if (chunk && typeof chunk !== 'function') chunks.push(typeof chunk === 'string' ? Buffer.from(chunk, typeof encoding === 'string' ? /** @type {BufferEncoding} */ (encoding) : 'utf8') : Buffer.from(chunk));
		};
		const finish = async () => {
			let body = Buffer.concat(chunks);
			const draft = res.locals.invoiceDraft;
			const settled = res.getHeader('payment-response');
			if (draft && settled && res.statusCode < 300) {
				let transaction = '';
				try {
					const receipt = JSON.parse(Buffer.from(String(settled), 'base64').toString('utf8'));
					transaction = String(receipt?.transaction ?? '');
					if (receipt?.network !== draft.network) throw new Error(`settled on ${receipt?.network}, priced for ${draft.network}`);
					// The operator's own agent paying its own API is no sale: no invoice, nothing kept (invoices.js).
					if (billing.isOwn(receipt?.payer)) throw new OwnPayment();
					const inv = await billing.issue(draft, transaction);
					const url = `${origin(req, publicUrl)}/invoice/${encodeURIComponent(transaction)}?key=${inv.key}`;
					res.setHeader('X-Eigenbeleg-Invoice', inv.number);
					res.setHeader('X-Eigenbeleg-Invoice-Url', url);
					const again = res.locals.withInvoice?.({ ...inv, url });
					if (again) {
						body = Buffer.from(again);
						res.setHeader('Content-Length', String(body.length));
						res.removeHeader('ETag');
					}
					// The files by mail: the invoice goes with them.
					res.locals.mail?.attachments.push({ filename: `${inv.number}.pdf`, content: Buffer.from(inv.pdf), contentType: 'application/pdf' });
				} catch (e) {
					if (e instanceof OwnPayment) res.setHeader('X-Eigenbeleg-Invoice', 'none; the operator\'s own payment');
					else {
						log(`${new Date().toISOString()} invoice not issued for the settled payment ${TRANSACTION.test(transaction) ? transaction : '(no transaction)'}: ${redact(/** @type {Error} */ (e)?.message ?? e).slice(0, 200)}`);
						res.setHeader('X-Eigenbeleg-Invoice', `not issued; write to ${SUPPORT.payments} with the transaction hash`);
					}
				}
			}
			Object.assign(res, original);
			if (head) res.writeHead(.../** @type {[number]} */ (head));
			res.end(body);
		};
		res.writeHead = /** @type {any} */ ((/** @type {any[]} */ ...args) => {
			head = args;
			res.statusCode = args[0];
			return res;
		});
		res.write = /** @type {any} */ ((/** @type {any} */ chunk, /** @type {any} */ encoding) => (keep(chunk, encoding), true));
		res.end = /** @type {any} */ ((/** @type {any} */ chunk, /** @type {any} */ encoding) => {
			if (ended) return res;
			ended = true;
			keep(chunk, encoding);
			void finish();
			return res;
		});
		next();
	};
	const app = express();
	app.disable('x-powered-by');
	// The paywalls match the exact path: `/eigenbeleg/` or `/EIGENBELEG` must not
	// reach the paid route around them.
	app.set('case sensitive routing', true);
	app.set('strict routing', true);
	app.use((req, res, next) => {
		const t0 = Date.now();
		// As it came: GET /eigenbeleg is handed on as a POST (below).
		const method = req.method;
		res.setHeader('X-Content-Type-Options', 'nosniff');
		res.setHeader('Cache-Control', 'no-store');
		res.on('finish', () => log(`${new Date().toISOString()} ${method} ${req.path} ${res.statusCode} ${Date.now() - t0}ms`));
		next();
	});
	// The MCP server's tools ask this server's own routes (mcp.js). Such a request carries this process's secret
	// and counts for the caller it stands for: the caller's IP for the limits, the caller's scheme for the links.
	// Without the secret the two headers mean nothing.
	const internal = randomBytes(32);
	if (mcp)
		app.use((req, _res, next) => {
			const given = Buffer.from(req.get(INTERNAL_HEADER) ?? '', 'hex');
			if (given.length === internal.length && timingSafeEqual(given, internal)) {
				Object.defineProperty(req, 'ip', { value: req.get(INTERNAL_IP_HEADER) ?? '', configurable: true });
				Object.defineProperty(req, 'protocol', { value: req.get('x-forwarded-proto') === 'https' ? 'https' : 'http', configurable: true });
			}
			next();
		});

	// Content negotiation: a browser (Accept: text/html) is sent to the UI;
	// agents, curl and fetch (application/json, */* or nothing) get the JSON.
	app.get('/', (req, res) => {
		res.vary('Accept');
		if (hasUi && req.accepts(['json', 'html']) === 'html') {
			res.redirect(302, `/ui/${uiQuery(req.query)}`);
			return;
		}
		res.json({
			service: 'eigenbeleg',
			pilot: PILOT_NOTICE,
			// Which build answers: the version, and the commit with its instant (build.js).
			...buildFields(build),
			what: 'Eigenbelege (self-issued proofs of payment, never invoices) for the payments of own blockchain addresses, as PDF/A-2b and CSV',
			endpoint: 'POST /eigenbeleg',
			preview: 'POST /eigenbeleg/preview (free; the same body without payer)',
			challenge: 'POST /eigenbeleg/challenge (free; the same body as the paid request): per address a challenge to sign with the account\'s key, for control',
			ui: hasUi ? '/ui/' : null,
			people: 'the web UI does everything in the browser, free; nothing is sent to this API',
			customers: `businesses only (§ 14 BGB): the paid API sells to businesses under its terms of business, ${TERMS_PATH} on this host; prices include ${VAT}% German VAT; ${billing ? 'an e-invoice (ZUGFeRD / Factur-X) comes with every request paid with x402, see invoice' : 'invoice on request (contact@le-space.de, with the transaction hash)'}. Private persons use the web UI, free.`,
			invoice: billing
				? {
						what: INVOICE_WHAT,
						where: 'format json: the field invoice { number, date, net, vat, gross, pdf (base64), url, key }; format zip: the file <number>.pdf after the notice; every format: the headers X-Eigenbeleg-Invoice (the number) and X-Eigenbeleg-Invoice-Url; with email, attached to the mail',
						again: `GET /invoice/<transaction hash>?key=<key>: the same PDF, free, without a payment (&format=xml: the XML alone). The key is in the paid answer only; the hash alone opens nothing; at most ${invoiceLimit.max} tries per ${Math.round(invoiceLimit.windowMs / 60_000)} minute(s) per IP; no listing`,
						buyer: 'the request\'s payer (name, address); the country is DE unless payer.country (ISO 3166-1 alpha-2) or the address\'s last line names another',
						none: 'the preview, the test route, a refused request, a payment that did not settle',
						kept: INVOICE_KEPT
					}
				: 'on request: e-mail to contact@le-space.de with the payment\'s transaction hash and the billing address',
			terms: TERMS_PATH,
			support: SUPPORT,
			agents: '/llms.txt',
			openapi: '/openapi.json',
			registration: { erc8004: REGISTRATION_PATH, registrations },
			...(mcp ? { mcp: `POST ${MCP_PATH} (Model Context Protocol, Streamable HTTP, stateless): the same routes as tools: preview, challenge, chains, offer (free) and buy (paid with x402, the payment in the call's _meta["x402/payment"])` } : {}),
			payment: paywall.info,
			request: {
				chain: 'near',
				network: 'mainnet | testnet (where the payments were made)',
				addresses: ['own-account.near'],
				period: { month: 'YYYY-MM' },
				format: 'pdf | csv | json (all files, PDFs base64) | zip (all files, HINWEIS.txt or NOTICE.txt first)',
				document: 'eigenbelege (default; one per transaction) | kontoauszug (per address) | beide (format json only)',
				payer: { name: 'Wolkenfabrik Hosting GmbH', address: 'Musterstraße 1\n12345 Beispielstadt', ...(billing ? { country: 'DE (optional, ISO 3166-1 alpha-2: the buyer\'s country on the invoice)' } : {}) },
				number: 'EB-2026-001 (optional, from your own range)',
				includeKinds: 'optional, none by default: kinds to put on an Eigenbeleg all the same, of the chain\'s kinds in GET /blocks (e.g. ["fee", "storage"]). By default an Eigenbeleg only for value consumed where nobody invoices; fees, rewards, own transfers, swaps and refundable deposits are documented by the Kontoauszug. With no kind (and no whole month of consumption on aleph, filecoin-pay, akash), document eigenbelege is refused (422, code no-eigenbeleg-needed) before any payment, and beide gives the Kontoauszug alone at its price',
				logo: 'true | false (optional: the chain\'s mark, small, beside the title)',
				chart: 'true | false (optional, default true: the diagram above a statement\'s bookings – the balance, or the consumption per day)',
				currency: `${CURRENCIES.join(' | ')} (optional, default EUR: the currency of the documents, ISO 4217)`,
				issuerLogo: 'optional: the payer\'s own logo, a PNG or JPEG file as base64 text (at most 512 kB), drawn top right in the head of every Eigenbeleg (a Kontoauszug carries none); never logged, see llms.txt for what is kept',
				issuerLogoId: logos ? 'optional, instead of issuerLogo: the id POST /eigenbeleg/preview answered with for a picture sent there, within 24 hours' : null,
				email: mailer ? 'belege@example.org (optional: the files also by mail, for a document management system\'s inbox)' : null,
				documentLanguage: 'de | en (optional, default de: the language of the documents – German for German bookkeeping, or English)',
				language: 'en | de (optional, default en: the language of the mail; the documents\' is documentLanguage)',
				control: `optional, a Kontoauszug on ${CONTROL_CHAINS.filter((c) => blocks[c]).join(', ')}: { "<address>": { message, signature, publicKey (NEAR) } }, the challenge of POST /eigenbeleg/challenge signed with the account's key; checked before the 402; the statement says that control was shown (or that it was not); see llms.txt`
			},
			mail: mailer ? 'the files by mail to the request\'s email, once the payment is settled; the address is used for that one mail' : 'not offered by this instance',
			subscription: subs
				? {
						endpoint: 'POST /eigenbeleg/subscribe',
						what: `${MONTHS} monthly Kontoauszüge (Aleph: Verbrauchsauszüge) by mail, each from the 2nd of the month for the month before, paid once`,
						months: `POST /eigenbeleg/subscribe/<months>: the same for 1 to ${MONTHS} months in advance, at months × the price of one request`,
						request: 'the body of POST /eigenbeleg with email, without period (document: kontoauszug by default; eigenbelege or beide too)',
						price: /** @type {any} */ (paywall.info).subscription ?? null,
						cancel: 'the link in every mail deletes the subscription; no refund of the remaining months',
						privacy: 'chain, addresses, payer (with the logo, if one was sent), e-mail address and options are kept encrypted until the last statement or the cancellation, then deleted'
					}
				: 'not offered by this instance',
			testnet: testnet
				? { ...testnet.info, what: TESTNET_WHAT, limits: testnetLimits(testnetLimit, testnetMailsPerDay) }
				: 'not offered by this instance',
			ledger: ledger ? { ...ledger.info, page: 'GET /ledger', json: 'GET /ledger.json', what: LEDGER_WHAT } : 'not kept by this instance',
			...(testnetLedger ? { testnetLedger: { ...testnetLedger.info, page: 'GET /testnet/ledger', json: 'GET /testnet/ledger.json', what: LEDGER_WHAT } } : {}),
			ens: ens ? { ...ens.info, json: 'GET /ens.json', what: ENS_WHAT } : 'no name set for this instance',
			blocks: describeBlocks(blocks),
			privacy: `${billing ? `Nothing is stored beyond the request, except the invoice of a paid request: ${INVOICE_KEPT}. L` : 'Nothing is stored beyond the request; l'}ogs hold method, path, status and duration only. An e-mail address goes into that one mail and nowhere else. A proof of control (challenge, signature, public key) goes onto the statement and nowhere else; a challenge is kept nowhere.${logos ? ' A logo sent with the free preview is kept encrypted for 24 hours, then deleted.' : ''}${subs ? ' A subscription is the one exception: see subscription.privacy.' : ''}${coins.length ? ` Of a payment in ${coins.map((c) => c.asset).join(', ')} the transaction id, amount and time and a SHA-256 hash of the request are kept, so that it is redeemed once; the paying address is public on the chain.` : ''}`,
			data: 'Powered by NearBlocks.io APIs; EUR rates: the price at 00:00 UTC from CoinGecko, else the day\'s VWAP from Kraken (@le-space/rates).',
			license: 'AGPL-3.0-or-later',
			source
		});
	});
	const hasUi = Boolean(web && existsSync(`${web}/index.html`));
	// The ERC-8004 registration file, made from this instance's settings: served at REGISTRATION_PATH, and the
	// source of the page's list of directories (directories.js), so the two name the same entries.
	/** @param {string} base */
	function registrationFile(base) {
		return agentRegistration({ base, payment: /** @type {Record<string, any>} */ (paywall.info), ens: ens?.info ?? null, registrations, market: marketUrl, x402scan: x402scanUrl, email: SUPPORT.help, source, subscriptions: Boolean(subs), logos: Boolean(logos), invoices: Boolean(billing), mcp });
	}
	const usdfc = /** @type {any[]} */ (/** @type {any} */ (paywall.info).accepts ?? []).some((a) => a.network === 'eip155:314');
	if (hasUi) mountUi(app, /** @type {string} */ (web), publicUrl, { doi: coins.some((c) => c.asset === 'DOI'), usdfc, invoice: Boolean(billing), directories: () => listingsFrom(registrationFile(publicUrl ?? '')) });
	// For tools and agents that read a description instead of prose (describe.js).
	app.get('/openapi.json', (req, res) => {
		res.setHeader('Cache-Control', 'public, max-age=3600');
		res.json(openapi({ base: origin(req, publicUrl), payment: /** @type {Record<string, unknown>} */ (paywall.info), chains: Object.keys(blocks), terms: TERMS_PATH, source, subscriptions: Boolean(subs), invoices: Boolean(billing), build }));
	});
	// For agent registries (ERC-8004, agent-registration.js): the file the registry entry points to, and the
	// domain check of the same ERC. Made from this instance's settings, like GET / and /llms.txt.
	app.get(REGISTRATION_PATH, (req, res) => {
		res.setHeader('Cache-Control', 'public, max-age=3600');
		res.setHeader('Access-Control-Allow-Origin', '*');
		res.json(registrationFile(origin(req, publicUrl)));
	});
	// For agents that work through tools (mcp.js): the routes of this API as an MCP server.
	if (mcp) {
		const server = createMcp({ secret: internal.toString('hex'), version: build.version, notice: PILOT_NOTICE, terms: TERMS_PATH, base: (req) => origin(req, publicUrl) });
		app.post(MCP_PATH, express.json({ limit: BODY_WITH_LOGO, type: () => true }), server, (/** @type {any} */ _err, /** @type {any} */ _req, /** @type {any} */ res, /** @type {any} */ _next) => {
			res.status(400).json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error: the body is not JSON, or too large' } });
		});
		app.all(MCP_PATH, server);
	} else app.all(MCP_PATH, (_req, res) => res.status(404).json({ error: 'this instance serves no MCP endpoint' }));
	// For x402 catalogues (x402scan's discovery document; it prefers /openapi.json and its x-payment-info): the
	// paid route of this instance. The subscription is left out: its price depends on the months.
	app.get('/.well-known/x402', (req, res) => {
		if (paywall.info.mode !== 'x402') return res.status(404).json({ error: 'no x402 paywall on this instance' });
		res.setHeader('Cache-Control', 'public, max-age=3600');
		res.setHeader('Access-Control-Allow-Origin', '*');
		res.json({ version: 1, resources: [`${origin(req, publicUrl)}/eigenbeleg`] });
	});
	// For agents (llms.txt convention): what is sold, the price, the x402 flow, and where people go instead.
	app.get('/llms.txt', (req, res) => {
		const p = /** @type {Record<string, unknown>} */ (paywall.info);
		const accepts = /** @type {{ network: string, name: string, asset: string, price: string, prices?: { eigenbelege: string, kontoauszug: string, beide: string }, payTo: string, facilitator?: string }[]} */ (p.accepts ?? []);
		// The price follows the body's document: eigenbelege (the default), kontoauszug, or beide (the sum).
		const perDoc = (/** @type {{ price: string, prices?: { eigenbelege: string, kontoauszug: string, beide: string } }} */ a) => (a.prices ? byDocument(a.prices) : a.price);
		const byDoc = [...accepts, ...coins].some((a) => a.prices && byDocument(a.prices) !== a.prices.eigenbelege);
		const price =
			p.mode === 'x402'
				? `USDC on ${accepts.map((a) => `${a.name} (${a.network})${/^USDFC\b/.test(a.asset) ? ', in USDFC' : ''}: ${perDoc(a)} to ${a.payTo}`).join('; ')}. The payer picks one of the 402's accepts and pays no gas on any: this API's relayer pays it, or the network's facilitator`
				: p.mode === 'none'
					? 'free (development mode)'
					: `paid via ${p.mode}`;
		// A coin beside USDC is named in the same line, so an agent that skims sees every way to pay.
		const orCoins = coins.length ? `; or ${coins.map((c) => `${perDoc(c)} on ${c.name} (below, "Paying in ${c.asset}")`).join('; ')}` : '';
		const pricing = byDoc ? ` The price follows the body's \`document\`: \`eigenbelege\` (the default), \`kontoauszug\`, or \`beide\` (both, the sum of the two); the 402 names the price of the request sent.` : '';
		// Who settles, where it is not this server: a hosted facilitator per network, as GET / names it (paywall.js).
		// Said because it gets the payment: Blocky402 on Hedera, and with a CDP API key Coinbase on Base (paywall.js).
		const hostOf = (/** @type {string} */ url) => {
			try {
				return new URL(url).host;
			} catch {
				return url;
			}
		};
		const hostedOffers = accepts.filter((a) => typeof a.facilitator === 'string' && a.facilitator);
		const coinbase = hostedOffers.some((a) => /(^|\.)coinbase\.com$/.test(hostOf(/** @type {string} */ (a.facilitator))));
		const settledBy = hostedOffers.length
			? ` A payment on ${hostedOffers.map((a) => `${a.name} is verified and settled by a hosted facilitator (${hostOf(/** @type {string} */ (a.facilitator))})`).join(', one on ')}: it gets the signed payment (paying account, recipient, amount) with this route's address and description, never the request's body.${coinbase ? " Coinbase's facilitator also screens the paying and the receiving address (sanctions lists, transaction risk) and may decline a payment; nothing is charged then, and the 402's other networks remain." : ''}`
			: '';
		/** @type {any} */
		const sub = p.subscription;
		// How to sign, only for the networks this instance offers.
		const near = accepts.some((a) => a.network.startsWith('near:'));
		const evmOffers = accepts.filter((a) => a.network.startsWith('eip155:'));
		const evm = evmOffers.length > 0;
		const usdfc = evmOffers.some((a) => /^USDFC\b/.test(a.asset));
		const hedera = accepts.some((a) => a.network === 'hedera:mainnet');
		const signs = [
			near ? 'On NEAR: one NEP-366 delegate action with one `ft_transfer` of USDC (the payer needs USDC and a USDC storage registration, no NEAR).' : '',
			evm ? `On ${evmOffers.map((a) => a.name).join(' or ')}: one EIP-3009 \`transferWithAuthorization\` of USDC${usdfc ? ' (on Filecoin of USDFC)' : ''} (the payer needs the token, no ${usdfc ? 'ETH or FIL' : 'ETH'}).` : '',
			hedera ? "On Hedera (@x402/hedera): a TransferTransaction of USDC to payTo whose fee payer is the 402's `extra.feePayer`; the facilitator pays the fee, so the payer needs only the USDC, and its account must be associated with the token." : ''
		].filter(Boolean).join(' ');
		const clients = [near ? '@x402/near' : '', evm ? '@x402/evm' : '', hedera ? '@x402/hedera' : ''].filter(Boolean).join(' or ') || '@x402/near or @x402/evm';
		const base = origin(req, publicUrl);
		const stamp = [build.version ? `version ${build.version}` : '', build.commit ? `commit ${build.commit.slice(0, 12)} of ${build.date.slice(0, 10)}` : ''].filter(Boolean).join(', ');
		res.type('text/plain; charset=utf-8').send(`# Eigenbeleg API
${stamp ? `\nThis instance: ${stamp}.\n` : ''}
> Eigenbelege (self-issued proofs of payment for German bookkeeping; never invoices) and account statements (Kontoauszüge) for a person's own blockchain addresses: an Eigenbeleg only where value was consumed and nobody invoices; network fees, rewards, own transfers, swaps and deposits are documented by the Kontoauszug. PDF/A-2b and CSV, with the EUR rate of each payment's day and its source. Paid per request with x402.

People use the web UI at ${base}/ui/ instead: it does everything in their browser, for free, and sends nothing here. This API is for agents acting for someone.

**Test phase (pilot).** ${PILOT_NOTICE.replace(/^Test phase \(pilot\): t/, 'T')} Tell the person so with every delivery; never present the documents as checked.

**Businesses only.** The paid API sells to businesses (§ 14 BGB, German Civil Code) under its terms of business: ${base}${TERMS_PATH} (German binding, English for reading). By paying, the customer confirms they act for their business; buy only for someone who does. Private persons use the web UI, free. Prices include ${VAT}% German VAT; ${billing ? 'an e-invoice comes with every request paid with x402 (below, "Invoice")' : "an invoice comes on request (e-mail to contact@le-space.de with the payment's transaction hash and the billing address)"}.

## Buy

- POST ${base}/eigenbeleg/preview: free, the same body without \`payer\`; counts and totals, no files. Check here first.
- POST ${base}/eigenbeleg/challenge: free, the same body as the paid request: per address a challenge for \`control\`, the optional proof that the person controls the account (see the choices below).
- POST ${base}/eigenbeleg: ${price}${orCoins}.${pricing}${settledBy}${subs ? `\n- POST ${base}/eigenbeleg/subscribe: a subscription, ${MONTHS} monthly Kontoauszüge by mail, paid once: ${sub?.prices ? byDocument(sub.prices) : (sub?.price ?? 'see GET /')} (${MONTHS} × the price of one request for the document, unless set apart); POST ${base}/eigenbeleg/subscribe/<months> buys 1 to ${MONTHS} months in advance at months × the price of one request. The same body as POST /eigenbeleg with \`email\` and without \`period\`; \`document\` is kontoauszug by default. From the 2nd of each month the statement for the month before goes to that address; the answer and every mail carry the cancel link, which deletes everything (no refund of the remaining months). Chain, addresses, payer, e-mail address and options are kept encrypted until the last statement or the cancellation; ${billing ? 'beside that the API keeps only the invoices (below, "Invoice")' : 'everything else this API does stays unstored'}.` : ''}
  1. Send the body; the answer is 402 with a \`PAYMENT-REQUIRED\` header (base64 JSON, x402 v2, scheme \`exact\`).
  2. Sign what it asks for and send the same request again with \`PAYMENT-SIGNATURE\`.${signs ? ` ${signs}` : ''}
  3. The answer carries the files and \`PAYMENT-RESPONSE\` (the transaction)${billing ? ', and the invoice of the payment (below, "Invoice")' : ''}. If reading the chain fails, nothing is charged.
  Clients: @x402/fetch with ${clients} (JavaScript), or this repository's agent: npm run agent -- --help.
${coins.map((c) => `
### Paying in ${c.asset} (${c.name})

POST ${base}/eigenbeleg also takes ${perDoc(c)}${c.perOrder ? '' : ` to ${c.payTo}`}: the 402's accepts list it with scheme \`onchain\`, network ${c.network}, the amount in the smallest unit. A block takes its time, so this purchase has two steps; tell the person the documents come ${c.wait} after the payment.
  1. Sign a plain transaction that pays at least the amount to that address, with final sequence numbers. Do not broadcast it.
  2. Send the same request with \`PAYMENT-SIGNATURE\`: base64 JSON { "x402Version": 2, "accepted": <that entry of accepts, unchanged>, "payload": { "transaction": "<hex>" } }. This server ties the transaction to the request and broadcasts it. A transaction the network already knows is refused, because anybody could have copied it.
  3. The answer is 202 with the txid, an explorer link, the confirmations so far and \`Retry-After\`. Repeat the same request (the same header, or payload { "txid": "…" }) until it is 200 with the files and \`PAYMENT-RESPONSE\`; the documents are built after ${c.confirmations} confirmation(s).
  The payment belongs to this one request (the same body, byte for byte in its values) and stays redeemable for it for ${c.redeemableDays} days, also when reading the chain failed in between (502) or the same files are wanted again. A 402 on a repeat names the reason in the header's \`error\` (replaced, dropped, too small, another request). Not for subscriptions yet.${c.perOrder ? `
  From a wallet (a QR code) instead: send the request with the header \`${c.orderHeader}\`. The 402's offer then has a \`payTo\` that is this request's alone, the payment URI in \`extra.uri\` and \`extra.payBefore\` (${c.orderHours} hours). Let the person pay it, then send the same request, with that header, with \`PAYMENT-SIGNATURE\` and payload {} until it is 200: the payment is found at the address, no txid needed. Use the offer of that 402, unchanged, as \`accepted\`.` : ' Not from a wallet by itself: the transaction has to come through this server.'} Kept of the payment: txid, amount, time and a SHA-256 hash of the request${c.perOrder ? ' (and of an order its address, that hash and its time)' : ''}; the paying address is public on ${c.name}. Asked about it: ${c.servers.join(', ')} (ElectrumX; they see the transaction and this server's IP address, never the request).
`).join('')}${testnet ? `\n## Test (testnet)\n\n- POST ${base}/testnet/eigenbeleg: ${TESTNET_WHAT}. GET ${base}/testnet/blocks as well, so a client takes ${base}/testnet as its API base (this repository's agent: --api ${base}/testnet --network testnet). Paid like POST /eigenbeleg (x402 exact), with testnet money: ${testnetPrice(testnet)}.${testnetHedera(testnet)} ${testnetLimits(testnetLimit, testnetMailsPerDay)}. For developing and testing clients; no contract, no invoice, no value.\n` : ''}${ens ? `\n## The agent's ENS name\n\n- ${ens.info.name} (resolved on ${ens.info.resolvedOn}). GET ${base}/ens.json: ${ENS_WHAT}. This repository's agent takes it instead of a URL: --ens ${ens.info.name}.\n` : ''}${ledger ? `\n## The agent's ledger (Hedera)\n\n- GET ${base}/ledger (a page) and GET ${base}/ledger.json: ${LEDGER_WHAT}. Account ${ledger.info.account}, topic ${ledger.info.topic} on ${ledger.info.network}.${testnetLedger ? ` The test route's books, on ${testnetLedger.info.network}: GET ${base}/testnet/ledger and GET ${base}/testnet/ledger.json (account ${testnetLedger.info.account}, topic ${testnetLedger.info.topic}); GET ${base}/ledger shows both.` : ''}\n` : ''}${billing ? `
## Invoice

Every request paid with x402 (POST ${base}/eigenbeleg${subs ? ' and the subscription' : ''}) gets its invoice once the payment is settled: ${INVOICE_WHAT}
- Where: \`format\` json: the field \`invoice\` { number, date, net, vat, gross, pdf (base64), url, key }; \`format\` zip: the file <number>.pdf right after the notice; every format: the headers \`X-Eigenbeleg-Invoice\` (the number) and \`X-Eigenbeleg-Invoice-Url\`${mailer ? '; with `email`, attached to the mail' : ''}. Pass it on to the person with the documents: it is their receipt for what you paid.
- Again, free: GET ${base}/invoice/<transaction hash>?key=<key> (the \`url\` of the answer) returns the same PDF without a payment; \`&format=xml\` the XML alone. The key is shown once, in the paid answer, so keep the url. The transaction hash is public and opens nothing alone; a wrong key and an unknown hash get the same 404; at most ${invoiceLimit.max} tries per ${Math.round(invoiceLimit.windowMs / 60_000)} minute(s) per IP; there is no list of invoices.
- The buyer on it is the request's \`payer\` (name and address). Its country is DE unless \`payer.country\` (ISO 3166-1 alpha-2, e.g. "AT") or the address's last line names another; the VAT stays ${VAT}% German VAT either way.
- Kept: ${INVOICE_KEPT}. Tell the person so before buying.
- None for: the preview, the test route, a refused request (4xx) and a payment that did not settle. Should the header say \`not issued\`, the documents were delivered and the invoice follows by mail: write to ${SUPPORT.payments} with the transaction hash.
` : ''}
The same for tools: GET ${base}/openapi.json (OpenAPI 3.1); every 402 of POST /eigenbeleg also carries the body's JSON Schema and an example (the x402 bazaar extension). For agent registries: GET ${base}${REGISTRATION_PATH}, the agent's ERC-8004 registration file${registrations.length ? ` (registered as ${registrations.map((r) => `agent ${r.agentId} in ${r.agentRegistry}`).join(', ')})` : ''}.${p.mode === 'x402' ? ` For x402 catalogues: GET ${base}/.well-known/x402.` : ''}${mcp ? ` For agents that work through tools: the MCP server at POST ${base}${MCP_PATH} (Streamable HTTP, stateless) has the same routes as tools: preview, challenge, chains and offer, free, and buy, paid with x402 (the payment in the call's \`_meta["x402/payment"]\`, the settlement in the result's \`_meta["x402/payment-response"]\`); everything below holds for the tools as for the routes.` : ''}${marketUrl ? ` The same documents as a job on the NEAR AI Agent Market: ${marketUrl} (hired and paid there, under the market's terms).` : ''}

## Body

{
  "chain": ${describeBlocks(blocks).map((b) => `"${b.chain}"`).join(' | ')}   (GET ${base}/blocks lists them and their networks),
  "network": "mainnet" | "testnet",           where the payments were made,
  "addresses": ["own-account.near"],          one to ten own addresses,
  "period": { "month": "YYYY-MM" } or { "from": "YYYY-MM-DD", "to": "YYYY-MM-DD" }   finished days, at most 92,
  "format": "pdf" | "csv" | "json" | "zip", json: every file, PDFs base64; zip: every file, HINWEIS.txt first,
  "document": "eigenbelege" | "kontoauszug" | "beide",
  "payer": { "name": "…", "address": "street, postcode town"${billing ? ', "country": "DE"' : ''} }   printed on the documents${billing ? ' and, as the buyer, on the invoice, which is kept (see Invoice; country optional); never logged' : '; used for this response only, never stored or logged'},
  "number": "EB-2026-001",                    optional, first number of the payer's own range,
  "includeKinds": ["fee", "storage"],         optional, none by default: kinds to put on an Eigenbeleg all the same, of the chain's kinds in GET /blocks (fee, storage, transfer, call, swap; storage is NEAR's); see the choices below
  "logo": false,                              optional: the chain's mark, small, beside the title
  "tokens": ["0x…"],                         optional, solana (a mint), and ethereum and base only: contracts of tokens not in the chain's list to put on the Kontoauszug although only received; see the choices below
  "chart": true,                              optional, default true: the diagram above a statement's bookings (the balance, or the consumption per day)
  "currency": "EUR",                          optional, default EUR: the documents' currency, one of ${CURRENCIES.join(', ')} (ISO 4217); see the choices below
  "reference": { "DOI": { "eur": "0.05", "from": "2026-01-01" } }   optional, only for a chain whose asset has no published rate (doichain): the payer's own euro value per unit and the day it holds from; default 0.04 EUR per DOI for the whole period, printed as the default
  "issuerLogo": "iVBORw0KGgo…",               optional: the payer's own logo, a PNG or JPEG file as base64 text; see Notes
${logos ? '  "issuerLogoId": "…",                        optional, instead of issuerLogo: the id the preview answered with; see Notes\n' : ''}  "email": "belege@example.org",              optional${mailer ? '' : ' (not offered by this instance)'}: the files also by mail, once the payment is settled
  "documentLanguage": "de" | "en"             optional, default de: the language of the documents (German for German bookkeeping, or English); see the choices below
  "language": "en" | "de",                    optional, default en: the language of the mail (the documents' is documentLanguage)
  "control": { "<address>": { "message": "…", "signature": "…", "publicKey": "…" } }   optional, a Kontoauszug on ${CONTROL_CHAINS.filter((c) => blocks[c]).join(', ')}: the signed challenge of POST /eigenbeleg/challenge; see the choices below
}

## Choices to settle with the person

The request has choices that change what the person gets. Take each from what the person said. Where they said nothing, tell them the default you will use – or ask, when the answer is not obvious – before anything is bought: once, in one message, not question by question. Never make up the payer's name or address.

- **Which document** (\`document\`): \`eigenbelege\` (the default: one Eigenbeleg per payment, for value consumed without a receipt from the other side; see what goes on one below), \`kontoauszug\` (the account's statement: opening balance, every booking, closing balance; a wallet's network fees of a month, from two on, as one collective line "Netzwerkgebühren · n Transaktionen" with every fee in the annex, and each fee still a line of the CSV, column Sammelposten) or \`beide\`. "Receipts for my fees" means the kontoauszug, which documents fees (or eigenbelege with includeKinds fee, if the person insists); "a statement", "the balance" or "what did the account do" means kontoauszug; "everything for my bookkeeping" means beide. For \`aleph\` and \`filecoin-pay\` the statement is a Verbrauchsauszug.
- **Currency** (\`currency\`, EUR by default): the currency the books are kept in, as an ISO 4217 code: EUR, USD, CHF, GBP, SEK, NOK, DKK, PLN, CZK, HUF, RON, ISK, TRY or RUB. A value in another currency than EUR is the euro rate of the payment's day times that currency's official rate of the day (the ECB's euro reference rate, USD too; for RUB the Bank of Russia's; only the crypto leg is CoinGecko's or Kraken's), and every position names both. One currency per document, no second EUR column. Ask only when the person's books are not in EUR (a company in Switzerland, say); never convert the figures yourself. Doichain's reference value stays in EUR per DOI; in another currency it is taken times the euro in that currency on the day, and both are named.
- **The chain's logo** (\`logo\`, off by default): the network's mark, small, beside the title, to tell the documents of several chains apart. There is one for NEAR, Akash, Filecoin and Aleph Cloud; the other chains get none, without an error. It is the chain's mark, not the person's company logo: that is the next choice. Switch it on when the person asks for a logo or for documents that are easy to tell apart; otherwise mention it only if they ask what can be changed.
- **Their own logo** (\`issuerLogo\`, none by default): the logo of the person's company, top right in the head of every Eigenbeleg, beside or without the chain's mark; a Kontoauszug or Verbrauchsauszug carries none. Only a file the person gives you (PNG or JPEG, at most 512 kB; no SVG): never take one from the web or make one up. Ask for it once when the person wants their own documents to look like theirs or asks for "our logo"; otherwise mention it only if they ask what can be changed. Tell them before buying that a subscription with Eigenbelege keeps the picture until it ends (one of statements alone keeps none, as no statement draws it), and a preview keeps it for 24 hours.
- **Other tokens on Ethereum, Base and Solana** (\`tokens\`): the Kontoauszug has ETH and the listed tokens (GET /blocks), and every other ERC-20 token the address sent on, each in a section of its own named by its contract – the symbol is the token's own claim. A token the address only received (an airdrop, often spam) is left out unless the person names its contract here (up to 50). Such a token is valued by its contract only, CoinGecko or its Uniswap pool at the booking's block, else not at all. On \`solana\` the same holds for SPL tokens by their mint (base58): EURC and USDC are listed, another token is named by its mint and has no value. Ask only when the person mentions a token that is missing; never pick contracts yourself.
- **The diagram** (\`chart\`, on by default): above a statement's bookings, the balance over the period or the consumption per day. Only on statements, and none for a period of one day or without bookings. Switch it off when the person wants a plain statement, tables only, or the fewest pages.
- **Proof of control** (\`control\`, none by default; a Kontoauszug on ${CONTROL_CHAINS.filter((c) => blocks[c]).join(', ')}): chain data is public, so anyone can order a statement for any account, and without a proof it says "Kontrolle des Kontos: nicht nachgewiesen" (the holder is what the requester stated). Where the person holds the account's key and wants the statement to show it, ask POST /eigenbeleg/challenge with the very body you will pay for: per address it answers the \`message\` to sign, the standard and \`how\` (EIP-191 \`personal_sign\` on Ethereum and Base, NEP-413 \`signMessage\` with a full-access key on NEAR – its \`nep413\` gives recipient and nonce –, \`hedera_signMessage\` on Hedera, BIP-322 or BIP-137 on Bitcoin). The person signs it in their own wallet, unchanged; never ask for a seed phrase or private key. Send the same body with \`control\` within ten minutes. The proof is checked before the 402: a refused one is a 400 with a code (control-signature-invalid, control-challenge-expired, control-key-not-of-account, …) and costs nothing. The statement then says when and by which standard control was shown, with the public key and a QR code of the challenge and signature, so a tax adviser can check it without trusting this server. It shows control of the key at that moment, not who owns the account in law. Not in the preview, not in a subscription.
- **What goes on an Eigenbeleg** (\`includeKinds\`): an Eigenbeleg is only for value consumed where nobody invoices. Network fees are like a bank's fees and staking or mining rewards like interest: the Kontoauszug documents them; own transfers, swaps, wraps, bridges and refundable deposits (storage deposits, escrow) are no expense. So by default the month's consumption of Aleph credits, Filecoin Pay and Akash leases gets an Eigenbeleg (for whole finished months), and on NEAR, Ethereum and Base a payment to a contract that brought nothing back (a name registration, a service; the contract heuristic, shared with Belege as @le-space/classify: not to an own address, a known router, wrap or bridge, not refunded, not to an account without code – that one may invoice). Every CSV line names its reason, so the person can drop one; with none found, eigenbelege answers 422 \`no-eigenbeleg-in-period\` before settlement and \`beide\` gives the Kontoauszug alone with \`noEigenbeleg\`. Where there is no consumption and no heuristic – every other chain, or no whole month in the period – \`document\` eigenbelege is refused before any payment with 422 and \`code\` no-eigenbeleg-needed – "Für diesen Zeitraum ist kein Eigenbeleg nötig: Gebühren, Erträge, Depots und Tausch belegt der Kontoauszug" – and \`beide\` gives the Kontoauszug alone, at its price, with \`noEigenbeleg\` in the answer. Tell the person so and offer the Kontoauszug. Name kinds in \`includeKinds\` only when the person wants Eigenbelege for them all the same (their tax adviser asks for receipts for fees, say); transfers and contract calls are payments to someone who may have sent a receipt. With kinds named and none of them in the period, POST /eigenbeleg answers 422 (\`code\` no-eigenbeleg-in-period) and nothing is charged; the CSV names for every movement why it is or is not on an Eigenbeleg.
- **Language of the documents** (\`documentLanguage\`, German by default): \`de\` for German bookkeeping, or \`en\`: the same documents with English words, a decimal point and ISO dates, English throughout, the names too (Self-Issued Receipt, Account Statement, Usage Statement). Choose \`en\` when the person's books are kept in English or they cannot read German; a German tax office may ask for a translation of a document in another language (§ 87 AO), so for German books keep \`de\`. \`language\` is only the mail's.

After the preview, say what you are about to buy – document, period, these choices, the price – and buy only then.

## Notes

${blocks.base ? "- ethereum, base: ETH, USDC and ALEPH (the token Aleph Cloud is paid with) and the gas, read through this server's Alchemy key; the whole history of the address is read, so a busy address takes a while.\n" : ''}${blocks.doichain ? "- doichain (DOI, by the own address: dc1…, M… or N…, 6…): read from public ElectrumX servers of the Doichain network, and only from one on the valid chain. DOI has no published rate and no price feed is asked for it: the payer's own value goes in \`reference\` (EUR per DOI, from a day on), which the documents name as a reference value of the payer, not an exchange rate. Without it the documents take the default of 0.04 EUR per DOI for the whole period, named as the default (eigenbeleg-agent), not as an exchange rate. A name operation is a payment with a note.\n" : ''}${blocks.hedera ? "- hedera (HBAR and USDC, by the account id 0.0.… or its EVM address 0x…; mainnet and testnet): read from the network's public Mirror Node. The fee of every transaction the account paid for is an entry of its own – also a failed transaction's, and that of a message to a topic of the Consensus Service or of a topic's creation – and the Kontoauszug sums a month's fees in one line; a staking reward is income; another token than USDC is listed by its token id, without a value. EUR at the day's HBAR rate; on testnet the mainnet rate, for illustration only.\n" : ''}${blocks.solana ? "- solana (SOL, EURC and USDC, by the wallet's address in base58; mainnet): read from the network's public JSON-RPC node, the wallet's token accounts with it, so a token received is found without its token account's address. The fee of every transaction the wallet paid for is an entry of its own, also a failed transaction's, and the Kontoauszug sums a month's fees in one line; the rent a token account takes when the wallet opens it is a transfer, and comes back when it is closed. Another SPL token is on it once the wallet sent it, or named in \`tokens\`, by its mint and without a value. EUR at the day's SOL, EURC or USDC rate. Every transaction since the period's start is read, so a busy wallet takes a while.\n" : ''}${blocks.nyx ? "- nyx (Nym's Nyx chain: NYM and NYX, by the own address n1…; mainnet): read from Nym's own RPC and REST nodes (rpc.nymtech.net, api.nymtech.net); Nym's node keeps only the recent part of the chain, so a period that begins before it is read from Nodes Guru's node (rpc.nyx.nodes.guru, api.nyx.nodes.guru), which has the whole chain, and a request fails rather than give an empty period when no node has it. The fee of every transaction the address paid for is an entry of its own, also a failed transaction's; a staking reward is income, a delegation a transfer to the staking pool. EUR at the day's NYM rate; NYX, Nyx's own staking token, is not traded and has no rate: its bookings carry none, said as such.\n" : ''}${blocks.bitcoin ? "- bitcoin (BTC, by the own address: 1…, 3… or bc1…; no xpub here: a wallet by its xpub, ypub or zpub is read on the web UI or with the CLI, where the key stays on the caller's machine): read from the Esplora API at mempool.space, confirmed transactions only. A payment is the amount sent plus the miner fee as its own entry; EUR at the day's BTC rate.\n" : ''}- filecoin-pay (the balance in the Filecoin Pay contract of Filecoin Onchain Cloud, by the payer's address, 0x… or f410f…): one finished month (\`period.month\`), \`document\` kontoauszug only – a Verbrauchsauszug (VA-…) with the balance before and after, what was paid in and taken out, and each settlement of a rail to its storage provider, valued at the day's USDC rate. No Eigenbeleg: a settlement is no single payment. Only USDFC; a settlement pays up to the moment it names, so a month's settlements need not cover exactly that month. The paying in itself is on the payer's \`filecoin\` Kontoauszug.
- aleph (Aleph Cloud credits, by the Ethereum address): one finished month (\`period.month\`). \`document\` kontoauszug (the default) is a Verbrauchsauszug (VA-…), usage per day and resource, valued at the USD price per credit and the ECB rate of the day; eigenbelege (or beide) gives the month's consumption Eigenbeleg, "Verbrauch <month> – kein Rechnungssteller": the credits used in sums per resource, valued as the Verbrauchsauszug, which it names. The purchase of credits is a prepayment into the balance, documented by the statement; one Eigenbeleg per purchase (kind swap: in USD at the ECB rate, with the paying transaction's hash on Ethereum or Base) only with includeKinds ["swap"], for books that take the purchase as the expense – then not the consumption as well.
- filecoin-pay and akash: eigenbelege (or beide) gives the same monthly consumption Eigenbeleg per account and whole finished month of the period – Filecoin Pay's settlements in sums per rail (the Verbrauchsauszug named), Akash's lease payouts from the deployments' escrow in sums per deployment (ACT at 1 USD; the chain keeps a deployment's payouts only in all, so they are spread over its time up to its last settlement, and the Eigenbeleg says so). A deposit into Filecoin Pay or an Akash escrow is a prepayment on the statement. The summary lists them as consumption.
- issuerLogo: the logo of the person or company the documents are for, drawn top right in the head of every Eigenbeleg as a letterhead, fitted into 200 × 70 pt; a Kontoauszug or Verbrauchsauszug, which shows what the account did, carries none. The file's bytes as plain base64 (no \`data:\` prefix), PNG or JPEG (no SVG, GIF or CMYK), at most 512 kB and 2048 pixels a side, at most 6 times as wide as high and twice as high as wide; a transparent PNG is laid on white, a JPEG loses its EXIF. A picture outside these limits is a 400 that says why, before anything is paid. Never logged, and used for this response only – except in a subscription with Eigenbelege (\`document\` eigenbelege or beide), which keeps the picture encrypted with its other details until the last statement or the cancellation; a subscription of statements alone keeps none. The free preview takes it too and checks it (it draws nothing), so send it there first.${logos ? ' A picture sent with the preview is kept on this server for 24 hours, encrypted, and then deleted: the preview answers with `issuerLogoId` and `issuerLogoUntil`, and POST /eigenbeleg or the subscription within that time takes `"issuerLogoId": "…"` instead of the picture. Tell the user that it is kept for a day; where the answer has no issuerLogoId, or after 24 hours, send issuerLogo again. A payment that waits for its block is tied to the exact body: with such a payment send the picture itself as issuerLogo, so the body still works when it is sent again after those 24 hours.' : ' No picture of a preview is kept here: send issuerLogo again with the paid request.'} It is the user's own file: ask for it, never fetch a logo from the web yourself. \`logo\` is something else: the chain's mark.
- The documents are in German unless \`documentLanguage\` is \`en\`. An Eigenbeleg counts only once the payer signs it; whether a tax adviser accepts it is theirs to decide.
- To pass the files on (to a tax adviser): \`format\` zip gives every file in one ZIP, first HINWEIS.txt (NOTICE.txt for \`documentLanguage\` en): the test phase's notice, chain, period, the number of addresses, when and by which build the files were made, the terms (sections 3, 9 and 9a) and the address for discrepancies; never an address, an amount or a name. The notice is not printed on the documents themselves.
- email: the files go as attachments (stable names: EB-….pdf, KA-….pdf, EB-….csv; subject "Eigenbeleg EB-… · chain network · period"), so a document management system's inbox can sort them. The answer says \`mail: queued\` (format json) or carries X-Eigenbeleg-Mail: queued. The address is used for that one mail only.
- As a skill (Agent Skills format, agentskills.io): ${source}/tree/main/plugin/skills/eigenbeleg-api – these steps for Claude Code and other agents that read SKILL.md. Without paying, on the user's own machine (nothing sent here): ${source}/tree/main/plugin/skills/eigenbeleg-local, i.e. \`npm run local\` in a checkout.
- Help: ${SUPPORT.help}; payments, invoices and credits: ${SUPPORT.payments}. Send the status and \`error\` of the answer and, for a payment, the transaction hash; never documents, names, postal addresses, keys or tokens. Le Space never asks for a seed phrase, passkey, private key or token. Security weaknesses: privately to ${SUPPORT.security}, never in public; the policy: ${base}${SECURITY_PATH}.
- Privacy (GDPR): Le Space UG (haftungsbeschränkt) is the controller of what this API receives. A request's body (addresses, period, payer, logo, e-mail address, a proof of control with its signature and public key) is used for that answer only, never stored or logged${billing ? `; the one exception is the invoice of a paid request: ${INVOICE_KEPT}` : ''}${logos ? '; a logo sent with the free preview is kept encrypted for 24 hours, then deleted' : ''}${subs ? '; a subscription keeps chain, network, addresses, payer, logo, e-mail address and options encrypted until its last statement or the cancel link' : ''}${coins.length ? '; what is kept of a payment in a coin is above' : ''}${sales ? '; the operator is told of each paid request (what was bought, for which chain, the payment\'s network and price) and of the day\'s number of previews, without any personal data' : ''}. Logs hold method, path (without query), status and duration. The free web UI is an app without a server backend (a PWA): it computes in the browser and sends this server nothing from its form; only for Akash does the browser read through Le Space's CORS proxy at Cloudflare, which sees the Akash address and keeps nothing. The privacy policy, also for hires through the NEAR AI Agent Market: ${base}/ui/#datenschutz
- Source (AGPL-3.0-or-later): ${source}
`);
	});
	// The agent's books on Hedera (hedera-ledger.js): its account's transactions and its topic's entries,
	// read from the public Mirror Node. Public on purpose: everything on it is public on Hedera.
	// With a ledger on mainnet, the test route's books are kept beside it (testnetLedger): GET /ledger shows
	// both, the mainnet books first; /ledger.json is the mainnet books and names the others under `testnet`.
	const testBooks = ledger?.info.network === 'hedera:testnet' ? ledger : testnetLedger;
	const settle = (/** @type {{ read: () => Promise<any> }} */ l) => l.read().then((v) => ({ v }), (/** @type {Error} */ e) => ({ e: redact(e) }));
	const ledgerRead = async (/** @type {any} */ books, /** @type {import('express').Response} */ res, /** @type {(l: any) => void} */ answer) => {
		if (!books) return void res.status(404).json({ error: 'this instance keeps no ledger on Hedera' });
		try {
			answer(await books.read());
		} catch (e) {
			res.status(502).json({ error: `the ledger could not be read: ${redact(e)}` });
		}
	};
	const PAGE_CSP = "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
	app.get('/ledger.json', async (_req, res) => {
		const other = testnetLedger ? await settle(testnetLedger) : null;
		ledgerRead(ledger, res, (l) => res.json({ what: LEDGER_WHAT, ...l, ...(other ? { testnet: other.v ? { json: '/testnet/ledger.json', ...other.v } : { json: '/testnet/ledger.json', error: `the ledger could not be read: ${other.e}` } } : {}) }));
	});
	app.get('/ledger', async (_req, res) => {
		if (!testnetLedger) return ledgerRead(ledger, res, (l) => res.set('Content-Security-Policy', PAGE_CSP).type('html').send(ledgerHtml(l)));
		if (!ledger) return void res.status(404).json({ error: 'this instance keeps no ledger on Hedera' });
		const [main, test] = await Promise.all([settle(ledger), settle(testnetLedger)]);
		if (!main.v && !test.v) return void res.status(502).json({ error: `the ledger could not be read: ${main.e}` });
		const part = (/** @type {any} */ r, /** @type {any} */ l, /** @type {string} */ json) => ({ ledger: r.v ?? null, error: r.e, network: l.info.network, json });
		res.setHeader('Content-Security-Policy', PAGE_CSP);
		res.type('html').send(ledgerHtml([part(main, ledger, '/ledger.json'), part(test, testnetLedger, '/testnet/ledger.json')]));
	});
	if (testnetLedger) {
		app.get('/testnet/ledger.json', (_req, res) => ledgerRead(testnetLedger, res, (l) => res.json({ what: LEDGER_WHAT, ...l })));
		app.get('/testnet/ledger', (_req, res) => ledgerRead(testnetLedger, res, (l) => res.set('Content-Security-Policy', PAGE_CSP).type('html').send(ledgerHtml([{ ledger: l, network: l.network, json: '/testnet/ledger.json' }]))));
	}
	// The agent's ENS name (ens-card.js), read live: what it states, against this instance's settings.
	app.get('/ens.json', async (_req, res) => {
		if (!ens) return void res.status(404).json({ error: 'this instance has no ENS name set' });
		try {
			res.json({ what: ENS_WHAT, ...(await ens.read()) });
		} catch (e) {
			res.status(502).json({ error: redact(e), ...ens.info });
		}
	});
	// Its preview image for Open Graph and X (static/og.png, 1200×630): no cookies, cached a day.
	app.get('/hackathon/og.png', (_req, res) => {
		res.setHeader('Cache-Control', 'public, max-age=86400');
		res.type('png').send(OG_PNG);
	});
	// The demo film from HACKATHON_FILM_DIR, these three files only; byte ranges for seeking. Looked up on
	// each request, so the film can be replaced without a restart.
	const FILM = /** @type {Record<string, string>} */ ({ 'film.mp4': 'video/mp4', 'film.vtt': 'text/vtt; charset=utf-8', 'poster.jpg': 'image/jpeg' });
	const filmHas = (/** @type {string} */ name) => Boolean(filmDir) && existsSync(`${filmDir}/${name}`);
	const filmOf = () => (filmHas('film.mp4') ? { mp4: true, vtt: filmHas('film.vtt'), poster: filmHas('poster.jpg') } : null);
	for (const name of Object.keys(FILM)) {
		app.get(`/hackathon/${name}`, (_req, res) => {
			if (!filmHas(name)) return void res.status(404).json({ error: 'no film here' });
			res.sendFile(name, { root: filmDir, maxAge: '1h', acceptRanges: true, headers: { 'Content-Type': FILM[name] } });
		});
	}
	// One page for the hackathon (hackathon-page.js): the name, the books, how to pay, video, source.
	app.get('/hackathon', async (req, res) => {
		const [card, books] = await Promise.all([ens ? ens.read().then((v) => ({ v }), (/** @type {Error} */ e) => ({ e: redact(e) })) : null, testBooks ? settle(testBooks) : null]);
		const film = filmOf();
		res.setHeader('Content-Security-Policy', hackathonCsp(videoUrl, film));
		res.type('html').send(hackathonHtml({ base: origin(req, publicUrl), source, videoUrl, film, ens: /** @type {any} */ (card)?.v ?? null, ensError: /** @type {any} */ (card)?.e, ledger: /** @type {any} */ (books)?.v ?? null, ledgerError: /** @type {any} */ (books)?.e, ledgerJson: testnetLedger ? '/testnet/ledger.json' : '/ledger.json', offers: /** @type {any[]} */ (testnet?.info.accepts ?? []) }));
	});
	// Also under /testnet/ when the test route is on, so a client takes https://…/testnet as its API base.
	const under = (/** @type {string} */ path) => (testnet ? [path, `/testnet${path}`] : path);
	app.get(under('/blocks'), (_req, res) => res.json({ blocks: describeBlocks(blocks), currencies: CURRENCIES }));
	app.get(under('/blocks/:chain/check'), async (req, res) => res.json(await checkBlock(req.params.chain, deps)));
	// The security policy, a page of its own, served by the running release (SECURITY.md points here).
	app.get(SECURITY_PATH, (_req, res) => {
		res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
		res.setHeader('Referrer-Policy', 'no-referrer');
		res.setHeader('Cache-Control', 'public, max-age=3600');
		res.type('html').send(SECURITY_HTML);
	});
	// RFC 9116: where to report a weakness. Expires is always half a year ahead; the policy is GET /security.
	app.get('/.well-known/security.txt', (req, res) => {
		const base = origin(req, publicUrl);
		const expires = new Date((deps.now?.() ?? new Date()).getTime() + 182 * 86_400_000);
		expires.setUTCHours(0, 0, 0, 0);
		res.setHeader('Cache-Control', 'public, max-age=86400');
		res.type('text/plain; charset=utf-8').send(
			[
				`Contact: mailto:${SECURITY_MAIL}`,
				`Expires: ${expires.toISOString().replace('.000Z', 'Z')}`,
				'Preferred-Languages: de, en',
				...(base ? [`Canonical: ${base}/.well-known/security.txt`] : []),
				...(base ? [`Policy: ${base}${SECURITY_PATH}`] : []),
				''
			].join('\n')
		);
	});
	app.get('/health', (_req, res) => res.json({ ok: true, paywall: paywall.info.mode, ...(relayerWatch ? { relayers: relayerWatch.info() } : {}), ...buildFields(build) }));

	/**
	 * A request that is not taken: 400, or 422 with a `code` for one that is well-formed but asks for
	 * Eigenbelege where none is needed (#116). Either way before the 402: nothing is paid.
	 * @param {import('express').Response} res @param {RequestError} e
	 */
	const refuse = (res, e) => {
		if (e instanceof NoEigenbelegNeeded) res.status(422).json({ error: e.message, code: e.code });
		else res.status(400).json({ error: e.message });
	};
	/** @param {import('express').Response} res @param {unknown} e */
	const failed = (res, e) =>
		res.status(502).json({ error: `could not read the chain or the rates: ${redact(/** @type {Error} */ (e)?.message ?? e).slice(0, 200)}` });

	/**
	 * The paywall prices the body's `document`; asked for both with no kind on an Eigenbeleg, the statement
	 * alone is made (request.js), so the body is made to say so and the 402 names the statement's price.
	 * @param {import('express').Request} req @param {import('express').Response} res @param {string} document what the checked request makes
	 */
	const pricedAs = (req, res, document) => {
		if (req.body?.document === undefined || req.body.document === document) return;
		res.locals.asked = req.body.document;
		req.body.document = document;
	};
	// The body of a paid route. Where the paywall ties a payment to the request's bytes (Lightning, lightning.js;
	// off by default), it keeps them as they came; otherwise the parser is the one of every other route.
	const paidJson = express.json({ limit: BODY_WITH_LOGO, ...(paywall.keepBody ? { verify: paywall.keepBody } : {}) });
	// The subscription (#20): checked like a paid request before a price is named; stored only once the
	// payment is settled (the x402 middleware turns an unsettled 200 into a 402 after this handler).
	/** @type {import('express').RequestHandler} */
	const validateSubscription = async (req, res, next) => {
		try {
			if (!subs) throw new RequestError('subscriptions: not offered by this instance; buy each month with POST /eigenbeleg');
			// The plain route sells MONTHS; /subscribe/<months> sells 1 to MONTHS at months × the price.
			const months = req.params.months === undefined ? MONTHS : Number(req.params.months);
			if (!Number.isInteger(months) || months < 1 || months > MONTHS) throw new RequestError(`months: 1 to ${MONTHS} (POST /eigenbeleg/subscribe/<months>)`);
			res.locals.months = months;
			res.locals.subJob = subscriptionJob(await withKeptLogo(req.body), { today: today(), blocks, months });
			payerCountry(req.body);
			pricedAs(req, res, res.locals.subJob.document);
			next();
		} catch (e) {
			if (e instanceof RequestError) refuse(res, e);
			else next(e);
		}
	};
	app.post(['/eigenbeleg/subscribe', '/eigenbeleg/subscribe/:months'], paidJson, validateSubscription, invoiced, (req, res, next) => (paid ?? ((_r, _s, n) => n()))(req, res, next), async (req, res) => {
		const s = newSubscription(res.locals.subJob, { now: deps.now?.() ?? new Date(), origin: origin(req, publicUrl), months: res.locals.months });
		// The invoice of the payment that starts the subscription: for all its months, paid in advance.
		const lang = s.job.documentLanguage === 'en' ? 'en' : 'de';
		try {
			await draftInvoice(req, res, {
				payer: s.job.payer,
				language: lang,
				service: {
					title: lang === 'de' ? `Eigenbeleg API: Abo, ${s.monthsLeft} Monat${s.monthsLeft === 1 ? '' : 'e'} (${documentName(s.job.document, s.job.chain, lang)})` : `Eigenbeleg API: subscription, ${s.monthsLeft} month${s.monthsLeft === 1 ? '' : 's'} (${documentName(s.job.document, s.job.chain, lang)})`,
					details: [lang === 'de' ? `${s.job.chain} ${s.job.network}, monatlich ab ${s.nextMonth}, im Voraus bezahlt` : `${s.job.chain} ${s.job.network}, monthly from ${s.nextMonth}, paid in advance`, addressCount(s.job.addresses.length, lang)]
				},
				kept: { route: 'subscription', document: s.job.document, chain: s.job.chain, network: s.job.network, months: s.monthsLeft, firstMonth: s.nextMonth, addresses: s.job.addresses.length }
			});
		} catch (e) {
			// No rate, no invoice: a 5xx is not settled, and no subscription is kept.
			failed(res, e);
			return;
		}
		toldOfSale(req, res, { route: 'subscription', chain: s.job.chain, network: s.job.network, document: s.job.document, months: s.monthsLeft });
		res.on('finish', () => {
			if (res.statusCode >= 400 || !subs) return;
			subs.put(s).catch((e) => log(`${new Date().toISOString()} subscription ${s.id}: not stored: ${redact(e?.message ?? e).slice(0, 200)}`));
		});
		if (paywall.info.mode === 'none') res.setHeader('X-Eigenbeleg-Paywall', 'none (development)');
		const answer = {
			subscription: s.id,
			months: s.monthsLeft,
			firstMonth: s.nextMonth,
			firstMailFrom: dueDate(s.nextMonth),
			document: s.job.document,
			...(res.locals.asked ? { noEigenbeleg: NO_EIGENBELEG[s.job.language === 'de' ? 'de' : 'en'] } : {}),
			cancel: cancelUrl(s),
			note: 'The cancel link deletes every detail; the remaining months are not refunded. Keep it: it is in every mail as well.'
		};
		res.locals.withInvoice = (/** @type {any} */ inv) => JSON.stringify({ ...answer, invoice: invoiceField(inv) });
		res.json(answer);
	});
	app.get('/eigenbeleg/subscribe/:id/cancel', async (req, res) => {
		const s = subs ? await subs.get(String(req.params.id)) : null;
		if (!s || !tokenMatches(s, req.query.token)) {
			res.status(404).type('text/plain; charset=utf-8').send('Kein solches Abo (oder schon beendet).\nNo such subscription (or already cancelled).\n');
			return;
		}
		await subs?.remove(s.id);
		log(`${new Date().toISOString()} subscription ${s.id}: cancelled`);
		res.type('text/plain; charset=utf-8').send(`Abo ${s.id} beendet. Alle Angaben sind gelöscht.\nSubscription ${s.id} cancelled. Every detail is deleted.\n`);
	});

	/** @type {import('express').RequestHandler} */
	const validate = async (req, res, next) => {
		try {
			res.locals.job = parseRequest(await withKeptLogo(req.body), { blocks });
			if (res.locals.job.email && !mailer) throw new RequestError('email: this instance sends no mail; leave it out and take the files from the response');
			// A proof of control is checked before anything is paid (#145): a challenge of this instance for exactly this
			// account, chain, period and holder, signed by the account's key. On every try, the one without a payment too.
			if (res.locals.job.proofs) res.locals.job.control = await control.verify(res.locals.job, controlDomain(req));
			payerCountry(req.body);
			pricedAs(req, res, res.locals.job.document);
			next();
		} catch (e) {
			if (e instanceof ControlRefused) res.status(e.status).json({ error: e.message, code: e.code });
			else if (e instanceof RequestError) refuse(res, e);
			else next(e);
		}
	};

	// The challenge for a proof of control (#145): free, for the body that is to be paid, a few per minute per IP.
	// Nothing is kept: the challenge's nonce carries an HMAC under this instance's secret (control.js).
	app.post('/eigenbeleg/challenge', express.json({ limit: BODY_WITH_LOGO }), perIp(previewLimit, 'too many challenges; try again in a minute'), async (req, res) => {
		try {
			const { control: _proofs, ...body } = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : { control: undefined };
			const job = parseRequest(await withKeptLogo(body), { blocks });
			res.json({
				challenges: control.challenges(job, controlDomain(req)),
				next: 'Sign each message with its account\'s key as `how` says, then send the same body to POST /eigenbeleg with "control": { "<account>": { "message": <the message, unchanged>, "signature": "…", "publicKey": "…" (NEAR) } }, before the challenge expires. The proof is checked before the 402; the statement prints it with a QR code to check it again.'
			});
		} catch (e) {
			if (e instanceof RequestError) refuse(res, e);
			else res.status(500).json({ error: 'internal error' });
		}
	});
	// The free preview: same checks and the same reading as the paid route,
	// but no payer, no files, and a few per minute per IP (it costs the data
	// sources as much as a paid run).
	app.post('/eigenbeleg/preview', express.json({ limit: BODY_WITH_LOGO }), perIp(previewLimit, 'too many previews; try again in a minute'), async (req, res) => {
		let job;
		try {
			job = parseRequest(await withKeptLogo(req.body), { preview: true, blocks });
		} catch (e) {
			if (e instanceof RequestError) refuse(res, e);
			else res.status(500).json({ error: 'internal error' });
			return;
		}
		try {
			const { summary } = await generate(job, deps, { preview: true });
			// A picture sent with the preview is kept for 24 hours, as the documents will carry it, so
			// the paid request names its id instead of sending it again. One that came by its id stays as it is.
			const sent = req.body?.issuerLogo !== undefined && req.body?.issuerLogo !== null;
			const kept = sent && job.issuerLogo && logos ? await logos.put(issuerLogoImage(job.issuerLogo).bytes) : null;
			res.json({ ...summary, notice: PILOT_NOTICE, ...(kept ? { issuerLogoId: kept.id, issuerLogoUntil: kept.until } : {}) });
			// Counted for the operator's daily digest: chain and network only (sales-notices.js).
			sales?.preview({ chain: job.chain, network: job.network });
		} catch (e) {
			failed(res, e);
		}
	});

	/**
	 * Eigenbelege alone asked for, and the period has no movement of the kinds asked for and no consumption: nothing to deliver,
	 * so 422 before anything is settled (x402 and PingPay settle only below 400; #116). A payment already made
	 * on a chain (DOI) is not refused: it gets the empty Eigenbeleg, as it paid for the reading.
	 * @param {import('express').Response} res @param {{ summary: { eigenbelege: string[] } }} out
	 */
	const emptyEigenbeleg = (res, out) => {
		const job = res.locals.job;
		if (job.document !== 'eigenbelege' || out.summary.eigenbelege.length > 0 || res.locals.paidOnchain) return false;
		// No kind named: the contract heuristic (NEAR, Ethereum, Base) found no payment that was consumption.
		const what = job.includeKinds.length
			? `keine Bewegung der Arten ${job.includeKinds.join(', ')}; nichts berechnet. No movement of the kinds ${job.includeKinds.join(', ')} in this period`
			: `keine Zahlung ging ohne Gegenwert an einen Vertrag; nichts berechnet. No payment went to a contract without anything in return in this period`;
		res.status(422).json({
			error: `Kein Eigenbeleg in diesem Zeitraum: ${what}: no Eigenbeleg, nothing charged. The free POST /eigenbeleg/preview shows a period's positions first; "document": "kontoauszug" gives the statement.`,
			code: 'no-eigenbeleg-in-period'
		});
		return true;
	};

	/** @type {import('express').RequestHandler} */
	const pay = paid ?? ((_req, _res, next) => next());

	// PingPay settles inside its middleware, before the route runs. So for a
	// request that carries a payment, the work is done first: a run that fails
	// answers 502 before anything is settled. (The x402 NEAR middleware
	// settles after the route, only on a status below 400.)
	/** @type {import('express').RequestHandler} */
	const workFirst =
		paywall.info.mode === 'ping'
			? async (req, res, next) => {
					if (!req.get('payment-signature') && !req.get('x-payment')) return next();
					try {
						res.locals.out = await generate(res.locals.job, deps);
					} catch (e) {
						failed(res, e);
						return;
					}
					if (emptyEigenbeleg(res, res.locals.out)) return;
					next();
				}
			: (_req, _res, next) => next();

	/** Mails sent by the test route today: at most TESTNET_MAILS_PER_DAY, so it is no free mail relay. */
	const testMails = { day: '', n: 0 };
	/** @param {{ test?: boolean }} [o] test: the test route's answer (TEST- file names, a [TESTNET] mail) */
	const deliver = ({ test = false } = {}) => /** @type {import('express').RequestHandler} */ (async (req, res) => {
		const job = res.locals.job;
		let out = res.locals.out;
		if (!out) {
			try {
				out = await generate(job, deps);
			} catch (e) {
				// A 5xx is not settled: the payer is not charged for a failed run.
				failed(res, e);
				return;
			}
		}
		if (emptyEigenbeleg(res, out)) return;
		// The invoice of this payment (#124), priced before it is settled: without the token's euro rate of the
		// day there is no invoice, so the request fails here and nothing is charged. Never on the test route.
		if (!test) {
			const lang = job.documentLanguage === 'en' ? 'en' : 'de';
			const { from, to } = job.period;
			try {
				await draftInvoice(req, res, {
					payer: job.payer,
					language: lang,
					service: {
						title: `Eigenbeleg API: ${documentName(job.document, job.chain, lang)}`,
						details: [`${job.chain} ${job.network}, ${lang === 'de' ? `Zeitraum ${from} bis ${to}` : `period ${from} to ${to}`}`, addressCount(job.addresses.length, lang)]
					},
					kept: { route: 'documents', document: job.document, chain: job.chain, network: job.network, period: { from, to }, addresses: job.addresses.length }
				});
			} catch (e) {
				failed(res, e);
				return;
			}
		}
		toldOfSale(req, res, { route: test ? 'testnet' : 'documents', chain: job.chain, network: job.network, document: job.document });
		if (!test && paywall.info.mode === 'none') res.setHeader('X-Eigenbeleg-Paywall', 'none (development)');
		// The mail goes out once the response is settled (the x402 middleware turns an
		// unsettled 200 into a 402 after this handler), so it cannot be awaited here:
		// the answer says `queued`. A failure is logged without the address.
		if (job.email && mailer) {
			const mail = composeMail(job, out, { origin: origin(req, publicUrl), source });
			if (test) mail.subject = `[TESTNET] ${mail.subject}`;
			res.locals.mail = mail;
			res.on('finish', () => {
				if (res.statusCode >= 400) return;
				if (test) testMails.n += 1;
				mailer.send(mail).catch((e) => log(`${new Date().toISOString()} mail failed: ${redact(e?.message ?? e).slice(0, 200)}`));
			});
			res.setHeader('X-Eigenbeleg-Mail', 'queued');
		}
		// No summary in a header: headers set here would stay on the 402 that a
		// failed settlement sends. The JSON format carries the summary.
		const name = (/** @type {string} */ n) => `${test ? 'TEST-' : ''}${n.replace(/[^A-Za-z0-9._-]/g, '_')}`;
		res.setHeader('X-Eigenbeleg-Notice', PILOT_NOTICE);
		if (job.format === 'pdf' && job.document === 'eigenbelege') {
			res.setHeader('Content-Disposition', `attachment; filename="${name(out.summary.eigenbelege[0] ?? out.summary.number)}.pdf"`);
			res.type('application/pdf').send(Buffer.from(/** @type {Uint8Array} */ (out.pdf)));
		} else if (job.format === 'pdf') {
			const [st] = out.statements;
			res.setHeader('Content-Disposition', `attachment; filename="${name(st.number)}.pdf"`);
			res.type('application/pdf').send(Buffer.from(st.pdf));
		} else if (job.format === 'zip') {
			// Every file and, first, HINWEIS.txt / NOTICE.txt: the notice goes with the files when they are passed on.
			const bundle = { document: job.document, addresses: job.addresses.length, terms: `${origin(req, publicUrl)}${TERMS_PATH}`, build, created: deps.now?.() ?? new Date(), prefix: test ? 'TEST-' : '' };
			const { name: file, zip } = bundleZip(out, bundle);
			// With the invoice, once the payment is settled: the same ZIP with the invoice after the notice.
			res.locals.withInvoice = (/** @type {any} */ inv) => bundleZip(out, { ...bundle, extra: [{ name: `${inv.number}.pdf`, data: inv.pdf }] }).zip;
			res.setHeader('Content-Disposition', `attachment; filename="${file}"`);
			res.type('application/zip').send(Buffer.from(zip));
		} else if (job.format === 'csv') {
			res.setHeader('Content-Disposition', `attachment; filename="${name(out.summary.number)}.csv"`);
			res.type('text/csv; charset=utf-8').send(out.csv);
		} else {
			const answer = {
				...out.summary,
				notice: PILOT_NOTICE,
				...(out.pdf ? { pdf: Buffer.from(out.pdf).toString('base64') } : {}),
				...(out.statements.length ? { kontoauszuegePdf: out.statements.map((s) => ({ account: s.account, number: s.number, pdf: Buffer.from(s.pdf).toString('base64') })) } : {}),
				csv: out.csv,
				...(job.email ? { mail: 'queued' } : {}),
				...(test ? { testnet: TESTNET_WHAT } : {})
			};
			res.locals.withInvoice = (/** @type {any} */ inv) => JSON.stringify({ ...answer, invoice: invoiceField(inv) });
			res.json(answer);
		}
	});
	/** @param {unknown} body */
	const isEmpty = (body) => body === undefined || body === null || (typeof body === 'object' && !Array.isArray(body) && Object.keys(body).length === 0);
	/**
	 * An empty request without a payment is a catalogue's crawler (x402scan, Bazaar) or an agent asking
	 * the price: it gets the 402 with what to pay and what to send, not a 400 about a missing chain.
	 * Anything else, and a request with a payment above all, is checked first as before. Should the
	 * paywall ever let an empty request through, the check still refuses it.
	 * @type {import('express').RequestHandler}
	 */
	const priceFirst = (req, res, next) => {
		if (!paywall.middleware || paysWith(req) || !isEmpty(req.body)) return validate(req, res, next);
		pay(req, res, () => validate(req, res, next));
	};
	// A payment in a chain's own coin is judged first: 202 while it waits for its block (onchain.js).
	app.post('/eigenbeleg', paidJson, priceFirst, paywall.step ?? ((_req, _res, next) => next()), workFirst, invoiced, pay, deliver());

	// The invoice of a paid request again (#124): free, without a payment, for whoever holds the retrieval key the
	// paid answer carried. The transaction hash is public and opens nothing alone; an unknown hash, a wrong key and
	// an instance without invoices answer alike; a few tries per minute per IP; no listing. The key is a query
	// parameter, and the log holds the path without its query.
	app.get('/invoice/:transaction', perIp(invoiceLimit, 'too many requests for an invoice; try again in a minute'), async (req, res) => {
		const found = invoices && typeof req.query.key === 'string' ? await invoices.get(String(req.params.transaction), req.query.key) : null;
		if (!found) return void res.status(404).json({ error: 'no such invoice: the transaction hash and the key of the paid answer give it (the hash alone does not)' });
		if (req.query.format === 'xml') {
			res.setHeader('Content-Disposition', `attachment; filename="${found.number}.xml"`);
			return void res.type('application/xml').send(found.xml);
		}
		res.setHeader('Content-Disposition', `attachment; filename="${found.number}.pdf"`);
		res.type('application/pdf').send(Buffer.from(found.pdf));
	});

	// A GET buys nothing: it shows the price, for crawlers that look before they post. Without a payment it
	// is put to the paywall as the empty POST it stands for (one route, one offer, whose `bazaar` says POST),
	// so it is never verified or settled; one that carries a payment is told to post.
	app.get('/eigenbeleg', (req, res) => {
		const post = () => res.status(405).set('Allow', 'POST').json({ error: 'POST /eigenbeleg with the request as JSON; GET / describes it' });
		if (!paywall.middleware || paysWith(req)) return post();
		req.method = 'POST';
		req.body = {};
		// It stands for another request than the one it is: an offer tied to the request itself (Lightning) is left out.
		res.locals.priceOnly = true;
		pay(req, res, post);
	});

	// The test route: the same work, for testnet addresses only, paid in testnet USDC on its own
	// paywall. Anything else is refused before the 402, so testnet USDC never buys a mainnet document.
	if (testnet) {
		/** @type {import('express').RequestHandler} */
		const testnetOnly = (req, res, next) => {
			const job = res.locals.job;
			if (testMails.day !== today()) Object.assign(testMails, { day: today(), n: 0 });
			res.setHeader('X-Eigenbeleg-Testnet', 'test only, no value');
			const days = (Date.parse(job.period.to) - Date.parse(job.period.from)) / 86_400_000 + 1;
			const why =
				job.network !== 'testnet'
					? 'network: the test route reads testnet addresses only ("network": "testnet"); mainnet documents are bought at POST /eigenbeleg, or made free in the web UI'
					: !blocks[job.chain]?.networks?.includes('testnet')
						? `chain: ${job.chain} has no testnet here`
						: days > TESTNET_MAX_DAYS
							? `period: at most ${TESTNET_MAX_DAYS} days on the test route`
							: job.email && testMails.n >= testnetMailsPerDay
								? `email: the test route sends at most ${testnetMailsPerDay} mails a day, and today's are out; leave email out`
								: null;
			if (why) res.status(400).json({ error: why });
			else next();
		};
		const testPay = testnet.middleware ?? ((_req, _res, next) => next());
		app.post('/testnet/eigenbeleg', perIp(testnetLimit, 'too many test requests; try again later'), express.json({ limit: BODY_WITH_LOGO }), validate, testnetOnly, testPay, deliver({ test: true }));
	} else app.post('/testnet/eigenbeleg', (_req, res) => res.status(404).json({ error: 'the test route is off on this instance' }));

	app.use((/** @type {any} */ err, /** @type {any} */ _req, /** @type {any} */ res, /** @type {any} */ _next) => {
		const status = err?.type === 'entity.too.large' ? 413 : err?.type === 'entity.parse.failed' ? 400 : err?.status === 404 ? 404 : 500;
		// A 500 is a bug: its message goes to the log (never a request body or an address), not to the caller.
		if (status === 500) log(`${new Date().toISOString()} internal error: ${redactError(err)}`);
		res.status(status).json({ error: status === 500 ? 'internal error' : status === 404 ? 'not found' : String(err.message) });
	});
	return app;
}

/** A settled payment from one of the operator's own accounts (INVOICE_OWN_PAYERS): no invoice is written for it. */
class OwnPayment extends Error {}

/**
 * The body of a request that may carry the issuer's logo (the paid route, the test route, the
 * preview and the subscription): a file of at most 512 kB as base64, about 683 kB of text. Every
 * other body stays within 32 kB.
 */
const BODY_WITH_LOGO = '720kb';

/** What the invoice of a paid request is (GET /, /llms.txt). */
export const INVOICE_WHAT = `an e-invoice (ZUGFeRD / Factur-X: a PDF/A-3b a person reads, with the EN 16931 XML factur-x.xml embedded for bookkeeping software) from the operator to the request's payer, numbered consecutively, in EUR: the amount paid at the token's euro rate of the day (the rate's source is named on it), as net, ${VAT}% German VAT and gross in whole cents (a price below half a cent is an invoice of 0.00 EUR; the exact value is on it), with the payment's network and transaction hash, marked paid.`;
/** What is kept of an invoice, and for how long (GET /, /llms.txt; the privacy policy says the same). */
export const INVOICE_KEPT = 'the invoice is kept encrypted for as long as an issuer has to keep invoices (eight years; § 14b UStG, § 147 AO): its number and date, the payer\'s name and postal address, what was supplied (document, chain, network, period, the number of addresses; never the addresses), the payment (network, transaction hash, token, amount), the rate and the euro amounts, and a hash of the retrieval key; no blockchain address, no e-mail address, no logo, no document';

/** What the test route sells. */
/** What GET / and /ens.json say the name is. */
export const ENS_WHAT = 'this agent\'s ENS name, read live: its text records state what it sells (description), its x402 endpoint (agent-endpoint[x402], ENSIP-26), what it takes (x402-accepts) and the account it is paid on per network (x402-pay-to[<network>]); a buyer starts from the name alone and pays only that account. matchesThisInstance says whether the records are what this instance expects from its own settings';
/** What GET / and /ledger.json say the ledger is. */
export const LEDGER_WHAT = 'the revenue and cost ledger of this agent\'s Hedera account: every sale is an entry on its Hedera Consensus Service topic, the network fee of each entry is a cost paid from the account; revenue is only a payment an entry names and the account received (Mirror Node), each with its HashScan link and the running balance';
export const TESTNET_WHAT = 'the same documents for testnet addresses only (network: testnet), every PDF marked TESTNET and every file name TEST-; test only, no value, no booking document';
/** The longest period on the test route. */
export const TESTNET_MAX_DAYS = 31;
/** The test route's mails, all callers together, per day. */
export const TESTNET_MAILS_PER_DAY = 20;

/** @param {{ max: number, windowMs: number }} l @param {number} mails */
const testnetLimits = (l, mails) => `at most ${l.max} requests per ${Math.round(l.windowMs / 60_000)} minutes per IP (402s included), periods up to ${TESTNET_MAX_DAYS} days, at most ${mails} mails a day in all (subject [TESTNET]), no subscription`;

/** @param {{ info: Record<string, unknown> }} t */
const testnetPrice = (t) => /** @type {{ price: string, payTo: string, network?: string, asset?: string }[]} */ (t.info.accepts ?? []).map((a) => `${a.price} in ${a.asset ?? 'testnet USDC'}${a.network ? ` on ${a.network}` : ''} to ${a.payTo}`).join('; ') || 'see GET /';
/** What a payer on Hedera has to know beyond the 402 (llms.txt). @param {{ info: Record<string, any> }} t */
const testnetHedera = (t) =>
	(t.info.accepts ?? []).some((/** @type {any} */ a) => a.network === 'hedera:testnet')
		? ' On Hedera (hedera:testnet, @x402/hedera): sign a TransferTransaction to payTo whose fee payer is the 402\'s `extra.feePayer`; the facilitator pays the fee, so the payer needs only the amount. For USDC the paying account must be associated with the token; HBAR, where offered, is asset 0.0.0 with the amount in tinybars, and an x402 client has to allow it in its spend controls.'
		: '';

/**
 * A few requests per window per IP; then 429 with Retry-After.
 *
 * @param {{ max: number, windowMs: number }} limit
 * @param {string} message
 * @returns {import('express').RequestHandler}
 */
function perIp(limit, message) {
	/** @type {Map<string, { n: number, since: number }>} */
	const seen = new Map();
	return (req, res, next) => {
		const now = Date.now();
		for (const [ip, w] of seen) if (now - w.since > limit.windowMs) seen.delete(ip);
		const key = req.ip ?? '';
		const w = seen.get(key) ?? { n: 0, since: now };
		w.n += 1;
		seen.set(key, w);
		if (w.n > limit.max) {
			res.setHeader('Retry-After', String(Math.ceil((w.since + limit.windowMs - now) / 1000)));
			res.status(429).json({ error: message });
			return;
		}
		next();
	};
}

/**
 * The public origin for absolute URLs in the page: the configured one, or the
 * request's, if its Host is a plain host name (it ends up in an HTML attribute).
 *
 * @param {import('express').Request} req
 * @param {string} [publicUrl]
 */
export function origin(req, publicUrl) {
	const configured = publicUrl?.replace(/\/+$/, '');
	if (configured && /^https?:\/\/[A-Za-z0-9.-]+(:\d{1,5})?$/.test(configured)) return configured;
	const host = req.get('host') ?? '';
	const proto = req.get('x-forwarded-proto') === 'https' ? 'https' : req.protocol;
	return /^[A-Za-z0-9.-]+(:\d{1,5})?$/.test(host) ? `${proto}://${host}` : '';
}

/** The slot in apps/web/index.html that the list of directories replaces, and the block it sits in. */
export const DIRECTORIES_SLOT = '<!--directories-->';

/**
 * Puts the directories into the page: the list items in place of the slot, and the block shown. Without any,
 * the page is left as built, the block hidden.
 * @param {string} html
 * @param {import('./directories.js').Listing[]} list
 */
export function withDirectories(html, list) {
	if (!list.length || !html.includes(DIRECTORIES_SLOT)) return html;
	return html.replace(DIRECTORIES_SLOT, listingsHtml(list)).replace('id="directories" class="directories landing" hidden', 'id="directories" class="directories landing"');
}

/** Where `npm run web:build` puts the UI. */
export const WEB_DIST = fileURLToPath(new URL('../../web/dist', import.meta.url));

/**
 * Serves the built UI (a static PWA) at /ui/. The page talks to no route of
 * this API: it reads the chains from the data sources itself. Its
 * Content-Security-Policy comes from the build (dist/csp.txt, made from the
 * pipeline's data sources), plus frame-ancestors, which the page's <meta>
 * cannot carry.
 *
 * The share-card meta tags need absolute URLs: __PUBLIC_URL__ becomes `publicUrl`,
 * or else the request's origin, taken only if the Host is a plain host name.
 *
 * What the page says of paying in DOI ([data-pay-doi], hidden in the build) shows only where this
 * instance offers it (PAY_DOI=on): a static host without the API shows none of it.
 *
 * @param {import('express').Express} app
 * @param {string} dir
 * @param {string} [publicUrl]
 * The same for USDFC on Filecoin ([data-pay-usdfc]: the badge beside a Filecoin chain and the row in
 * the table), where PAY_NETWORKS names eip155:314 (#166).
 *
 * The list of directories the agent is in (#directories): its items are made per request from the registration
 * file (directories.js) and put in place of the slot; with none, the block stays hidden.
 *
 * What the page says of the invoice (#124): the build shows "on request" ([data-no-invoice]) and hides "an
 * e-invoice comes with every paid request" and what is kept for it ([data-invoice]); where this instance issues
 * invoices, the two are swapped. A static host without the API keeps the build's "on request".
 *
 * @param {{ doi?: boolean, usdfc?: boolean, invoice?: boolean, directories?: () => import('./directories.js').Listing[] }} [o]
 */
function mountUi(app, dir, publicUrl, { doi = false, usdfc = false, invoice = false, directories = () => [] } = {}) {
	const html = readFileSync(`${dir}/index.html`, 'utf8');
	// Each language under its own address, for search engines and shared links (apps/web/seo.js):
	// /ui/ is German, ?lang=en the English markup. ?lang=de is the German page, its canonical /ui/.
	const shown = (/** @type {string} */ h) => {
		let out = doi ? h.replaceAll(' data-pay-doi hidden', ' data-pay-doi') : h;
		if (usdfc) out = out.replaceAll(' data-pay-usdfc hidden', ' data-pay-usdfc');
		if (invoice) out = out.replaceAll(' data-invoice hidden', ' data-invoice').replaceAll(' data-no-invoice>', ' data-no-invoice hidden>');
		return out;
	};
	const page = shown(html);
	const english = existsSync(`${dir}/index.en.html`) ? shown(readFileSync(`${dir}/index.en.html`, 'utf8')) : page;
	const csp = existsSync(`${dir}/csp.txt`) ? readFileSync(`${dir}/csp.txt`, 'utf8').trim() : "default-src 'self'";
	app.get('/ui', (_req, res) => res.redirect(301, '/ui/'));
	app.get('/ui/', (req, res) => {
		res.setHeader('Content-Security-Policy', `${csp}; frame-ancestors 'none'`);
		res.setHeader('Referrer-Policy', 'no-referrer');
		res.setHeader('Cache-Control', 'no-cache');
		const en = req.query.lang === 'en';
		res.setHeader('Content-Language', en ? 'en' : 'de');
		res.type('html').send(withDirectories((en ? english : page).replaceAll('__PUBLIC_URL__', origin(req, publicUrl)), directories()));
	});
	// For crawlers: what may be read, and the page's addresses. Cancel links of subscriptions stay out.
	app.get('/robots.txt', (req, res) => {
		const base = origin(req, publicUrl);
		res.setHeader('Cache-Control', 'public, max-age=3600');
		res.type('text/plain').send(['User-agent: *', 'Allow: /', 'Disallow: /eigenbeleg/', ...(base ? [`Sitemap: ${base}/sitemap.xml`] : []), ''].join('\n'));
	});
	app.get('/sitemap.xml', (req, res) => {
		const base = origin(req, publicUrl);
		if (!base) {
			res.status(404).json({ error: 'not found' });
			return;
		}
		// German is /ui/ itself (and x-default); ?lang=de only points there, so it is not listed.
		const urls = ['', '?lang=en'].map((q) => `${base}/ui/${q}`);
		const links = [`<xhtml:link rel="alternate" hreflang="de" href="${urls[0]}"/>`, `<xhtml:link rel="alternate" hreflang="en" href="${urls[1]}"/>`, `<xhtml:link rel="alternate" hreflang="x-default" href="${urls[0]}"/>`].join('');
		res.setHeader('Cache-Control', 'public, max-age=3600');
		res.type('application/xml').send(
			`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${urls.map((u) => `<url><loc>${u}</loc>${links}</url>`).join('\n')}\n</urlset>\n`
		);
	});
	// Browsers and crawlers ask for it at the root; the icon is the page's.
	app.get('/favicon.ico', (_req, res) => res.redirect(301, '/ui/icons/icon-192.png'));
	app.use('/ui/assets', express.static(`${dir}/assets`, { index: false, fallthrough: false, immutable: true, maxAge: '1y' }));
	// The service worker, the manifest, icons and share cards: revalidated, so a new version is seen.
	app.get('/ui/index.html', (_req, res) => res.redirect(301, '/ui/'));
	app.use('/ui', express.static(dir, { index: false, fallthrough: false, maxAge: 0 }));
}
