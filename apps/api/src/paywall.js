// SPDX-License-Identifier: AGPL-3.0-or-later
// The x402 paywall in front of POST /eigenbeleg: what is sold, at which price, on which route, and what the
// 402 and GET / say about it. How a payment is verified and settled on each network – the schemes, the
// facilitators, the relayers – is @le-space/pay/x402 (createX402), shared with Le Space's other services.
//
//   x402  x402 `exact`, USDC, on one or more networks (PAY_NETWORKS); the
//         payer picks one from the 402. This server is its own facilitator:
//         - near:mainnet / near:testnet: the client signs a NEP-366 delegate
//           action for one USDC ft_transfer to PAY_TO; a relayer account
//           submits it, so the payer needs no NEAR for gas.
//           (x402 spec: specs/schemes/exact/scheme_exact_near.md)
//         - eip155:8453 (Base), eip155:1 (Ethereum): the client signs an
//           EIP-3009 transferWithAuthorization of USDC to PAY_TO_EVM; this
//           server's EVM relayer (EVM_RELAYER_KEY) submits it and pays the
//           gas, so the payer needs no ETH. Ethereum's gas costs more than a
//           cheap document, so each network may have its own price.
//           With CDP_API_KEY_ID and CDP_API_KEY_SECRET, Base alone goes to Coinbase's hosted
//           facilitator instead (@le-space/pay): it verifies, screens and settles the payment, and its
//           catalogue (the x402 Bazaar) lists the route. Off until both are set.
//         - eip155:314 (Filecoin, #166): the same with USDFC, Filecoin's
//           dollar stablecoin, which implements EIP-3009 too; the relayer
//           pays the gas in FIL. x402 knows no default asset there, so the
//           dollar price is turned into USDFC here (18 decimals, 1:1).
//         - hedera:mainnet: USDC (HTS token 0.0.456858) only. The client signs a
//           TransferTransaction whose fee payer is the facilitator's account;
//           a hosted facilitator (HEDERA_FACILITATOR_URL, default Blocky402's
//           mainnet) verifies it, pays the fee and submits it. This server holds
//           no Hedera key for payments.
//         `near` is the old name of this mode with one NEAR network.
//         - a chain's own coin (DOI on Doichain, onchain.js; only with PAY_DOI=on
//           and DOI_PAY_TO or DOI_XPUB; switched off until further notice): a plain
//           transaction the payer signs and this server broadcasts, scheme
//           `onchain`, or (with DOI_XPUB) a wallet pays the address of its
//           order. Final only after a block, so the answer is 202 first;
//           only on POST /eigenbeleg, not for subscriptions.
//         - Bitcoin over Lightning (lnbtc:…, lightning.js): built, and switched off. Only with
//           LN_INVOICE_URL, LN_INVOICE_PASSWORD and LN_PAYTO, never in a production build. The 402
//           carries a fresh invoice tied to the request; the payer sends back its preimage, which
//           is checked here without asking the node. Without those settings nothing below changes.
//   ping  PingPay Agent Pay: the agent pays USDC on Base (or another origin
//         chain), NEAR Intents settles to the NEAR recipient configured in the
//         Ping dashboard. Mainnet only: NEAR Intents has no testnet.
//   none  no payment, for local development and the tests; the server says so
//         on every response.

import { keepSecret } from '@le-space/pay/redact';
import { NETWORKS as KNOWN, TEST_NETWORKS, USDFC, toUnits } from '@le-space/pay/stablecoins';
import {
	CDP_NETWORK,
	HEDERA_MAINNET,
	HEDERA_MAINNET_FACILITATOR,
	HEDERA_TESTNET,
	HEDERA_TESTNET_FACILITATOR,
	SETTLE_FAILED,
	VERIFY_FAILED,
	createX402,
	guardFacilitator as guard,
	networksOf
} from '@le-space/pay/x402';
import { paymentMiddleware } from '@x402/express';

import { coinPriceFor, documentOf, perDocument, priceFor, timesMonths } from '@eigenbeleg/pipeline/prices';

import { nearSecretKey } from './keys.js';
import { checkOnchain, checkPayments } from './release.js';
import { createLightning } from './lightning.js';
import { NOT_JUDGED, REASONS, coinsOff, createOnchain } from './onchain.js';
import { MONTHS, MONTH_CHOICES, ROUTE as SUBSCRIBE_ROUTE, routeFor } from './subscriptions.js';
import { discoveryExtensions } from './describe.js';

export { HEDERA_MAINNET, HEDERA_MAINNET_FACILITATOR, HEDERA_TESTNET, HEDERA_TESTNET_FACILITATOR, SETTLE_FAILED, USDFC, VERIFY_FAILED, toUnits };

/** The refusals of a payment in a chain's own coin (onchain.js): fixed texts of this server, which a payer may read as they are. */
const ONCHAIN_REASONS = new Set([NOT_JUDGED, ...Object.entries(REASONS).map(([k, v]) => `onchain_${k}: ${v}`)]);

/**
 * A facilitator whose answers carry no error text to the payer (@le-space/pay/x402): fixed texts and reason
 * codes, and this server's own refusals.
 * @param {any} f a facilitator client: verify, settle, getSupported
 * @param {(line: string) => void} log
 */
export const guardFacilitator = (f, log) => guard(f, log, { reasons: ONCHAIN_REASONS });

export const ROUTE = 'POST /eigenbeleg';
/** The instance's icon, a PNG the web UI serves (apps/web/public/icons). */
export const ICON_PATH = '/ui/icons/icon-192.png';
/**
 * What the route sells, in every 402 (`resource.description`) and so in a catalogue that lists the route (the x402
 * Bazaar): who provides it, what comes back, for whom, and that it is paid per request. It describes; it tells a
 * reader nothing to do (a catalogue keeps out a text that reads as an instruction to an agent), and stays under the
 * 500 characters Coinbase's facilitator takes (describe.test.js).
 */
export const DESCRIPTION =
	"Eigenbeleg API by Le Space UG: bookkeeping documents for a business's own blockchain addresses in a period. Returns account statements (Kontoauszug) and self-issued receipts (Eigenbeleg, a proof of payment where nobody invoices) as PDF/A and CSV, each payment valued at the day's EUR rate, from public chain data of NEAR, Bitcoin, Solana, Hedera, Filecoin and other chains. Paid per request; the price depends on the document and is the amount of this offer.";
export const SUBSCRIBE_DESCRIPTION = `Subscription: ${MONTHS} monthly Kontoauszüge by mail, paid once`;
/** @param {number} months */
export const subscribeDescription = (months) => `Subscription: ${months} monthly Kontoauszüge by mail, paid once`;

/**
 * The subscription's price: `months` times the single price, "$0.005" → "$0.06" for a year.
 * The plain route sells MONTHS (PRICE_SUBSCRIPTION may set it apart); the route per months
 * always sells at months × the price.
 *
 * @param {string} price
 * @param {number} [months]
 */
export function subscriptionPriceOf(price, months = MONTHS) {
	return timesMonths(price, months);
}

/** The documents, each with its own price (@eigenbeleg/pipeline/prices); "beide" costs the sum. */
const DOCS = /** @type {const} */ (['eigenbelege', 'kontoauszug', 'beide']);

/**
 * The document a request in the x402 middleware asks for: its body's `document`, else the route's
 * default. The body is parsed and checked before the middleware (app.js), so the 402 and the
 * verification of the payment price the same document.
 * @param {any} context the x402 middleware's request context
 * @param {import('@eigenbeleg/pipeline/prices').Document} [fallback]
 */
export const documentIn = (context, fallback) => documentOf(context?.adapter?.getBody?.(), fallback);

/**
 * The networks this server can take USDC (on Filecoin USDFC) on, and what the 402 and GET / call them.
 *
 * near:testnet in PAY_NETWORKS: development and tests only (EIGENBELEG_DEV_TESTNET=1; a production build refuses it,
 * release.js). Production takes testnet USDC only on its own test route, for testnet data (createTestnetPaywall).
 * Hedera is USDC only: HBAR would need a market rate at the moment of payment (prices.js has USD prices).
 */
export const NETWORKS = KNOWN;

/**
 * @param {object} c
 * @param {'x402' | 'near' | 'ping' | 'none'} c.mode
 * @param {string} [c.price] e.g. "$0.005" (USDC), for every network without its own
 * @param {Record<string, string>} [c.prices] per network, e.g. { 'eip155:1': '$0.10' }
 * @param {string} [c.subscriptionPrice] the subscription's price (POST /eigenbeleg/subscribe); default MONTHS × the price
 * @param {Record<string, string>} [c.subscriptionPrices] per network
 * @param {string[]} [c.networks] the networks to take USDC on (keys of NETWORKS); default: [c.network]
 * @param {'near:testnet' | 'near:mainnet'} [c.network] the old single-network setting
 * @param {string} [c.payTo] NEAR account that receives the USDC
 * @param {string} [c.relayerId] NEAR account that submits the delegate action and pays its gas
 * @param {string} [c.relayerKey] its secret key; else read from the near-cli keychain
 * @param {string} [c.rpcUrl] a NEAR RPC instead of the default
 * @param {string} [c.payToEvm] the 0x address that receives the USDC on Base and Ethereum
 * @param {string} [c.evmRelayerKey] 0x private key of the account that submits EIP-3009 transfers and pays their gas
 * @param {Record<string, string>} [c.evmRpcUrls] per EVM network, the relayer's RPC URL; else Alchemy with evmRelayerAlchemyKey,
 *   else with alchemyKey, else the chain's public RPC
 * @param {string} [c.evmRelayerAlchemyKey] EVM_RELAYER_ALCHEMY_KEY: the relayer's own Alchemy key, apart from the reads' ALCHEMY_KEY
 * @param {string} [c.alchemyKey] ALCHEMY_KEY, the reads' key; the relayer's only where it has none of its own
 * @param {(line: string) => void} [c.log] where a failed verification or settlement is told, without keys; default stdout
 * @param {number} [c.timeoutSeconds] how far ahead the payer's signed payment may expire; browser wallets sign with up to 200 NEAR blocks
 * @param {string} [c.pingApiKey]
 * @param {string} [c.pingUrl]
 * @param {string} [c.pingAmountOut] destination USDC base units (>= 200000)
 * @param {object} [c.onchain] a payment in a chain's own coin beside USDC (onchain.js); unset: not offered
 * @param {boolean} [c.onchain.offered] true: offered in the 402 (PAY_DOI=on). Otherwise switched off: in no 402
 *   and no text, an order gets 410, and only payments made before are still redeemed
 * @param {import('@le-space/pay/networks').Network} c.onchain.network
 * @param {string} [c.onchain.payTo] the one address that receives the coin; or
 * @param {string} [c.onchain.xpub] the account's extended public key: an address per order (never in an answer or a log)
 * @param {import('./onchain.js').OrderStore} [c.onchain.orders] where the orders are kept
 * @param {number} [c.onchain.gap]
 * @param {string} [c.onchain.price] a decimal of the coin; default: the published price
 * @param {number} [c.onchain.confirmations] default 1
 * @param {import('./onchain.js').PaymentStore} c.onchain.store
 * @param {string[]} [c.onchain.servers] ElectrumX servers instead of the network's
 * @param {Parameters<typeof createOnchain>[0]['open']} [c.onchain.open] a test's fake server
 * @param {() => Date} [c.onchain.now]
 * @param {Omit<Parameters<typeof createLightning>[0], 'usdFor' | 'timeoutSeconds' | 'log'>} [c.lightning] Bitcoin over Lightning
 *   beside USDC (lightning.js): the node that creates invoices, its public key, the replay store, the rate. Unset: not
 *   offered, and nothing of it in any answer. server.js sets it only outside production (release.js, checkLightning)
 * @param {boolean} [c.production] a production build (release.js): mainnet payments only
 * @param {boolean} [c.allowTestnet] EIGENBELEG_DEV_TESTNET=1: testnet payments, outside production only
 * @param {object} [c.hedera] hedera:mainnet in PAY_NETWORKS
 * @param {string} [c.hedera.payTo] HEDERA_PAY_TO: the Hedera account (0.0.x) that receives the USDC; it must be associated with USDC
 * @param {string} [c.hedera.facilitatorUrl] HEDERA_FACILITATOR_URL; default Blocky402's mainnet
 * @param {string} [c.hedera.apiKey] HEDERA_FACILITATOR_API_KEY: sent as X-Api-Key, where the facilitator asks for one
 * @param {any} [c.hedera.facilitator] a test's facilitator client instead of the HTTP one
 * @param {(sale: { tx: string, asset: string, amount: string, what: string, usd?: string }) => unknown} [c.hedera.onSettled]
 *   called once for each payment settled on Hedera (the agent's ledger, hedera-ledger.js); not awaited. It is not told
 *   who paid: a customer's account is not written into the public ledger.
 * @param {object} [c.cdp] Coinbase's hosted facilitator for eip155:8453 (@le-space/pay/x402); without both values of its key: off, and
 *   Base is settled by this server's relayer like the other EVM networks
 * @param {string} [c.cdp.keyId] CDP_API_KEY_ID
 * @param {string} [c.cdp.keySecret] CDP_API_KEY_SECRET; signs each request to the facilitator, never sent or logged
 * @param {any} [c.cdp.facilitator] a test's facilitator client instead of the HTTP one
 * @param {string} [c.publicUrl] PUBLIC_URL: with it the 402 of POST /eigenbeleg names the instance's icon (`resource.iconUrl`,
 *   the web UI's /ui/icons/icon-192.png), which a catalogue shows beside the route
 * @returns {Promise<{ middleware: import('express').RequestHandler | null, info: Record<string, unknown>, step?: import('express').RequestHandler, keepBody?: (req: any, res: any, buf: Buffer) => void, lightning?: { network: string, ready: boolean } }>}
 */
export async function createPaywall(c) {
	if (c.lightning && c.production) throw new Error('production build: payment over Lightning is not released yet (apps/api/src/release.js)');
	if (c.lightning && c.mode !== 'x402' && c.mode !== 'near') throw new Error('payment over Lightning needs PAYWALL=x402: its offer stands in the same 402');
	keepSecret(c.alchemyKey, c.evmRelayerAlchemyKey, c.rpcUrl, ...Object.values(c.evmRpcUrls ?? {}), c.hedera?.apiKey, c.pingApiKey, c.cdp?.keyId, c.cdp?.keySecret);
	const log = c.log ?? ((/** @type {string} */ l) => console.log(l));
	const given = c.networks?.length ? c.networks : c.network ? [c.network] : [];
	const rpcUrls = [c.rpcUrl, ...Object.values(c.evmRpcUrls ?? {})].filter((u) => typeof u === 'string' && u !== '');
	checkPayments({ production: !!c.production, allowTestnet: !!c.allowTestnet, mode: c.mode, networks: c.mode === 'ping' ? [] : given, rpcUrls: /** @type {string[]} */ (rpcUrls) });
	/** @type {ReturnType<typeof createOnchain> | null} */
	let onchain = null;
	if (c.onchain) {
		const { network } = c.onchain;
		const published = perDocument((d) => coinPriceFor(network.id, d));
		// PRICE_<COIN> (development only) is one price for every document.
		const given = c.onchain.price;
		const prices = perDocument((d) => given ?? published[d]);
		if (DOCS.some((d) => prices[d] === undefined)) throw new Error(`${network.symbol} payments are switched on, but there is no price: PRICE_${network.symbol} (development), or a published one in packages/pipeline/src/prices.js`);
		const confirmations = c.onchain.confirmations ?? 1;
		for (const d of DOCS) checkOnchain({ production: !!c.production, mode: c.mode, symbol: network.symbol, price: /** @type {string} */ (prices[d]), published: published[d], confirmations, servers: c.onchain.servers?.length ? c.onchain.servers : network.electrum });
		const { offered: _offered, ...settings } = c.onchain;
		onchain = createOnchain({ ...settings, price: /** @type {Record<import('@eigenbeleg/pipeline/prices').Document, string>} */ (prices), confirmations, redeemOnly: c.onchain.offered !== true });
	}
	if (c.mode === 'none') return { middleware: null, info: { mode: 'none', note: 'no payment: development mode' } };

	if (c.mode === 'ping') {
		if (!c.pingApiKey) throw new Error('PAYWALL=ping needs PING_API_KEY');
		const { agentPayX402 } = await import('@pingpay/agentpay-middleware');
		const amountOut = c.pingAmountOut ?? '200000';
		const subscriptionOut = String(Number(amountOut) * MONTHS);
		return {
			step: coinsOff,
			middleware: /** @type {any} */ (
				agentPayX402({
					apiKey: c.pingApiKey,
					facilitatorUrl: c.pingUrl ?? 'https://pay.pingpay.io/agentpay/x402',
					routes: {
						[ROUTE]: { amountOut, description: DESCRIPTION },
						[SUBSCRIBE_ROUTE]: { amountOut: subscriptionOut, description: SUBSCRIBE_DESCRIPTION },
						...Object.fromEntries(MONTH_CHOICES.map((m) => [routeFor(m), { amountOut: String(Number(amountOut) * m), description: subscribeDescription(m) }]))
					}
				})
			),
			info: { mode: 'ping', facilitator: c.pingUrl ?? 'https://pay.pingpay.io/agentpay/x402', amountOut, asset: 'USDC (settles to the NEAR recipient set in Ping)', network: 'mainnet', subscription: { amountOut: subscriptionOut, months: MONTHS, perMonths: { route: `${SUBSCRIBE_ROUTE}/<months>`, months: `1 to ${MONTHS}`, amountOut: 'months × amountOut' } } }
		};
	}

	if (c.mode !== 'x402' && c.mode !== 'near') throw new Error(`unknown PAYWALL ${c.mode}`);
	const networks = networksOf(given);
	// The published prices (@eigenbeleg/pipeline/prices) per document, unless PRICE / PRICE_<NETWORK>
	// set others (development only; one price for every document).
	/** @typedef {import('@eigenbeleg/pipeline/prices').Document} Document */
	const priceOf = (/** @type {string} */ n, /** @type {Document} */ d) => c.prices?.[n] ?? c.price ?? priceFor(n, d);
	const subscriptionPriceFor = (/** @type {string} */ n, /** @type {Document} */ d) => c.subscriptionPrices?.[n] ?? c.subscriptionPrice ?? subscriptionPriceOf(priceOf(n, d));
	// A production build charges what the page and /llms.txt publish, nothing else: a price
	// change is a change of @eigenbeleg/pipeline/prices, so page and API change together.
	if (c.production) {
		for (const n of networks) {
			for (const d of DOCS) {
				if (priceOf(n, d) !== priceFor(n, d)) throw new Error(`production build: the price on ${n} for ${d} is ${priceOf(n, d)}, the published one ${priceFor(n, d)}. Leave PRICE and PRICE_* unset; prices change in packages/pipeline/src/prices.js.`);
				if (subscriptionPriceFor(n, d) !== subscriptionPriceOf(priceFor(n, d))) throw new Error(`production build: the subscription on ${n} for ${d} costs ${subscriptionPriceFor(n, d)}, the published ${subscriptionPriceOf(priceFor(n, d))}. Leave PRICE_SUBSCRIPTION* unset.`);
			}
		}
	}
	const timeout = c.timeoutSeconds ?? 300;

	const {
		server,
		facilitator,
		/** The networks and their recipients; the price of each is set per request (below). */
		offers,
		relayers,
		hosted,
		gasRelayers,
		cdp: cdpOn,
		accept
	} = await createX402({
		networks,
		near: { payTo: c.payTo, relayerId: c.relayerId, relayerKey: (short) => nearSecretKey(/** @type {string} */ (c.relayerId), short, c.relayerKey), rpcUrl: c.rpcUrl },
		evm: { payTo: c.payToEvm, relayerKey: c.evmRelayerKey, rpcUrls: c.evmRpcUrls, alchemyKey: c.evmRelayerAlchemyKey || c.alchemyKey },
		hedera: c.hedera,
		cdp: c.cdp,
		reasons: ONCHAIN_REASONS,
		timeoutSeconds: timeout,
		log
	});
	if (c.hedera?.onSettled && hosted[HEDERA_MAINNET]) {
		const onSettled = c.hedera.onSettled;
		// After the money moved: tell the ledger, without the payer, and do not make the payer wait for it.
		server.onAfterSettle(async ({ requirements, result }) => {
			if (requirements.network !== HEDERA_MAINNET || !result.success || !result.transaction) return;
			void Promise.resolve()
				.then(() => onSettled({ tx: result.transaction, asset: requirements.asset, amount: requirements.amount, what: 'documents', usd: usdOf(requirements.asset, requirements.amount) }))
				.catch(() => {});
		});
	}

	// The price of each request follows the document its body asks for: POST /eigenbeleg is
	// eigenbelege by default, a subscription kontoauszug; "beide" costs the sum.
	/** @param {{ network: string }} o @param {(context: any) => string} price */
	const exact = (o, price) => accept(o.network, price);
	// The order of a 402's offers: as the networks were configured; with Coinbase's facilitator on, Base first.
	// Coinbase's validator judged the route by its first offer alone (tried on 28 December 2026), and a client that can pay on several networks and
	// states no preference takes the first, so the route's payments reach the facilitator that lists it.
	// GET / and the texts keep their order (`offers`).
	const listed = cdpOn ? [...offers.filter((o) => o.network === CDP_NETWORK), ...offers.filter((o) => o.network !== CDP_NETWORK)] : offers;
	const accepts = listed.map((o) => exact(o, (context) => priceOf(o.network, documentIn(context))));
	const subscriptionAccepts = listed.map((o) => exact(o, (context) => subscriptionPriceFor(o.network, documentIn(context, 'kontoauszug'))));
	// The route per months (1 to MONTHS) always sells at months × the price: the same networks and recipients.
	const monthRoutes = Object.fromEntries(
		MONTH_CHOICES.map((m) => [
			routeFor(m),
			{ accepts: listed.map((o) => exact(o, (context) => subscriptionPriceOf(priceOf(o.network, documentIn(context, 'kontoauszug')), m))), description: subscribeDescription(m), mimeType: 'application/json' }
		])
	);
	const first = offers[0].network;
	// Bitcoin over Lightning, where it is configured (lightning.js): the same routes, the same USD prices, turned
	// into satoshis per request. It is in no `offers`, so GET / and the other texts do not name it.
	const lightning = c.lightning
		? createLightning({
				...c.lightning,
				timeoutSeconds: timeout,
				log,
				// The USD price of a request, as the routes below price it: by its path and its body's document.
				usdFor: (req) => {
					const n = /** @type {string} */ (lightningNetwork);
					if (req.method !== 'POST') return null;
					if (req.path === '/eigenbeleg') return priceOf(n, documentOf(req.body));
					if (req.path === '/eigenbeleg/subscribe') return subscriptionPriceFor(n, documentOf(req.body, 'kontoauszug'));
					const months = /^\/eigenbeleg\/subscribe\/([1-9]\d?)$/.exec(req.path);
					return months && MONTH_CHOICES.includes(Number(months[1])) ? subscriptionPriceOf(priceOf(n, documentOf(req.body, 'kontoauszug')), Number(months[1])) : null;
				}
			})
		: null;
	const lightningNetwork = lightning?.network;
	const lightningReady = lightning ? await lightning.start() : false;
	// What to send, in every 402 (describe.js): x402's discovery extension. Only on the one-off
	// route: a subscription's body carries a mail address, and nobody should try it out from a catalogue.
	const { bazaarResourceServerExtension } = await import('@x402/extensions/bazaar');
	server.registerExtension(bazaarResourceServerExtension);
	const extensions = await discoveryExtensions();
	// The coin's offer stands only in the one-off route's 402: a subscription is not sold for it yet.
	if (onchain) {
		facilitator.register(/** @type {any} */ (onchain.network.caip2), /** @type {any} */ (onchain.facilitatorScheme));
		server.register(/** @type {any} */ (onchain.network.caip2), /** @type {any} */ (onchain.serverScheme));
	}
	if (lightning) {
		facilitator.register(/** @type {any} */ (lightning.network), /** @type {any} */ (lightning.facilitatorScheme));
		server.register(/** @type {any} */ (lightning.network), /** @type {any} */ (lightning.serverScheme));
	}
	// Offered: the coin stands in the 402. Switched off (PAY_DOI unset) it stands in none; a payment made
	// before is let through by the step (res.locals.onchainRedeem) to a second middleware that still knows it.
	const offered = onchain && c.onchain?.offered === true;
	const iconUrl = c.publicUrl && /^https:\/\//.test(c.publicUrl) ? `${c.publicUrl.replace(/\/+$/, '')}${ICON_PATH}` : null;
	// With `ln`, every route's accepts end with the Lightning offer; its amount and invoice are the request's own.
	const withLn = (/** @type {any[]} */ list, /** @type {boolean} */ ln) => (ln && lightning ? [...list, lightning.accept] : list);
	const routesWith = (/** @type {boolean} */ coin, ln = false) => ({
		[ROUTE]: { accepts: withLn(coin && onchain ? [...accepts, onchain.accept] : accepts, ln), description: DESCRIPTION, mimeType: 'application/pdf', ...(iconUrl ? { iconUrl } : {}), extensions },
		[SUBSCRIBE_ROUTE]: { accepts: withLn(subscriptionAccepts, ln), description: SUBSCRIBE_DESCRIPTION, mimeType: 'application/json' },
		...(ln ? Object.fromEntries(Object.entries(monthRoutes).map(([route, r]) => [route, { ...r, accepts: withLn(r.accepts, ln) }])) : monthRoutes)
	});
	const main = /** @type {import('express').RequestHandler} */ (paymentMiddleware(/** @type {any} */ (routesWith(Boolean(offered))), server));
	const redeem = onchain && !offered ? /** @type {import('express').RequestHandler} */ (paymentMiddleware(/** @type {any} */ (routesWith(true)), server)) : null;
	/** @type {import('express').RequestHandler} */
	const plain = redeem ? (req, res, next) => (res.locals.onchainRedeem ? redeem : main)(req, res, next) : main;
	const coinStep = onchain ? onchain.step : coinsOff;
	// Lightning: a request for which an invoice could be made (or whose Lightning payment holds) goes to a middleware
	// whose routes carry the offer; every other request to the ones above, whose 402 is what it is without Lightning.
	const mainLn = lightning ? /** @type {import('express').RequestHandler} */ (paymentMiddleware(/** @type {any} */ (routesWith(Boolean(offered), true)), server)) : null;
	const redeemLn = lightning && redeem ? /** @type {import('express').RequestHandler} */ (paymentMiddleware(/** @type {any} */ (routesWith(true, true)), server)) : null;
	return {
		middleware: lightning && mainLn ? (req, res, next) => lightning.step(req, res, (/** @type {unknown} */ e) => (e ? next(e) : (lightning.has(req) ? (res.locals.onchainRedeem && redeemLn ? redeemLn : mainLn) : plain)(req, res, next))) : plain,
		step: lightning ? (req, res, next) => coinStep(req, res, (/** @type {unknown} */ e) => (e ? next(e) : lightning.step(req, res, next))) : coinStep,
		...(lightning ? { keepBody: lightning.keepBody, lightning: { network: lightning.network, ready: lightningReady } } : {}),
		relayers: gasRelayers,
		info: {
			mode: 'x402',
			scheme: 'exact',
			// Kept for readers of the single-network shape (the first network); `price` is that of the default document, eigenbelege.
			network: first,
			price: priceOf(first, 'eigenbelege'),
			prices: perDocument((d) => priceOf(first, d)),
			pricing: "by the body's document: eigenbelege (the default), kontoauszug, or beide (the sum); the 402 names the price of the request sent",
			asset: NETWORKS[/** @type {keyof typeof NETWORKS} */ (first)].asset,
			payTo: offers[0].payTo,
			gasless: true,
			accepts: offers.map((o) => {
				const meta = NETWORKS[/** @type {keyof typeof NETWORKS} */ (o.network)];
				const by = hosted[o.network] ? { facilitator: hosted[o.network] } : { relayer: relayers[o.network] };
				return { network: o.network, name: meta.name, asset: meta.asset, price: priceOf(o.network, 'eigenbelege'), prices: perDocument((d) => priceOf(o.network, d)), payTo: o.payTo, ...by, gasless: true };
			}),
			// A chain's own coin, where offered: its own scheme, two steps, no relayer (onchain.js).
			...(offered && onchain ? { coins: [onchain.info] } : {}),
			subscription: {
				months: MONTHS,
				// `price` is that of the subscription's default document, kontoauszug.
				price: subscriptionPriceFor(first, 'kontoauszug'),
				prices: perDocument((d) => subscriptionPriceFor(first, d)),
				accepts: offers.map((o) => ({ network: o.network, price: subscriptionPriceFor(o.network, 'kontoauszug'), prices: perDocument((d) => subscriptionPriceFor(o.network, d)) })),
				perMonths: { route: `${SUBSCRIBE_ROUTE}/<months>`, months: `1 to ${MONTHS}`, price: `months × the price of one request for the document (on ${first} per month: ${subscriptionPriceOf(priceOf(first, 'kontoauszug'), 1)} for a Kontoauszug, ${subscriptionPriceOf(priceOf(first, 'eigenbelege'), 1)} for Eigenbelege, ${subscriptionPriceOf(priceOf(first, 'beide'), 1)} for both)` }
			}
		}
	};
}

/** The test route: the same Eigenbeleg, paid with testnet money, for testnet data only (app.js). */
export const TESTNET_ROUTE = 'POST /testnet/eigenbeleg';
export const TESTNET_DESCRIPTION = 'TESTNET, test only, no value: an Eigenbeleg of testnet addresses, marked TESTNET, paid with testnet USDC (on Hedera also testnet HBAR)';
/** A NEAR testnet account: named (….testnet) or implicit (64 hex). */
const TESTNET_ACCOUNT = /^([a-z0-9_-]+\.)*[a-z0-9_-]+\.testnet$|^[0-9a-f]{64}$/;

/**
 * A USD price in tinybars at a fixed test rate: "$0.005" at 10 HBAR per USD → "5000000".
 * Testnet HBAR has no value, so the rate is a setting, not a market price.
 *
 * @param {string} price e.g. "$0.105"
 * @param {string} hbarPerUsd a positive decimal, e.g. "10"
 */
export function tinybarsFor(price, hbarPerUsd) {
	const usd = /^\$(\d+)(?:\.(\d{1,6}))?$/.exec(price);
	const rate = /^(\d{1,6})(?:\.(\d{1,2}))?$/.exec(hbarPerUsd);
	if (!usd) throw new Error(`not a USD price: ${price}`);
	if (!rate || Number(hbarPerUsd) <= 0) throw new Error('TESTNET_HEDERA_HBAR_PER_USD: a positive decimal with at most two places, e.g. 10');
	// micro-USD × hundredths of HBAR per USD = 1e-8 HBAR = tinybars
	return (BigInt(usd[1] + (usd[2] ?? '').padEnd(6, '0')) * BigInt(rate[1] + (rate[2] ?? '').padEnd(2, '0'))).toString();
}

/**
 * What a payment on Hedera was worth in USD, by its price: USDC 1:1, HBAR at the fixed test rate it was
 * priced at. undefined when it cannot be said.
 * @param {string} asset @param {string} amount base units @param {string} [hbarPerUsd]
 */
export function usdOf(asset, amount, hbarPerUsd) {
	if (!/^\d+$/.test(String(amount))) return undefined;
	const v = asset === '0.0.0' ? (hbarPerUsd ? Number(amount) / 1e8 / Number(hbarPerUsd) : NaN) : Number(amount) / 1e6;
	return Number.isFinite(v) ? v.toFixed(6).replace(/\.?0+$/, '') : undefined;
}

/**
 * The paywall of the test route, beside the main one: testnet networks only, their own
 * recipients, never a mainnet network. It can run in production too, because what it sells is
 * only ever testnet data (app.js refuses anything else before the 402), marked TESTNET in every PDF.
 *
 *   - near:testnet (TESTNET_PAY_TO): this server is the facilitator, its relayer pays the gas.
 *   - hedera:testnet (TESTNET_HEDERA_PAY_TO): x402 `exact` with @x402/hedera. The payer signs a
 *     TransferTransaction whose fee payer is the facilitator's account; the facilitator
 *     (Blocky402) verifies it, signs as fee payer and submits it. USDC (HTS token 0.0.429274;
 *     payer and recipient must be associated with it), and with TESTNET_HEDERA_HBAR_PER_USD
 *     also testnet HBAR, which needs no association.
 *
 * With neither recipient there is no paywall, and the test route is off.
 *
 * @param {object} c
 * @param {string} [c.payTo] TESTNET_PAY_TO: the NEAR testnet account that receives the testnet USDC
 * @param {string} [c.relayerId] TESTNET_RELAYER_ACCOUNT_ID: the testnet account that pays the gas
 * @param {string} [c.relayerKey] TESTNET_RELAYER_SECRET_KEY; else read from the near-cli keychain
 * @param {string} [c.rpcUrl] TESTNET_NEAR_RPC_URL: a NEAR testnet RPC instead of the default
 * @param {number} [c.timeoutSeconds]
 * @param {(line: string) => void} [c.log] where a failed verification or settlement is told, without keys; default stdout
 * @param {object} [c.hedera] Hedera testnet beside (or instead of) NEAR testnet
 * @param {string} [c.hedera.payTo] TESTNET_HEDERA_PAY_TO: the Hedera testnet account (0.0.x) that is paid
 * @param {string} [c.hedera.facilitatorUrl] TESTNET_HEDERA_FACILITATOR_URL; default Blocky402's testnet
 * @param {string} [c.hedera.hbarPerUsd] TESTNET_HEDERA_HBAR_PER_USD: also take testnet HBAR, at this fixed test rate
 * @param {any} [c.hedera.facilitator] a test's facilitator client instead of the HTTP one
 * @param {(sale: { tx: string, asset: string, amount: string, counterparty?: string, what: string, usd?: string }) => unknown} [c.hedera.onSettled]
 *   called once for each payment settled on Hedera (the agent's ledger, hedera-ledger.js); not awaited
 * @returns {Promise<{ middleware: import('express').RequestHandler, info: Record<string, unknown> } | null>}
 */
export async function createTestnetPaywall(c) {
	const hedera = c.hedera?.payTo ? c.hedera : null;
	if (!c.payTo && !hedera) return null;
	keepSecret(c.rpcUrl);
	const NEAR = 'near:testnet';
	if (c.payTo) {
		if (!TESTNET_ACCOUNT.test(c.payTo)) throw new Error('TESTNET_PAY_TO must be a NEAR testnet account (….testnet)');
		if (!c.relayerId || !TESTNET_ACCOUNT.test(c.relayerId)) throw new Error('the test route needs TESTNET_RELAYER_ACCOUNT_ID, a NEAR testnet account (….testnet) that pays the gas');
		if (c.rpcUrl && !/testnet/i.test(c.rpcUrl)) throw new Error('TESTNET_NEAR_RPC_URL must be a NEAR testnet RPC');
	}
	const { server, hosted, accept } = await createX402({
		networks: [...(c.payTo ? [NEAR] : []), ...(hedera ? [HEDERA_TESTNET] : [])],
		near: { payTo: c.payTo, relayerId: c.relayerId, relayerKey: (short) => nearSecretKey(/** @type {string} */ (c.relayerId), short, c.relayerKey), rpcUrl: c.rpcUrl },
		hedera: hedera ? { payTo: hedera.payTo, facilitatorUrl: hedera.facilitatorUrl, facilitator: hedera.facilitator } : undefined,
		reasons: ONCHAIN_REASONS,
		timeoutSeconds: c.timeoutSeconds ?? 300,
		log: c.log
	});
	/** @type {any[]} */
	const accepts = [];
	/** @type {Record<string, unknown>[]} */
	const offers = [];

	if (c.payTo) {
		// The published prices, by the body's document, as on POST /eigenbeleg.
		accepts.push(accept(NEAR, (/** @type {any} */ context) => priceFor(NEAR, documentIn(context))));
		const meta = NETWORKS[NEAR];
		offers.push({ network: NEAR, name: meta.name, asset: meta.asset, price: priceFor(NEAR), prices: perDocument((d) => priceFor(NEAR, d)), payTo: c.payTo, relayer: c.relayerId, gasless: true });
	}

	if (hedera) {
		const network = HEDERA_TESTNET;
		const rate = hedera.hbarPerUsd;
		if (rate !== undefined) tinybarsFor('$1', rate);
		const usd = (/** @type {import('@eigenbeleg/pipeline/prices').Document} */ d) => priceFor(network, d);
		accepts.push(accept(network, (/** @type {any} */ context) => usd(documentIn(context))));
		const { name, asset } = TEST_NETWORKS[network];
		const shared = { network, name, payTo: hedera.payTo, facilitator: hosted[network], gasless: true };
		offers.push({ ...shared, asset, price: usd('eigenbelege'), prices: perDocument(usd) });
		if (rate !== undefined) {
			const { HBAR_ASSET_ID } = await import('@x402/hedera');
			const hbar = (/** @type {import('@eigenbeleg/pipeline/prices').Document} */ d) => tinybarsFor(usd(d), rate);
			accepts.push(accept(network, (/** @type {any} */ context) => ({ amount: hbar(documentIn(context)), asset: HBAR_ASSET_ID })));
			const inHbar = (/** @type {string} */ tinybars) => `${Number(tinybars) / 1e8} HBAR`;
			offers.push({ ...shared, asset: `HBAR (testnet, asset ${HBAR_ASSET_ID}; amounts in tinybars)`, price: inHbar(hbar('eigenbelege')), prices: perDocument((d) => inHbar(hbar(d))), rate: `${rate} testnet HBAR per USD, a fixed test rate` });
		}
	}

	if (hedera?.onSettled) {
		const onSettled = hedera.onSettled;
		// After the money moved: tell the ledger, and do not make the payer wait for it.
		server.onAfterSettle(async ({ requirements, result, paymentPayload }) => {
			if (requirements.network !== HEDERA_TESTNET || !result.success || !result.transaction) return;
			const description = /** @type {any} */ (paymentPayload).resource?.description;
			void Promise.resolve()
				.then(() => onSettled({ tx: result.transaction, asset: requirements.asset, amount: requirements.amount, counterparty: result.payer, what: typeof description === 'string' && description.startsWith('TESTNET') ? 'documents of testnet addresses (test route)' : 'documents', usd: usdOf(requirements.asset, requirements.amount, hedera?.hbarPerUsd) }))
				.catch(() => {});
		});
	}
	return {
		middleware: /** @type {any} */ (paymentMiddleware(/** @type {any} */ ({ [TESTNET_ROUTE]: { accepts, description: TESTNET_DESCRIPTION, mimeType: 'application/pdf' } }), server)),
		info: { mode: 'x402', testnet: true, endpoint: TESTNET_ROUTE, accepts: offers }
	};
}
