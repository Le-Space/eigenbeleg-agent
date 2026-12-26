// Where people and agents find this agent: one entry per directory the registration file names
// (agent-registration.js), so the page's list and the file cannot drift apart.
//
//   ERC-8004 entries (registrations)  -> the entry on 8004scan, per chain
//   service "ENS"                     -> the name in the ENS app
//   service "NEAR AI Agent Market"    -> the listing
//   service "x402scan"                -> the resource page on x402scan
//
// A chain 8004scan does not show, or a service without an https endpoint, gives no entry.

/** The chains whose ERC-8004 entries 8004scan shows: CAIP-2 id -> its name there and in the page. */
export const SCAN_CHAINS = /** @type {Record<string, { slug: string, name: string }>} */ ({
	'eip155:1': { slug: 'ethereum', name: 'Ethereum' },
	'eip155:8453': { slug: 'base', name: 'Base' }
});

/**
 * @typedef {{ key: string, name: string, detail: string, url: string }} Listing
 */

/**
 * The directories a registration file names, in a fixed order: ERC-8004 entries, ENS, market, x402scan.
 * @param {{ registrations?: { agentId: number, agentRegistry: string }[], services?: { name: string, endpoint: string }[] }} file
 * @returns {Listing[]}
 */
export function listingsFrom(file) {
	/** @type {Listing[]} */
	const out = [];
	for (const r of file.registrations ?? []) {
		const chain = SCAN_CHAINS[String(r.agentRegistry).split(':').slice(0, 2).join(':')];
		if (!chain || !Number.isSafeInteger(r.agentId) || r.agentId < 0) continue;
		out.push({ key: `erc8004:${chain.slug}`, name: '8004scan', detail: `ERC-8004 · ${chain.name} · Agent ${r.agentId}`, url: `https://8004scan.io/agents/${chain.slug}/${r.agentId}` });
	}
	const service = (/** @type {string} */ name) => (file.services ?? []).find((s) => s.name === name)?.endpoint;
	const ens = service('ENS');
	if (ens && /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(ens)) out.push({ key: 'ens', name: 'ENS', detail: ens, url: `https://app.ens.domains/${ens}` });
	const market = service('NEAR AI Agent Market');
	if (market && isHttps(market)) out.push({ key: 'market', name: 'NEAR AI Agent Market', detail: 'NEAR', url: market });
	const scan = service('x402scan');
	if (scan && isHttps(scan)) out.push({ key: 'x402scan', name: 'x402scan', detail: 'x402', url: scan });
	return out;
}

/** @param {string} u */
const isHttps = (u) => /^https:\/\/[^\s"'<>]+$/.test(u);

/** @param {string} s */
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/**
 * The list items for the page's block (#directories in apps/web/index.html), text only, escaped.
 * @param {Listing[]} list
 */
export function listingsHtml(list) {
	return list.map((l) => `<li data-listing="${esc(l.key)}"><a href="${esc(l.url)}" rel="noopener noreferrer"><strong>${esc(l.name)}</strong><span>${esc(l.detail)}</span></a></li>`).join('');
}
