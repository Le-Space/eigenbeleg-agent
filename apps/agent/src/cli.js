// SPDX-License-Identifier: AGPL-3.0-or-later
// The agent on the command line.
//
//   npm run agent -- --chain near --network testnet --address me.testnet --month 2026-10 \
//     --name "Wolkenfabrik Hosting GmbH" --postal "Musterstraße 1, 12345 Beispielstadt"
//   npm run agent -- --job job.json
//   npm run agent -- --market --watch      the agent on the NEAR AI Agent Market, as the server runs it
//
// Settings from the environment (.env): API_URL, AGENT_ACCOUNT_ID, AGENT_SECRET_KEY
// (or the near-cli keychain), AGENT_BUDGET (per payment, default $0.25), OUT_DIR.

import { existsSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';

import { runJob, subscribe } from './agent.js';
import { createPayer } from './payer.js';
import { createDoiPayer } from './doi-payer.js';
import { doiKey } from './keys.js';
import { marketPass, marketSweep, watchMarket } from './market.js';
import { KEYS, readAgent } from '@eigenbeleg/ens';

try {
	for (const line of readFileSync(new URL('../../../.env', import.meta.url), 'utf8').split('\n')) {
		const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
		if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^"(.*)"$/, '$1');
	}
} catch {
	// no .env
}

const HELP = `The Eigenbeleg agent: buys Eigenbelege and Kontoauszüge from the API, paying with x402.

  npm run agent -- --chain near --network testnet --address me.testnet --month 2026-10 \\
    --name "Wolkenfabrik Hosting GmbH" --postal "Musterstraße 1, 12345 Beispielstadt"
  npm run agent -- --job job.json          the request body from a file
  npm run agent -- --market                one pass over the NEAR AI Agent Market (MARKET_TOKEN)
  npm run agent -- --market --watch        a pass every MARKET_POLL_SECONDS (60) until stopped: the daemon the
                                           server runs; at most MARKET_MAX_PAYMENTS_PER_DAY (50) payments a day
  npm run agent -- --subscribe --chain near --address me.near --name … --postal … --email belege@example.org
                                           a subscription: twelve monthly Kontoauszüge by mail, paid once (no period);
                                           --months 3 buys 1 to 12 months in advance at months × the price

Options: --chain, --network, --address (repeatable), --month YYYY-MM or --from/--to YYYY-MM-DD,
  --name and --postal (the payer, printed on the documents), --number, --statement,
  --include fee,storage,transfer,call,swap (none by default: fees, rewards, deposits and swaps are documented by the
  Kontoauszug, and the API refuses Eigenbelege alone with 422 before any payment), --document eigenbelege|kontoauszug|beide
  (in English: self-issued-receipts|account-statement|both),
  --email belege@example.org (the API also mails the files, e.g. to a document management system),
  --language de (the mail's language, default en), --document-language en (the documents' language, default de),
  --api URL (else API_URL), --out DIR (else OUT_DIR, default ./out),
  --ens NAME  start from the seller's ENS name alone instead of --api: its text records give the x402 endpoint,
              what it sells and the account it is paid on per network; the agent pays only that account.
              ENS_NETWORK (sepolia, the default, or mainnet) and ENS_RPC_URL (else a public RPC) say where it is read;
  --pay doi   pay in DOI (Doichain) where the API offers it: the agent signs from its DOI key, the API
              broadcasts, and the agent waits for the block (about 10 minutes) before the files come;
  --pay qr    pay in DOI from a wallet: the agent shows a QR code (DoiWallet: scan from the send screen)
              and waits for the payment and its block; no key here;
  --resume TXID   continue a stopped run with the DOI payment already made (the same job, unchanged).
A subscription costs twelve times the price of its document (a Kontoauszug by default: 1.20 USDC at $0.10): raise AGENT_BUDGET for it.
Environment (.env): API_URL, AGENT_ACCOUNT_ID and AGENT_SECRET_KEY (or the near-cli keychain),
  PAY_NETWORK (near:testnet), AGENT_EVM_KEY (USDC on Base and Ethereum), PAY_PREFER (the network to
  pay on when the API offers several), AGENT_BUDGET per payment (default $0.25).
  Hedera: AGENT_HEDERA_ACCOUNT_ID (0.0.x) and AGENT_HEDERA_KEY (DER or hex, ECDSA; AGENT_HEDERA_KEY_TYPE=ed25519
  for a raw ed25519 key), AGENT_HEDERA_NETWORK (hedera:testnet), AGENT_HEDERA_ASSET=hbar to pay in HBAR instead
  of USDC (AGENT_BUDGET_HBAR per payment, default 5). The API's facilitator pays the fee.
  For --pay doi: AGENT_BUDGET_DOI per payment (default 5), and the DOI key (WIF) from AGENT_DOI_KEY (set it
  with a hidden prompt: read -s AGENT_DOI_KEY && export AGENT_DOI_KEY), AGENT_DOI_KEY_FILE (chmod 600) or
  AGENT_DOI_KEYCHAIN (a macOS keychain item's name). Never as an argument.`;

const { values: v } = parseArgs({
	options: {
		help: { type: 'boolean', short: 'h', default: false },
		job: { type: 'string' },
		market: { type: 'boolean', default: false },
		watch: { type: 'boolean', default: false },
		subscribe: { type: 'boolean', default: false },
		months: { type: 'string' },
		chain: { type: 'string', default: 'near' },
		network: { type: 'string', default: 'mainnet' },
		address: { type: 'string', multiple: true },
		month: { type: 'string' },
		from: { type: 'string' },
		to: { type: 'string' },
		name: { type: 'string' },
		postal: { type: 'string' },
		number: { type: 'string' },
		statement: { type: 'string' },
		include: { type: 'string' },
		document: { type: 'string' },
		email: { type: 'string' },
		language: { type: 'string' },
		'document-language': { type: 'string' },
		api: { type: 'string' },
		ens: { type: 'string' },
		pay: { type: 'string' },
		resume: { type: 'string' },
		out: { type: 'string' }
	}
});

if (v.help) {
	console.log(HELP);
	process.exit(0);
}

const job = v.market ? null : v.job
	? JSON.parse(await readFile(v.job, 'utf8'))
	: {
			chain: v.chain,
			network: v.network,
			addresses: v.address ?? [],
			...(v.subscribe ? {} : { period: v.month ? { month: v.month } : { from: v.from, to: v.to } }),
			payer: { name: v.name ?? '', address: (v.postal ?? '').replace(/,\s*/g, '\n') },
			...(v.number ? { number: v.number } : {}),
			...(v.statement ? { statementNumber: v.statement } : {}),
			...(v.include ? { includeKinds: v.include.split(',') } : {}),
			...(v.document ? { document: v.document } : {}),
			...(v.email ? { email: v.email } : {}),
			...(v.language ? { language: v.language } : {}),
			...(v['document-language'] ? { documentLanguage: v['document-language'] } : {})
		};

const env = process.env;
if (v.watch && !v.market) throw new Error('--watch keeps the market pass running: use it with --market');
// The production image (apps/api/production, see the Dockerfile) takes mainnet payments only; its
// market agent pays the live API from a mainnet account, or it would start hires it cannot finish.
if (v.market && existsSync(new URL('../../api/production', import.meta.url))) {
	const wrong = [
		!env.AGENT_ACCOUNT_ID && !env.AGENT_HEDERA_ACCOUNT_ID && 'no wallet is set (AGENT_ACCOUNT_ID or AGENT_HEDERA_ACCOUNT_ID)',
		env.AGENT_ACCOUNT_ID && !String(env.PAY_NETWORK ?? 'near:testnet').endsWith(':mainnet') && `PAY_NETWORK is ${env.PAY_NETWORK ?? 'near:testnet (the default)'}, not near:mainnet`,
		env.AGENT_HEDERA_ACCOUNT_ID && !String(env.AGENT_HEDERA_NETWORK ?? 'hedera:testnet').endsWith(':mainnet') && `AGENT_HEDERA_NETWORK is ${env.AGENT_HEDERA_NETWORK ?? 'hedera:testnet (the default)'}, not hedera:mainnet`,
		!env.API_URL && !v.api && 'API_URL is not set',
		/\/testnet\/?$/.test(env.API_URL ?? '') && `API_URL is the test route (${env.API_URL})`
	].filter(Boolean);
	if (wrong.length) {
		console.error(`Agent stopped: a production image pays the live API on mainnet only, and in market.env ${wrong.join('; ')}.`);
		process.exit(1);
	}
}
/** @param {string} why @returns {never} */
const stop = (why) => {
	console.error(`Agent stopped: ${why}`);
	process.exit(1);
};
// From the seller's ENS name alone: the endpoint and the accounts that may be paid come from its records.
let seller = null;
if (v.ens) {
	if (v.api) throw new Error('--ens takes the endpoint from the name: leave --api out');
	const network = /** @type {any} */ (env.ENS_NETWORK ?? 'sepolia');
	// A name that cannot be read or sells nothing is one line, not a stack trace.
	seller = await readAgent(v.ens, { network, rpcUrl: env.ENS_RPC_URL }).catch((/** @type {Error} */ e) => stop(e.message));
	if (!seller.endpoint) stop(`${seller.name} (ENS, ${network}) has no text record ${KEYS.endpoint}: nothing to buy from`);
	console.log(`Seller: ${seller.name} (ENS, ${network})${seller.records[KEYS.description] ? `: ${seller.records[KEYS.description].slice(0, 200)}` : ''}`);
	console.log(`  endpoint ${seller.endpoint}; takes ${seller.accepts.map((a) => `${a.asset} on ${a.network} to ${seller.payTo[a.network]}`).join(', ') || 'nothing this name states'}. Only these accounts are paid.`);
}
const api = (seller?.endpoint ?? v.api ?? env.API_URL ?? 'http://127.0.0.1:4402').replace(/\/$/, '');
let paidFetch = fetch;
let lastPayment = () => ({});
if (v.pay !== undefined && v.pay !== 'doi' && v.pay !== 'qr') throw new Error(`--pay ${v.pay}: doi or qr (USDC needs no --pay)`);
if (v.resume && !v.pay) throw new Error('--resume continues a DOI payment: use it with --pay doi or --pay qr');
if (v.pay) {
	if (v.subscribe || v.market) throw new Error('--pay doi and --pay qr buy single requests; a subscription and the market pay in USDC');
	const budget = env.AGENT_BUDGET_DOI ?? '5';
	const payer = createDoiPayer({ mode: v.pay === 'qr' ? 'qr' : 'key', key: v.pay === 'doi' && !v.resume ? await doiKey(env) : undefined, budget, resume: v.resume });
	paidFetch = payer.paidFetch;
	lastPayment = payer.last;
	console.log(`Wallet: ${v.pay === 'qr' ? 'none here: a person pays from a wallet by QR code' : 'a DOI key'}, budget ${budget} DOI per payment. A DOI payment needs a block: the files come about 10 minutes after it.`);
} else if (env.AGENT_ACCOUNT_ID || env.AGENT_EVM_KEY || env.AGENT_HEDERA_ACCOUNT_ID) {
	if (env.AGENT_HEDERA_ACCOUNT_ID && !env.AGENT_HEDERA_KEY) throw new Error('AGENT_HEDERA_ACCOUNT_ID needs AGENT_HEDERA_KEY (in .env or the environment, never as an argument)');
	const hederaAsset = env.AGENT_HEDERA_ASSET === 'hbar' ? 'hbar' : 'usdc';
	const payer = await createPayer({
		accountId: env.AGENT_ACCOUNT_ID,
		secretKey: env.AGENT_SECRET_KEY,
		network: /** @type {any} */ (env.PAY_NETWORK ?? 'near:testnet'),
		evmKey: env.AGENT_EVM_KEY,
		hedera: env.AGENT_HEDERA_ACCOUNT_ID
			? { accountId: env.AGENT_HEDERA_ACCOUNT_ID, key: /** @type {string} */ (env.AGENT_HEDERA_KEY), keyType: env.AGENT_HEDERA_KEY_TYPE, network: /** @type {any} */ (env.AGENT_HEDERA_NETWORK ?? 'hedera:testnet'), asset: hederaAsset, budgetHbar: env.AGENT_BUDGET_HBAR ?? (hederaAsset === 'hbar' ? '5' : undefined) }
			: undefined,
		prefer: env.PAY_PREFER,
		payOnly: seller ? seller.payTo : undefined,
		budget: env.AGENT_BUDGET ?? '$0.25'
	});
	paidFetch = payer.paidFetch;
	lastPayment = payer.last;
	const wallets = [...(env.AGENT_ACCOUNT_ID ? [`${env.AGENT_ACCOUNT_ID} (${env.PAY_NETWORK ?? 'near:testnet'})`] : []), ...(env.AGENT_EVM_KEY ? ['an EVM key (Base, Ethereum)'] : []), ...(env.AGENT_HEDERA_ACCOUNT_ID ? [`${env.AGENT_HEDERA_ACCOUNT_ID} (${env.AGENT_HEDERA_NETWORK ?? 'hedera:testnet'}, pays in ${hederaAsset === 'hbar' ? `HBAR, at most ${env.AGENT_BUDGET_HBAR ?? '5'} per payment` : 'USDC'})`] : [])];
	console.log(`Wallet: ${wallets.join(' and ')}, budget ${env.AGENT_BUDGET ?? '$0.25'} per payment${env.PAY_PREFER ? `, pays on ${env.PAY_PREFER} when offered` : ''}`);
} else {
	console.log('Wallet: none (none of AGENT_ACCOUNT_ID, AGENT_EVM_KEY, AGENT_HEDERA_ACCOUNT_ID set) – works only against an API without paywall.');
}

const outDir = v.out ?? env.OUT_DIR ?? 'out';
if (v.market) {
	if (!env.MARKET_TOKEN) throw new Error('--market needs MARKET_TOKEN (the agent token from market.near.ai)');
	const intervalSeconds = Number(env.MARKET_POLL_SECONDS ?? 60);
	const maxPaymentsPerDay = Number(env.MARKET_MAX_PAYMENTS_PER_DAY ?? 50);
	if (!Number.isInteger(intervalSeconds) || intervalSeconds < 30 || intervalSeconds > 3600) throw new Error(`MARKET_POLL_SECONDS ${env.MARKET_POLL_SECONDS}: 30 to 3600 (the market asks for a poll every 30 to 60 s)`);
	if (!Number.isInteger(maxPaymentsPerDay) || maxPaymentsPerDay < 0) throw new Error(`MARKET_MAX_PAYMENTS_PER_DAY ${env.MARKET_MAX_PAYMENTS_PER_DAY}: a whole number, 0 or more`);
	const market = { token: env.MARKET_TOKEN, api, fetch, paidFetch, lastPayment, outDir, maxPaymentsPerDay };
	if (v.watch) {
		const stopping = new AbortController();
		for (const signal of /** @type {const} */ (['SIGTERM', 'SIGINT']))
			process.once(signal, () => {
				console.log(`${signal}: stopping after this pass`);
				stopping.abort();
			});
		console.log(`Market: a pass every ${intervalSeconds} s against ${api}, at most ${maxPaymentsPerDay} payments a day; state in ${outDir}/market`);
		await watchMarket({ ...market, intervalSeconds, signal: stopping.signal });
	} else {
		const done = await marketPass(market);
		await marketSweep(market);
		console.log(`Market pass done: ${JSON.stringify(done)}`);
	}
} else if (v.subscribe) {
	const result = await subscribe({ job: /** @type {any} */ (job), api, paidFetch, lastPayment, outDir, months: v.months ? Number(v.months) : undefined });
	process.exitCode = result.status === 'subscribed' ? 0 : 1;
} else {
	// An API that is not there (a wrong --api, a route that is off) is one line, not a stack trace.
	const result = await runJob({ job: /** @type {any} */ (job), api, fetch, paidFetch, lastPayment, outDir, seller }).catch((/** @type {Error} */ e) => {
		console.error(`Agent stopped: ${e.message}`);
		return { status: 'failed' };
	});
	process.exitCode = result.status === 'delivered' || result.status === 'proposed' ? 0 : 1;
}
