#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later
// Eigenbelege and Kontoauszüge on your own machine, from the command line.
//
//   npm run local -- --chain near --network mainnet --address own-account.near --month 2026-10 \
//     --name "Wolkenfabrik Hosting GmbH" --postal "Musterstraße 1, 12345 Beispielstadt"
//
// Nothing is paid and nothing goes to a server of ours: the chain is read
// from the public data sources (they see your IP address and the blockchain
// addresses), the EUR rates come from CoinGecko, Kraken and the ECB (for RUB
// documents the Bank of Russia too), and the
// PDFs are drawn here. Name and postal address never leave this machine.

import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';

import { runLocal } from './local.js';
import { parseReference } from './reference.js';

const HELP = `Eigenbelege and Kontoauszüge on your own machine: no payment, nothing sent to us.

  npm run local -- --chain near --network mainnet --address own-account.near --month 2026-10 \\
    --name "Wolkenfabrik Hosting GmbH" --postal "Musterstraße 1, 12345 Beispielstadt"
  npm run local -- --job job.json          the request body from a file (as the API takes it)
  npm run local -- … --preview             counts and totals only, no files

Options: --chain near|akash|nyx|filecoin|doichain|bitcoin|hedera|solana|filecoin-pay|aleph|monero (ethereum, base with --alchemy-key), --network mainnet|testnet,
  --address (repeatable, up to ten; Bitcoin: also a wallet's zpub, ypub or xpub, read here, one Kontoauszug for the wallet;
  an xpub with --address-type p2wpkh|p2pkh), --history FILE (Monero: the wallet's own export, the GUI's history CSV or the
  CLI's export_transfers, one per --address in their order; read here, nothing is asked by the address), --month YYYY-MM or --from/--to YYYY-MM-DD (finished days, at most 92),
  --name and --postal (the issuer, printed on the documents; they stay on this machine),
  --document eigenbelege|kontoauszug|beide, --include fee,storage,transfer,call,swap (none by default: fees, rewards,
  deposits and swaps are documented by the Kontoauszug; name kinds to put them on an Eigenbeleg all the same), --number EB-2026-001,
  --statement KA-2026-10, --logo (the chain's mark), --issuer-logo FILE (your own logo, a PNG or JPEG file, top right on
  every Eigenbeleg, not on a statement; it stays on this machine), --no-chart (a statement without its diagram),
  --token 0x… (Ethereum and Base: a token contract; Solana: a mint; repeatable, up to 50): a token the address only
  received, put on the Kontoauszug all the same in a section of its own (one it sent on is on it anyway),
  --reference DOI=0.05@2026-01-01 (Doichain: your own euro value per DOI and the day it holds from, repeatable;
  DOI has no published rate; without it 0.04 EUR per DOI, printed as the default), --currency EUR|USD|CHF|GBP|SEK|NOK|DKK|PLN|CZK|HUF|RON|ISK|TRY|RUB (the documents' currency, default EUR),
  --document-language de|en (the documents' language: German, the default, for German bookkeeping, or English), --out DIR (default ./out), --preview.
Keys, all optional and yours: --alchemy-key or ALCHEMY_KEY (Ethereum and Base; goes to Alchemy only),
  --nearblocks-key or NEARBLOCKS_API_KEY (a month with many NEAR transactions), --fastnear-key or FASTNEAR_API_KEY
  (NEAR's archival RPC; goes to FastNEAR only), --akash-indexer URL,
  --esplora URL (Bitcoin from your own Esplora instead of mempool.space, e.g. http://127.0.0.1:3002; named on the documents).
The data sources your machine asks: see the web UI's privacy note (eigenbeleg.le-space.de/#datenschutz).`;

const { values: v } = parseArgs({
	options: {
		help: { type: 'boolean', short: 'h', default: false },
		job: { type: 'string' },
		preview: { type: 'boolean', default: false },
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
		logo: { type: 'boolean', default: false },
		'issuer-logo': { type: 'string' },
		'no-chart': { type: 'boolean', default: false },
		currency: { type: 'string' },
		'document-language': { type: 'string' },
		reference: { type: 'string', multiple: true },
		token: { type: 'string', multiple: true },
		out: { type: 'string' },
		'alchemy-key': { type: 'string' },
		'nearblocks-key': { type: 'string' },
		'akash-indexer': { type: 'string' },
		'fastnear-key': { type: 'string' },
		esplora: { type: 'string' },
		'address-type': { type: 'string' },
		history: { type: 'string', multiple: true }
	}
});

if (v.help) {
	console.log(HELP);
	process.exit(0);
}

/** @type {ReturnType<typeof parseReference>} */
let reference;
try {
	reference = parseReference(v.reference);
} catch (e) {
	console.error(`Error: ${String(/** @type {Error} */ (e)?.message ?? e)}`);
	process.exit(1);
}

const body = v.job
	? JSON.parse(await readFile(v.job, 'utf8'))
	: {
			chain: v.chain,
			network: v.network,
			addresses: v.address ?? [],
			period: v.month ? { month: v.month } : { from: v.from, to: v.to },
			...(v.preview ? {} : { payer: { name: v.name ?? '', address: (v.postal ?? '').replace(/,\s*/g, '\n') } }),
			...(v.number ? { number: v.number } : {}),
			...(v.statement ? { statementNumber: v.statement } : {}),
			...(v.include ? { includeKinds: v.include.split(',') } : {}),
			...(v.document ? { document: v.document } : {}),
			...(v.logo ? { logo: true } : {}),
			...(v['issuer-logo'] && !v.preview ? { issuerLogo: new Uint8Array(await readFile(v['issuer-logo'])) } : {}),
			...(v['no-chart'] ? { chart: false } : {}),
			...(v.currency ? { currency: v.currency.toUpperCase() } : {}),
			...(v['document-language'] ? { documentLanguage: v['document-language'].toLowerCase() } : {}),
			...(v['address-type'] ? { addressType: v['address-type'] } : {})
		};
// --reference with --job too: the option's values replace the job's own.
if (reference) body.reference = reference;
// --token (Ethereum, Base, Solana; #93) with --job too: the option's contracts replace the job's own; the pipeline checks them.
if (v.token?.length) body.tokens = v.token;
// --history (Monero): each wallet's export, read from this machine, for the address in the same place; with --job too.
if (v.history?.length) {
	const addresses = Array.isArray(body.addresses) ? body.addresses : [];
	if (v.history.length !== addresses.length) {
		console.error(`Error: --history: one export per --address (${addresses.length} address(es), ${v.history.length} file(s))`);
		process.exit(1);
	}
	body.histories = Object.fromEntries(await Promise.all(addresses.map(async (/** @type {string} */ a, /** @type {number} */ i) => [String(a).trim(), await readFile(/** @type {string[]} */ (v.history)[i], 'utf8')])));
}

try {
	const { summary, files } = await runLocal({
		body,
		outDir: v.out ?? process.env.OUT_DIR ?? 'out',
		preview: v.preview,
		alchemyKey: v['alchemy-key'] ?? process.env.ALCHEMY_KEY,
		nearblocksKey: v['nearblocks-key'] ?? process.env.NEARBLOCKS_API_KEY,
		akashIndexer: v['akash-indexer'],
		fastnearKey: v['fastnear-key'] ?? process.env.FASTNEAR_API_KEY,
		esplora: v.esplora
	});
	const s = summary;
	console.log(`${s.chain} ${s.network}, ${s.period.from} to ${s.period.to}: ${s.transactions} transaction(s), ${s.positions} position(s), ${s.totalEur} ${s.currency ?? 'EUR'}${s.eigenbelege.length ? `, Eigenbelege ${s.eigenbelege[0]}…${s.eigenbelege.at(-1)}` : ''}`);
	for (const k of s.kontoauszuege) for (const a of k.assets) console.log(`${k.number} ${k.account} ${a.asset}: ${a.opening} → ${a.closing}${a.reconciled === true ? ' ✓' : a.reconciled === false ? ' (difference)' : ''}`);
	if (files.length) console.log(`Files: ${files.join(', ')}`);
	else if (!v.preview) console.log('No files: nothing in this period.');
} catch (e) {
	console.error(`Error: ${String(/** @type {Error} */ (e)?.message ?? e)}`);
	process.exitCode = 1;
}
