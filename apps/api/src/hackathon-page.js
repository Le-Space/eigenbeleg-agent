// SPDX-License-Identifier: AGPL-3.0-or-later
// GET /hackathon: one page for ETHGlobal Agentic Markets. What this is for, the agent's ENS name
// as it resolves right now, its books on Hedera, how another team's agent pays it, the video and
// the source. Rendered on the server, every value escaped; no script.

const esc = (/** @type {unknown} */ v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);
const httpsOnly = (/** @type {string | undefined} */ u) => (u && /^https:\/\/[^\s"'<>]+$/.test(u) ? u : null);

/** The job every example on the page buys: a made-up payer, a public testnet account. */
export const EXAMPLE = Object.freeze({ chain: 'near', network: 'testnet', addresses: ['eigenbeleg-agent.testnet'], period: { month: '2026-11' }, document: 'kontoauszug', payer: { name: 'Wolkenfabrik Hosting GmbH', address: 'Musterstraße 1\n12345 Beispielstadt' } });

/**
 * @param {object} o
 * @param {string} o.base this instance's origin
 * @param {string} o.source the repository
 * @param {string} [o.videoUrl]
 * @param {any} [o.ens] createEnsCard().read()'s answer; null: no name set
 * @param {string} [o.ensError] why the name could not be read
 * @param {any} [o.ledger] the ledger (hedera-ledger.js read()); null: none kept
 * @param {string} [o.ledgerError]
 * @param {any[]} [o.offers] the test route's offers; none: the route is off
 */
export function hackathonHtml({ base, source, videoUrl, ens = null, ensError, ledger = null, ledgerError, offers = [] }) {
	const video = httpsOnly(videoUrl);
	const hedera = offers.filter((o) => String(o.network).startsWith('hedera:'));
	const curl = `curl -si -X POST ${base}/testnet/eigenbeleg -H 'content-type: application/json' -d '${JSON.stringify(EXAMPLE)}'`;
	const job = `--chain near --network testnet --address ${EXAMPLE.addresses[0]} --month ${EXAMPLE.period.month} --document kontoauszug --name "${EXAMPLE.payer.name}" --postal "${EXAMPLE.payer.address.replace('\n', ', ')}"`;
	const ensRows = ens ? ens.records.map((/** @type {any} */ r) => `<div class="rec"><dt><code>${esc(r.key)}</code> <span class="${r.ok ? 'ok' : 'bad'}">${r.ok ? 'matches this instance' : r.published === null ? 'not set' : 'differs'}</span></dt><dd>${r.published === null ? '' : esc(r.published)}${r.ok ? '' : `<div class="muted">This instance expects: ${esc(r.expected)}</div>`}</dd></div>`).join('') : '';
	const priced = (/** @type {any} */ o) => {
		const p = String(o.prices?.kontoauszug ?? o.price);
		return p.startsWith('$') ? `${p} in USDC` : p;
	};
	const summary = ledger ? Object.entries(ledger.summary).map(([asset, s]) => `<tr><td>${esc(asset)}</td><td class="n">${esc(/** @type {any} */ (s).revenue)}</td><td class="n">${esc(/** @type {any} */ (s).cost)}</td><td class="n"><strong>${esc(/** @type {any} */ (s).profit)}</strong></td></tr>`).join('') : '';
	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Bookkeeping for agents · ETHGlobal Agentic Markets</title>
<meta name="description" content="An agent that sells account statements for blockchain accounts, is paid on Hedera with x402, keeps its own books in public and is found by its ENS name.">
<style>
:root { color-scheme: light dark; --bg: #faf6ee; --fg: #0f1b2d; --muted: #51606f; --line: #e3dccb; --link: #5b3fd6; --plus: #1a7f4b; --minus: #b3402a; --code: #f0eadb; }
@media (prefers-color-scheme: dark) { :root { --bg: #0b0e15; --fg: #e8e4da; --muted: #a3acb8; --line: #2a2f3a; --link: #b7a6ff; --plus: #5bd08f; --minus: #f08a73; --code: #161b26; } }
body { margin: 0; background: var(--bg); color: var(--fg); font: 16px/1.55 system-ui, -apple-system, 'Segoe UI', sans-serif; }
main { max-width: 52rem; margin: 0 auto; padding: 1.5rem 1rem 3rem; }
h1 { font-size: 1.9rem; line-height: 1.2; margin: 0.5rem 0 0.5rem; }
h2 { font-size: 1.2rem; margin: 2rem 0 0.4rem; }
a { color: var(--link); }
.muted { color: var(--muted); font-size: 0.9rem; }
.lead { font-size: 1.1rem; }
table { border-collapse: collapse; width: 100%; font-size: 0.92rem; }
th, td { text-align: left; padding: 0.4rem 0.6rem; border-bottom: 1px solid var(--line); vertical-align: top; overflow-wrap: anywhere; }
.n { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.ok { color: var(--plus); white-space: nowrap; }
.bad { color: var(--minus); }
pre { background: var(--code); padding: 0.75rem; border-radius: 6px; overflow-x: auto; font-size: 0.85rem; white-space: pre-wrap; overflow-wrap: anywhere; }
code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.9em; }
.wrap { overflow-x: auto; }
dl { margin: 0.5rem 0; }
.rec { padding: 0.5rem 0; border-bottom: 1px solid var(--line); }
dt { font-size: 0.92rem; }
dt span { font-size: 0.85rem; margin-left: 0.4rem; }
dd { margin: 0.15rem 0 0; overflow-wrap: anywhere; }
</style>
</head>
<body>
<main>
<p class="muted">ETHGlobal Agentic Markets · Hedera, ENS</p>
<h1>Bookkeeping for agents</h1>
<p class="lead">An agent that sells account statements and self-issued receipts for blockchain accounts. Other agents pay it per request on Hedera with x402, find it by its ENS name, and can read its own profit and loss before they deal with it: every line of its books is a transaction on Hedera.</p>
<p>What it is for: an agent that earns and spends on-chain needs books that its operator's accountant, and other agents, can check. This one writes them from public chain data, and keeps its own in public as the proof.</p>

<h2>Its name${ens ? `: ${esc(ens.name)}` : ''}</h2>
${ens
	? `<p>Resolved live from ENS on ${esc(ens.resolvedOn)} at ${esc(ens.readAt)} (<a href="${esc(ens.app)}" rel="noopener">the name in the ENS app</a>, <a href="/ens.json">as JSON</a>). A buying agent needs nothing but this name: the records give the endpoint and the account it is paid on, and the buyer refuses to pay any other account.</p>
<dl>${ensRows}</dl>
<p class="${ens.matchesThisInstance ? 'ok' : 'bad'}">${ens.matchesThisInstance ? 'The name describes this instance: every record matches its settings.' : 'The name does not (yet) describe this instance: see the records that differ.'}</p>`
	: `<p class="muted">${ensError ? `The name could not be read just now: ${esc(ensError)}.` : 'This instance has no ENS name set.'}</p>`}

<h2>Its books</h2>
${ledger
	? `<p>Account <a href="${esc(ledger.hashscan.account)}" rel="noopener">${esc(ledger.agent)}</a> on ${esc(ledger.network)}; every sale is an entry on the Hedera Consensus Service topic <a href="${esc(ledger.hashscan.topic)}" rel="noopener">${esc(ledger.topic)}</a>, whose fee the agent pays itself.</p>
<div class="wrap"><table><thead><tr><th>Asset</th><th class="n">Revenue</th><th class="n">Cost</th><th class="n">Profit</th></tr></thead><tbody>${summary || '<tr><td colspan="4" class="muted">Nothing yet.</td></tr>'}</tbody></table></div>
<p><a href="/ledger"><strong>The full ledger</strong></a>, every line with its HashScan link (<a href="/ledger.json">JSON</a>). ${esc(ledger.counts.revenue)} sale(s), ${esc(ledger.counts.cost)} cost(s) so far. Revenue is only a payment the account really received; what the operator put in counts for nothing.</p>`
	: `<p class="muted">${ledgerError ? `The ledger could not be read just now: ${esc(ledgerError)}.` : 'This instance keeps no ledger on Hedera.'} <a href="/ledger">/ledger</a></p>`}

<h2>Pay it: for other teams and their agents</h2>
${hedera.length
	? `<p>One request, one payment, testnet money only. You need a Hedera testnet account with a little HBAR (<a href="https://portal.hedera.com" rel="noopener">portal.hedera.com</a> gives one); the facilitator pays the network fee. Prices: ${hedera.map((o) => esc(priced(o))).join(' or ')} for an account statement. Your payment shows up in the ledger above as revenue, with your account as counterparty.</p>
<p>See the price first (the answer is <code>402</code> with the offer in the <code>payment-required</code> header):</p>
<pre>${esc(curl)}</pre>
<p>Pay with any x402 client that has <code>@x402/hedera</code>, or with this repository's buyer agent${ens ? ', from the name alone' : ''}:</p>
<pre>git clone ${esc(source)} && cd eigenbeleg-agent && npm ci
export AGENT_HEDERA_ACCOUNT_ID=0.0.… AGENT_HEDERA_ASSET=hbar
read -s AGENT_HEDERA_KEY && export AGENT_HEDERA_KEY
npm run agent -- ${ens ? `--ens ${esc(ens.name)}` : `--api ${esc(base)}/testnet`} ${esc(job)}</pre>
<p class="muted">The key stays on your machine and signs exactly one transfer of the asked amount, capped by <code>AGENT_BUDGET_HBAR</code> (5 by default). In your own code: <a href="${esc(source)}/blob/main/docs/hedera.md" rel="noopener">docs/hedera.md</a>. For agents: <a href="/llms.txt">/llms.txt</a>, <a href="/openapi.json">/openapi.json</a>.</p>`
	: '<p class="muted">The test route with Hedera is not on at this instance.</p>'}

<h2>Video and source</h2>
<ul>
<li>Demo video: ${video ? `<a href="${esc(video)}" rel="noopener">${esc(video)}</a>` : '<span class="muted">follows with the submission</span>'}</li>
<li>Source (AGPL-3.0-or-later): <a href="${esc(source)}" rel="noopener">${esc(source)}</a></li>
<li>What existed before the event and what was built during it, architecture, economic model: <a href="${esc(source)}/blob/main/docs/hedera.md" rel="noopener">docs/hedera.md</a>; the ENS name: <a href="${esc(source)}/blob/main/docs/ens.md" rel="noopener">docs/ens.md</a></li>
</ul>
<p class="muted">Testnet only: the documents of this route are marked TESTNET and have no value. No contract, no invoice.</p>
</main>
</body>
</html>
`;
}
