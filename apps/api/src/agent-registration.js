// SPDX-License-Identifier: AGPL-3.0-or-later
// The agent's registration file for ERC-8004 ("Trustless Agents", a draft ERC): what an agent registry's
// entry points to (its agentURI), served by this instance at GET /.well-known/agent-registration.json.
// The same address is the file's agentURI and the ERC's optional domain check, so one file does both.
//
// Made from this instance's own settings, like the ENS records (ens-card.js): the networks it names are
// the ones its paywall takes, the ENS name the one it reads. Nothing here writes to a chain: the agent is
// registered by the owner, from a wallet, with register(agentURI) on the Identity Registry; the agentId
// that call gives goes into ERC8004_REGISTRATIONS, and from then on into `registrations` here.
//
// `supportedTrust` is `reputation`: a customer may rate a request in the ERC's Reputation Registry, and this
// agent stands by that record. No validator checks its work, so no other trust model is named.
//
// The description is what a directory shows: what is sold, to whom, how it is paid, what is kept. The notes an
// agent has to pass on to the person (the test phase among them) are in /llms.txt, which the description sends
// every reader to, and in every answer of the API; a directory's card is not where a buyer agrees to anything.

/** The file's type, as the ERC names it. */
export const REGISTRATION_TYPE = 'https://eips.ethereum.org/EIPS/eip-8004#registration-v1';

/** The ERC-8004 Identity Registry: the same address on Ethereum mainnet, Base and the other mainnets. */
export const IDENTITY_REGISTRY = '0x8004A169FB4a3325136EB29fA0ceB6D2e539a432';

/** Where this instance serves the file. */
export const REGISTRATION_PATH = '/.well-known/agent-registration.json';

/** What directories file the agent under (8004scan reads `tags` and `categories`; the ERC names neither). */
export const TAGS = ['bookkeeping', 'accounting', 'account-statement', 'receipts', 'pdf-a', 'blockchain', 'x402'];
export const CATEGORIES = ['Finance'];

const ENTRY = /^(eip155:[1-9]\d{0,9}:0x[0-9a-fA-F]{40}):(0|[1-9]\d{0,30})$/;

/**
 * ERC8004_REGISTRATIONS: the agent's entries, separated by commas, each `<agentRegistry>:<agentId>`, the
 * registry as CAIP-10 (`eip155:<chain id>:<address>`), e.g. `eip155:1:0x8004…a432:42`.
 * @param {string | undefined} text
 * @returns {{ agentId: number, agentRegistry: string }[]}
 */
export function parseRegistrations(text) {
	return String(text ?? '')
		.split(',')
		.map((s) => s.trim())
		.filter(Boolean)
		.map((s) => {
			const m = ENTRY.exec(s);
			if (!m) throw new Error(`ERC8004_REGISTRATIONS: "${s}" is not eip155:<chain id>:<registry address>:<agentId>`);
			const id = Number(m[2]);
			if (!Number.isSafeInteger(id)) throw new Error(`ERC8004_REGISTRATIONS: agentId ${m[2]} is too large`);
			return { agentId: id, agentRegistry: m[1] };
		});
}

/**
 * A registry's address as ERC-7930 interoperable address (EVM, a 20-byte address), lower case, as ENSIP-25
 * puts it into the key of its text record: version 1, chain type eip155, the chain id in as few bytes as it
 * takes, then the address.
 * @param {string} agentRegistry `eip155:<chain id>:<address>`
 */
export function interopAddress(agentRegistry) {
	const m = /^eip155:([1-9]\d*):0x([0-9a-fA-F]{40})$/.exec(agentRegistry);
	if (!m) throw new Error(`not an EVM registry: ${agentRegistry}`);
	let ref = BigInt(m[1]).toString(16);
	if (ref.length % 2) ref = `0${ref}`;
	const len = (ref.length / 2).toString(16).padStart(2, '0');
	return `0x0001` + `0000` + len + ref + '14' + m[2].toLowerCase();
}

/**
 * The ENSIP-25 text record that says, from the ENS name's side, that the name belongs to this registry entry.
 * @param {{ agentId: number, agentRegistry: string }} r
 */
export const ensip25Key = (r) => `agent-registration[${interopAddress(r.agentRegistry)}][${r.agentId}]`;

/**
 * @param {object} o
 * @param {string} o.base this instance's public origin
 * @param {Record<string, any>} o.payment the main paywall's info (paywall.js)
 * @param {{ name: string, resolvedOn: string } | null} [o.ens] the agent's ENS name (ens-card.js), named only when on mainnet
 * @param {{ agentId: number, agentRegistry: string }[]} [o.registrations]
 * @param {string} [o.market] the agent's page on the NEAR AI Agent Market
 * @param {string} [o.x402scan] the agent's resource page on x402scan
 * @param {string} [o.email] where people write
 * @param {string} [o.source] the source code
 * @param {boolean} [o.subscriptions] whether this instance sells subscriptions (they keep data until their last statement)
 * @param {boolean} [o.logos] whether a preview's logo is kept for 24 hours
 * @param {boolean} [o.mcp] whether this instance serves its MCP endpoint (mcp.js)
 * @param {boolean} [o.invoices] whether an invoice is issued for every request paid with x402, and kept (#124)
 */
export function agentRegistration({ base, payment, ens = null, registrations = [], market, x402scan, email, source, subscriptions = false, logos = false, invoices = false, mcp = false }) {
	const x402 = payment.mode === 'x402';
	const accepts = /** @type {{ name: string, network: string, asset?: string }[]} */ (x402 ? (payment.accepts ?? []) : []);
	const coins = /** @type {{ asset: string }[]} */ (payment.coins ?? []);
	// The networks named are the ones this instance takes right now: one name per network, in its order.
	const networks = [...new Set(accepts.filter((a) => !/^USDFC\b/.test(a.asset ?? '')).map((a) => a.name))];
	// Filecoin's dollar is USDFC (paywall.js), named apart.
	const usdfc = [...new Set(accepts.filter((a) => /^USDFC\b/.test(a.asset ?? '')).map((a) => a.name))];
	const pay = x402 && (networks.length || usdfc.length) ? `Paid per request with x402: ${[networks.length ? `USDC on ${networks.join(', ')}` : '', usdfc.length ? `USDFC on ${usdfc.join(', ')}` : ''].filter(Boolean).join(', and ')}.` : 'Paid per request with x402 where the instance offers it.';
	const kept = [
		invoices ? 'A request\'s body is used for its answer only and never logged; stored is only the invoice of a paid request, encrypted, with the payer\'s name and postal address, for as long as an issuer has to keep invoices' : 'A request\'s body is used for its answer only, never stored or logged',
		logos ? 'a logo sent with the free preview is kept encrypted for 24 hours' : '',
		subscriptions ? 'a subscription keeps its details encrypted until its last statement or its cancellation' : '',
		coins.length ? `of a payment in ${coins.map((c) => c.asset).join(', ')} the transaction id, amount, time and a hash of the request are kept, so that it is redeemed once` : ''
	].filter(Boolean);
	const description = [
		'Account statements and self-issued receipts (Kontoauszug, Eigenbeleg) for your own blockchain addresses, as PDF/A-2b and CSV for bookkeeping, with each day\'s EUR rate.',
		`An API for agents acting for a business (§ 14 BGB). ${pay}${invoices ? ' An e-invoice (ZUGFeRD / Factur-X, EN 16931) comes with every paid request and can be fetched again, free.' : ''} The preview is free; read ${base}/llms.txt first: it has the terms and the notes to pass on to the person.`,
		`${kept.join('; ')}.`,
		`People use the free web app at ${base}/ui/, which computes in their browser.`
	].join(' ');
	/** @type {{ name: string, endpoint: string, version?: string }[]} */
	const services = [
		{ name: 'web', endpoint: `${base}/ui/` },
		{ name: 'llms.txt', endpoint: `${base}/llms.txt` },
		{ name: 'OpenAPI', endpoint: `${base}/openapi.json`, version: '3.1.0' },
		...(mcp ? [{ name: 'MCP', endpoint: `${base}/mcp`, version: '2025-06-18' }] : []),
		...(x402 ? [{ name: 'x402', endpoint: `${base}/eigenbeleg`, version: '2' }] : []),
		...(ens && ens.resolvedOn === 'Ethereum mainnet' ? [{ name: 'ENS', endpoint: ens.name, version: 'v1' }] : []),
		...(market ? [{ name: 'NEAR AI Agent Market', endpoint: market }] : []),
		...(x402scan ? [{ name: 'x402scan', endpoint: x402scan }] : []),
		...(email ? [{ name: 'email', endpoint: email }] : []),
		...(source ? [{ name: 'source', endpoint: source }] : [])
	];
	return {
		type: REGISTRATION_TYPE,
		name: 'Eigenbeleg',
		description,
		image: `${base}/ui/icons/icon-512.png`,
		services,
		x402Support: x402,
		active: true,
		registrations,
		supportedTrust: ['reputation'],
		tags: TAGS,
		categories: CATEGORIES
	};
}
