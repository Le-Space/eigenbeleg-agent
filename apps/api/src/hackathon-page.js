// SPDX-License-Identifier: AGPL-3.0-or-later
// GET /hackathon: one page for ETHGlobal Agentic Markets. What this is for, the agent's ENS name
// as it resolves right now, its books on Hedera, how another team's agent pays it, the video and
// the source. Rendered on the server, every value escaped; no script.

const esc = (/** @type {unknown} */ v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);
const httpsOnly = (/** @type {string | undefined} */ u) => (u && /^https:\/\/[^\s"'<>]+$/.test(u) ? u : null);

/**
 * Where the page's "Why it matters" comes from, per country: guidance of the tax authority or a
 * page on the statute, linked as a source, never quoted as the law's wording. For Germany, Austria,
 * the UK and the US the source speaks of crypto assets or of self-issued records; for Switzerland,
 * France, Italy and Spain only of the general rule that an entry needs a supporting record.
 */
export const SOURCES = Object.freeze([
	['Germany', [['Federal Ministry of Finance, summary of the GoBD (no entry without a record)', 'https://www.ihk.de/blueprint/servlet/resource/blob/2691586/29810a65935d8f21610c2d228ebde3b9/bmf-kurzzusammenfassung-gobd-23-04-2015-data.pdf'], ['its letter of 6 March 2025 on crypto assets (record-keeping duties)', 'https://www.bundesfinanzministerium.de/Content/DE/Downloads/BMF_Schreiben/Steuerarten/Einkommensteuer/2025-03-06-einzelfragen-kryptowerte.html']]],
	['Austria', [['Unternehmensserviceportal, Belegnachweis (expenses proven by written records; the self-issued record)', 'https://www.usp.gv.at/themen/steuern-finanzen/steuerliche-gewinnermittlung/weitere-informationen-zur-steuerlichen-gewinnermittlung/betriebseinnahmen-und-ausgaben/belegnachweis.html'], ['§ 131 BAO', 'https://www.jusline.at/gesetz/bao/paragraf/131']]],
	['United Kingdom', [['HMRC Cryptoassets Manual, CRYPTO40100 (each transaction in sterling at its time)', 'https://www.gov.uk/hmrc-internal-manuals/cryptoassets-manual/crypto40100'], ['CRYPTO10400 (record keeping)', 'https://www.gov.uk/hmrc-internal-manuals/cryptoassets-manual/crypto10400']]],
	['United States', [['IRS, Digital assets (per transaction: type, date and time, units, fair market value in US dollars)', 'https://www.irs.gov/businesses/small-businesses-self-employed/digital-assets']]],
	['Switzerland', [['Art. 957a para. 3 OR (the booking record)', 'https://law.ch/lawinfo/start-up/gruendung/buchfuehrung/buchfuehrungsregeln/']]],
	['France', [['BOFiP, accounting obligations (every entry names its supporting document)', 'https://bofip.impots.gouv.fr/bofip/2899-PGP.html/identifiant=BOI-BIC-DECLA-30-10-20-40-20180720']]],
	['Italy', [['Art. 2220 Codice civile (records kept ten years)', 'https://brocardi.it/codice-civile/libro-quinto/titolo-ii/capo-iii/sezione-iii/art2220.html'], ['Art. 22 DPR 600/1973', 'https://brocardi.it/disposizioni-accertamento-imposte-redditi/titolo-ii/art22.html']]],
	['Spain', [['Agencia Tributaria, accounting and record obligations', 'https://sede.agenciatributaria.gob.es/Sede/ayuda/manuales-videos-folletos/manuales-practicos/folleto-actividades-economicas/4-impuesto-sobre-sociedades/4_10-obligaciones-contables-registrales.html']]]
]);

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
<p><strong>Why it matters.</strong> A business that lets agents pay and earn still has to keep a record of every payment: date, amount, counterparty, and its value in the books' currency on that day. Tax authorities in Germany, Austria, the UK and the US say so explicitly, and the bookkeeping laws of Switzerland, France, Italy and Spain require a supporting record for every entry. Agents produce transactions, not records. This one produces the records.</p>
<p class="muted">Sources: ${SOURCES.map(([country, links]) => `${esc(country)}: ${/** @type {string[][]} */ (links).map(([label, href]) => `<a href="${esc(href)}" rel="noopener">${esc(label)}</a>`).join(', ')}`).join('. ')}. For Switzerland, France, Italy and Spain the source is the general rule that an entry needs a supporting record; a self-issued receipt as a recognised form is sourced for Germany and Austria only. No tax advice.</p>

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
${Object.keys(ledger.inputsSummary ?? {}).length ? `<p><strong>It pays for an input, too.</strong> For each sale the agent buys the ECB's euro reference rate from a rate service it does not run, over x402, from a wallet of its own (test USDC on Base Sepolia), and values the sale in euros with it: ${Object.entries(ledger.inputsSummary).map(([asset, s]) => `${esc(/** @type {any} */ (s).cost)} ${esc(asset)} for ${esc(/** @type {any} */ (s).purchases)} rate(s)`).join('; ')}${ledger.revenueEur ? `; revenue so far ${esc(ledger.revenueEur)} EUR` : ''}. These costs are on Base Sepolia, not on the Hedera account; <a href="/ledger">the ledger</a> lists each with its BaseScan link and checks it there.</p>
<p class="muted">Said plainly: the ECB rate is free at its source; buying it here shows an agent paying another agent for an input. What this agent would really buy is crypto prices with their whole history (any coin, more than 365 days back, no rate limits, like CoinGecko's or CoinPaprika's) over x402. If you sell that, on a testnet too, we would like to hear from you.</p>` : ''}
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
