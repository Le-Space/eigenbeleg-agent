// SPDX-License-Identifier: AGPL-3.0-or-later
// Sets up the agent's Hedera account for the test route and its ledger. Run by a person, once:
//
//   node scripts/hedera-setup.js                    what the account has, and what is missing (reads only)
//   node scripts/hedera-setup.js --create-topic     creates the ledger's topic; prints HEDERA_LEDGER_TOPIC_ID
//   node scripts/hedera-setup.js --associate-usdc   associates the account with USDC, so it can be paid in it
//
// Reads HEDERA_AGENT_ACCOUNT_ID and HEDERA_AGENT_KEY from the environment or .env; the network is
// Hedera testnet unless HEDERA_NETWORK=hedera:mainnet. The two actions are transactions the account
// signs and pays the fee of (a few cents' worth of HBAR). The key is never printed.
//
// The topic gets the account's key as its submit key, so only the agent can write entries, and no
// admin key, so nobody (the agent included) can change or delete it afterwards.

import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';

try {
	for (const line of readFileSync(new URL('../.env', import.meta.url), 'utf8').split('\n')) {
		const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
		if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^"(.*)"$/, '$1');
	}
} catch {
	// no .env
}

const { values: v } = parseArgs({ options: { 'create-topic': { type: 'boolean', default: false }, 'associate-usdc': { type: 'boolean', default: false }, help: { type: 'boolean', short: 'h', default: false } } });
const env = process.env;
const network = env.HEDERA_NETWORK ?? 'hedera:testnet';
const fail = (/** @type {string} */ m) => {
	console.error(m);
	process.exit(1);
};
if (v.help) {
	console.log('node scripts/hedera-setup.js [--create-topic] [--associate-usdc]   (HEDERA_AGENT_ACCOUNT_ID, HEDERA_AGENT_KEY in .env)');
	process.exit(0);
}
if (network !== 'hedera:testnet' && network !== 'hedera:mainnet') fail(`HEDERA_NETWORK ${network}: hedera:testnet or hedera:mainnet`);
const accountId = env.HEDERA_AGENT_ACCOUNT_ID ?? '';
if (!/^0\.0\.[1-9]\d*$/.test(accountId)) fail('HEDERA_AGENT_ACCOUNT_ID: the agent\'s Hedera account id (0.0.x), in .env or the environment');

const { HEDERA_MAINNET_USDC, HEDERA_TESTNET_USDC, mirrorNodeUrlForNetwork } = await import('@x402/hedera');
const usdc = network === 'hedera:mainnet' ? HEDERA_MAINNET_USDC : HEDERA_TESTNET_USDC;
const mirror = mirrorNodeUrlForNetwork(/** @type {any} */ (network)).replace(/\/$/, '');
const net = network.split(':')[1];

/** What the account has, from the public Mirror Node. */
async function status() {
	const res = await fetch(`${mirror}/api/v1/accounts/${accountId}?transactions=false`);
	if (!res.ok) fail(`the Mirror Node does not know ${accountId} on ${network} (${res.status})`);
	const account = await res.json();
	const tokens = await (await fetch(`${mirror}/api/v1/accounts/${accountId}/tokens?token.id=${usdc}`)).json();
	const associated = (tokens.tokens ?? []).some((/** @type {any} */ t) => t.token_id === usdc);
	console.log(`Account ${accountId} on ${network}: ${Number(account.balance?.balance ?? 0) / 1e8} HBAR, key type ${account.key?._type ?? 'unknown'}`);
	console.log(`USDC (${usdc}): ${associated ? 'associated; the account can be paid in USDC' : 'not associated; run with --associate-usdc to be paid in USDC (HBAR needs none)'}`);
	console.log(`Ledger topic: ${env.HEDERA_LEDGER_TOPIC_ID ? `${env.HEDERA_LEDGER_TOPIC_ID} (https://hashscan.io/${net}/topic/${env.HEDERA_LEDGER_TOPIC_ID})` : 'none yet; run with --create-topic'}`);
	console.log(`https://hashscan.io/${net}/account/${accountId}`);
	return { associated };
}

const { associated } = await status();
if (!v['create-topic'] && !v['associate-usdc']) process.exit(0);

if (!env.HEDERA_AGENT_KEY) fail('HEDERA_AGENT_KEY: the account\'s private key, in .env or the environment (never as an argument)');
const { AccountId, Client, PrivateKey, TokenAssociateTransaction, TokenId } = await import('@x402/hedera');
const text = /** @type {string} */ (env.HEDERA_AGENT_KEY).trim();
let key;
try {
	key = /^(0x)?[0-9a-fA-F]{64}$/.test(text) ? (env.HEDERA_AGENT_KEY_TYPE === 'ed25519' ? PrivateKey.fromStringED25519(text.replace(/^0x/, '')) : PrivateKey.fromStringECDSA(text)) : PrivateKey.fromStringDer(text.replace(/^0x/, ''));
} catch {
	fail('HEDERA_AGENT_KEY: not a Hedera private key (DER, or 64 hex digits)');
}
const client = (network === 'hedera:mainnet' ? Client.forMainnet() : Client.forTestnet()).setOperator(AccountId.fromString(accountId), key);
try {
	if (v['associate-usdc']) {
		if (associated) console.log('Already associated with USDC; nothing done.');
		else {
			const response = await new TokenAssociateTransaction().setAccountId(AccountId.fromString(accountId)).setTokenIds([TokenId.fromString(usdc)]).execute(client);
			await response.getReceipt(client);
			console.log(`Associated with USDC: https://hashscan.io/${net}/transaction/${response.transactionId.toString()}`);
		}
	}
	if (v['create-topic']) {
		if (env.HEDERA_LEDGER_TOPIC_ID) fail(`HEDERA_LEDGER_TOPIC_ID is already set (${env.HEDERA_LEDGER_TOPIC_ID}); unset it to create another topic`);
		const { TopicCreateTransaction } = await import('@hiero-ledger/sdk');
		const response = await new TopicCreateTransaction().setTopicMemo('eigenbeleg-agent: revenue and cost ledger').setSubmitKey(key.publicKey).execute(client);
		const receipt = await response.getReceipt(client);
		console.log(`Topic created: https://hashscan.io/${net}/topic/${receipt.topicId}`);
		console.log(`Put this in .env:\nHEDERA_LEDGER_TOPIC_ID=${receipt.topicId}`);
	}
} catch (e) {
	fail(`Hedera refused: ${/** @type {Error} */ (e).message}`);
} finally {
	client.close();
}
