// SPDX-License-Identifier: AGPL-3.0-or-later
// The page's texts in German and English. German is the default; a browser
// set to another language gets English; the choice is kept per browser.
// Texts are only ever set with textContent (and placeholders as attributes).
// The prices come from the API's own list (@eigenbeleg/pipeline/prices), so the page
// shows what the 402 asks; web.test.js holds index.html's German fallback to it.

import { USD_PER_EUR, VAT, coinPriceFor, eurGuide, priceFor, timesMonths, usdc } from '@eigenbeleg/pipeline/prices';

/** "0,005 USDC (rund 0,005 €)": the price and its euro guide. */
const priced = (/** @type {string} */ p, /** @type {'de' | 'en'} */ l) => `${usdc(p, l)} (${eurGuide(p, l)})`;
const [y, m, d] = USD_PER_EUR.date.split('-');

// The price follows the document: the Eigenbelege, the Kontoauszug, or both (the sum).
const NEAR = priceFor('near:mainnet');
const BASE = priceFor('eip155:8453');
const ETH = priceFor('eip155:1');
const NEAR_KA = priceFor('near:mainnet', 'kontoauszug');
const BASE_KA = priceFor('eip155:8453', 'kontoauszug');
const ETH_KA = priceFor('eip155:1', 'kontoauszug');
const FIL = priceFor('eip155:314');
const FIL_KA = priceFor('eip155:314', 'kontoauszug');
/** "0,005 USDFC (rund 0,005 €)": USDFC is a dollar too, so the same price and guide. */
const usdfc = (/** @type {string} */ p, /** @type {'de' | 'en'} */ l) => priced(p, l).replace('USDC', 'USDFC');
const HEDERA = priceFor('hedera:mainnet');
const HEDERA_KA = priceFor('hedera:mainnet', 'kontoauszug');
/** The subscription's year (a Kontoauszug by default): on NEAR and Base, and on Ethereum. */
const YEAR = { kontoauszug: timesMonths(NEAR_KA), eigenbelege: timesMonths(NEAR), beide: timesMonths(priceFor('near:mainnet', 'beide')) };
const YEAR_ETH = { kontoauszug: timesMonths(ETH_KA), eigenbelege: timesMonths(ETH), beide: timesMonths(priceFor('eip155:1', 'beide')) };
/**
 * "0,25 DOI" in German, "0.25 DOI" in English.
 * @param {'de' | 'en'} l
 * @param {import('@eigenbeleg/pipeline/prices').Document} [document]
 */
const doi = (l, document = 'eigenbelege') => {
	const p = String(coinPriceFor('doichain', document));
	return `${l === 'de' ? p.replace('.', ',') : p} DOI`;
};

/** @typedef {'de' | 'en'} Lang */

const de = {
	// What search engines and share cards read (apps/web/seo.js); the tab's title too.
	metaTitle: 'Eigenbeleg für Blockchain-Zahlungen – kostenlos erstellen',
	metaDescription: 'Kontoauszüge und Eigenbelege für Blockchain-Adressen: als PDF/A und CSV, mit Euro-Kurs des Tages. Alles im Browser, kostenlos: Name, Anschrift und Adressen gehen an keinen Server von uns.',
	cardDescription: 'Kontoauszüge und Eigenbelege für Blockchain-Adressen als PDF/A und CSV, mit Euro-Kurs des Tages. Alles im Browser, kostenlos: Name, Anschrift und Adressen gehen an keinen Server von uns.',
	cardAlt: 'Le Space eigenbeleg: Eigenbelege für Blockchain-Zahlungen, als PDF/A und CSV.',
	title: 'Eigenbeleg für Blockchain-Zahlungen',
	startApp: 'App starten',
	navStart: 'Zur Startseite',
	heroText: 'Aus Ihrer Wallet-Adresse werden Eigenbelege und ein Kontoauszug für die Buchhaltung. Kostenlos, quelloffen, alles in Ihrem Browser.',
	heroAgents: 'Für Agenten: per API',
	factFree: 'Kostenlos, ohne Konto',
	factLocal: 'Rechnet im Browser, ohne Server-Backend',
	factFiles: 'PDF/A und CSV, jede Buchung prüfbar',
	heroImageAlt: 'Beispiel: ein Verbrauchsauszug mit Übersicht, Diagramm und Buchungen',
	heroImageNote: 'Beispiel mit erfundenen Daten',
	filmOpen: 'Film: {chain} in 90 Sekunden',
	filmClose: 'Schließen',
	hChains: 'Direkt starten mit',
	hWhat: 'Was ist ein Eigenbeleg?',
	lead1: 'Ein Eigenbeleg ist ein Beleg, den Sie selbst für Ihre eigenen Zahlungen ausstellen, wenn niemand eine Rechnung schickt: für Leistungen, die Sie verbraucht haben, etwa Speicher oder Rechenzeit aus Peer-to-Peer-Netzwerken (Netzwerkgebühren, Erträge, Depots und Tausch belegt der Kontoauszug, den die Seite ebenso erstellt). Er ist ',
	lead2: 'keine Rechnung',
	lead3: '. Ob Ihr Steuerberater ihn annimmt, entscheidet er.',
	forWhom: 'Für alle, die auf NEAR, Akash, Filecoin, Doichain, Bitcoin, Hedera, Solana oder Nym bezahlen (Ethereum und Base mit eigenem Alchemy-Schlüssel), Speicher über Filecoin Pay oder Aleph Cloud mit Credits nutzen, für Hosting, Speicher oder Verträge, und dafür einen Beleg für die Buchhaltung brauchen.',
	sampleTitle: 'So sieht das Ergebnis aus',
	sampleText: 'Je Transaktion ein Eigenbeleg mit Hash, Von/An, allen Bewegungen, QR-Code zum Explorer und Unterschriftszeile. Je Adresse ein Kontoauszug mit Anfangssaldo, Buchungen und Endsaldo, gegen die Chain geprüft. Beides als PDF/A, dazu eine CSV für die Tabelle.',
	privacy: 'Die Seite liest die Chain, holt die Kurse und erstellt die PDFs in diesem Browser. Name und Anschrift verlassen das Gerät nie, und kein Server von uns sieht Ihre Adressen. Der Quellcode ist offen (AGPL-3.0), jeder kann prüfen, was die Seite tut.',
	install: 'Die Seite lässt sich als App installieren (im Browser-Menü „Installieren“ oder „Zum Home-Bildschirm“) und startet dann auch ohne Netz.',
	hAgents: 'Für Agenten: dieselben Dokumente per API, bezahlt per x402',
	agentsText: 'Wer einen Agenten für sich arbeiten lässt, nutzt die API. Sie prüft die Anfrage, liest, bewertet und zeichnet mit demselben Code wie diese Seite. Der Agent zahlt je Anfrage per x402 in USDC: auf NEAR ohne Gas, auf Base und Ethereum, wo die API es anbietet; was sie gerade nimmt, steht in /llms.txt. Die Vorschau ist kostenlos, und abgebucht wird nur, wenn die Chain gelesen werden konnte. Auf Wunsch schickt die API die Dateien zusätzlich per E-Mail, etwa an das Postfach eines Dokumentenmanagementsystems.',
	// Shown only where the API offers DOI (PAY_DOI=on; apps/api/src/app.js unhides [data-pay-doi]).
	agentsDoi: ' Wo die API es anbietet, auch in DOI auf Doichain; die Dokumente kommen dann nach dem Block, etwa 10 Minuten.',
	hPay: 'Womit Agenten zahlen',
	payNet: 'Netz',
	payAsset: 'Asset',
	payHow: 'Wie',
	payPrice: 'Eigenbelege je Anfrage',
	payPriceStatement: 'Kontoauszug je Anfrage',
	payNearHow: 'Eine signierte Delegate-Action; unser Relayer trägt das Gas',
	payEvmHow: 'Eine signierte EIP-3009-Überweisung; unser Relayer trägt das Gas; nur wo angeboten',
	payDoiHow: 'Eine signierte Doichain-Transaktion oder per QR-Code aus der Wallet; die Dokumente nach 1 Bestätigung (rund 10 Minuten)',
	payEthHow: 'Wie Base; teurer, weil das Gas auf Ethereum ein Vielfaches kostet; nur wo angeboten',
	payHederaHow: 'Eine signierte TransferTransaction; der Facilitator trägt die Gebühr; nur wo angeboten',
	// Shown only where the API takes USDFC (eip155:314 in PAY_NETWORKS; apps/api/src/app.js unhides [data-pay-usdfc]), the badge beside a Filecoin chain only.
	usdfcBadge: 'Agenten bezahlen die API auch in USDFC auf Filecoin, per x402.',
	usdfcBadgeLink: 'Wie?',
	payUsdfcHow: 'Wie Base, in USDFC; unser Relayer trägt das Gas in FIL; nur wo angeboten',
	payUsdfcPrice: usdfc(FIL, 'de'),
	payUsdfcStatement: usdfc(FIL_KA, 'de'),
	payHederaPrice: priced(HEDERA, 'de'),
	payHederaStatement: priced(HEDERA_KA, 'de'),
	payNearPrice: priced(NEAR, 'de'),
	payBasePrice: priced(BASE, 'de'),
	payEthPrice: priced(ETH, 'de'),
	payDoiPrice: doi('de'),
	payNearStatement: priced(NEAR_KA, 'de'),
	payBaseStatement: priced(BASE_KA, 'de'),
	payEthStatement: priced(ETH_KA, 'de'),
	payDoiStatement: doi('de', 'kontoauszug'),
	payNote: `Die 402-Antwort nennt alle Wege, die die laufende API gerade nimmt, der Agent wählt einen; dieselbe Liste steht in /llms.txt. Der Preis richtet sich nach dem angefragten Dokument; beide zusammen kosten die Summe (auf NEAR ${usdc(priceFor('near:mainnet', 'beide'), 'de')}). Bezahlt wird nur auf dem Mainnet. Alle Preise inkl. ${VAT} % USt; 1 USDC ist an den US-Dollar gebunden, der Euro-Betrag ist ein Richtwert zum EZB-Kurs vom ${d}.${m}.${y}. Rechnung auf Anforderung.`,
	privacyApi: 'Datenschutz: Die kostenlose Seite ist eine App ohne Server-Backend und schickt uns nichts aus dem Formular (nur für Akash geht die Adresse über unseren Proxy bei Cloudflare, der nichts speichert). Die bezahlte API erhält die Anfrage mit Name und Anschrift, nutzt sie nur für diese Antwort und speichert sie nicht; ein Abo bewahrt Chain, Netz, Adressen, Aussteller und E-Mail-Adresse verschlüsselt bis zum letzten Auszug auf. Verantwortlich ist Le Space UG. Alles Weitere, auch zum NEAR AI Agent Market:',
	privacyApiLink: 'Datenschutzerklärung',
	businessOnly: 'Die bezahlte API ist nur für Unternehmer (§ 14 BGB), zu unseren AGB. Privatpersonen erstellen dieselben Dokumente kostenlos auf dieser Seite.',
	subscriptionNote: `Wer die Kontoauszüge jeden Monat braucht, abonniert sie: einmal zahlen, und ab dem 2. jedes Monats kommt der Auszug für den Vormonat per E-Mail, etwa ins Postfach des Dokumentenmanagementsystems. Ein Jahr auf einmal (Kontoauszug ${usdc(YEAR.kontoauszug, 'de')}, Eigenbelege ${usdc(YEAR.eigenbelege, 'de')}, beide ${usdc(YEAR.beide, 'de')}; auf Ethereum, wo angeboten, ${usdc(YEAR_ETH.kontoauszug, 'de')}, ${usdc(YEAR_ETH.eigenbelege, 'de')} und ${usdc(YEAR_ETH.beide, 'de')}), oder 1 bis 12 Monate im Voraus zum normalen Preis je Anfrage (POST /eigenbeleg/subscribe/<Monate>). Dafür hebt die API Chain, Adressen, Aussteller (mit Logo, wenn eines mitgeschickt wurde) und E-Mail-Adresse verschlüsselt auf, bis der letzte Auszug verschickt ist oder Sie über den Link in jeder Mail beenden; Restmonate werden nicht erstattet. Das Abo wird in USDC bezahlt. Ob die laufende API das Abo anbietet, steht in /llms.txt.`,
	agentsPrompt: 'So beauftragen Sie zum Beispiel Claude oder einen anderen Agenten, der x402 kann; Zeitraum, Adresse und Aussteller sind Beispiele, setzen Sie Ihre ein:',
	copy: 'In die Zwischenablage',
	copied: 'Kopiert',
	prompt: `Besorge mir die Eigenbelege und den Kontoauszug für Oktober 2026 für meine NEAR-Adresse wolkenfabrik.near von https://eigenbeleg.le-space.de. Lies zuerst https://eigenbeleg.le-space.de/llms.txt und zeig mir die kostenlose Vorschau, bevor du zahlst. Aussteller: Wolkenfabrik Hosting GmbH, Musterstraße 1, 12345 Beispielstadt. Zahle höchstens ${usdc(priceFor('near:mainnet', 'beide'), 'de')}.`,
	agentsCurl: 'Was die API ist, was sie kostet und wie man zahlt, sagt sie selbst:',
	agentsRegistries: 'Für Agenten-Verzeichnisse beschreibt sie sich in einer Registrierungsdatei nach ERC-8004 (die dritte Zeile oben); ihr ENS-Name ist eigenbeleg.eth.',
	agentsRegistriesLink: 'Wie sie gefunden wird',
	agentsMore: 'Der Agent aus dem Quellcode kauft innerhalb seines Budgets, prüft die PDFs und legt eine Quittung ab. Beauftragen lässt er sich auch auf dem',
	hSkills: 'Als Skill für Claude Code und andere Agenten',
	skillsText: 'Dieselben Schritte gibt es als Agent Skills im offenen Format von agentskills.io: „eigenbeleg-api“ kauft die Dokumente über die API, „eigenbeleg-local“ baut sie kostenlos auf dem eigenen Rechner, ohne dass Name und Anschrift ihn verlassen. In Claude Code:',
	skillsMore: 'Andere Agenten, die SKILL.md lesen, nehmen die Ordner aus',
	skillsSh: ', oder über die skills.sh-CLI:',
	navGuide: 'Anleitung',
	navAgents: 'Für Agenten',
	navApi: 'API (llms.txt)',
	navHelp: 'Hilfe',
	navSecurity: 'Sicherheit',
	hHelp: 'Hilfe & Support',
	navTerms: 'AGB',
	hTerms: 'Allgemeine Geschäftsbedingungen (API)',
	navPrivacy: 'Datenschutz',
	navImprint: 'Impressum',
	navPgp: 'OpenPGP-Schlüssel',
	madeWith: 'Gebaut mit',
	hPrivacy: 'Datenschutzerklärung',
	licence: 'Le Space UG · AGPL-3.0-or-later',
	build: 'Stand',
	sourcesSummary: 'Welche Dienste Ihr Browser dabei fragt',
	sourcesIntro: 'Ihr Browser fragt nur diese Dienste, direkt. Sie sehen Ihre IP-Adresse und, wo angegeben, die Adressen, die Sie eintragen; Name und Anschrift nie.',
	learnsAddresses: 'erfährt Ihre Adressen',
	learnsAssets: 'erfährt nur die Währung',
	navSections: 'Abschnitte',
	navMenu: 'Menü öffnen',
	navClose: 'Menü schließen',
	langLabel: 'Sprache',
	githubLabel: 'Quellcode auf GitHub',
	hForm: 'Eigenbeleg erstellen',
	hHow: 'So geht’s',
	navHow: 'So geht’s',
	stepAddress: 'Adresse',
	stepPeriod: 'Zeitraum',
	stepPayer: 'Aussteller',
	stepResult: 'Ergebnis',
	moreSettings: 'Mehr Einstellungen: Belegnummern und was auf den Beleg kommt',
	chain: 'Blockchain',
	chainChange: 'andere Chain wählen',
	network: 'Netz der Zahlungen',
	addresses: 'Eigene Adressen (eine pro Zeile, bis zu zehn)',
	period: 'Zeitraum (nur abgeschlossene Tage, höchstens 92)',
	month: 'Monat',
	range: 'Von – bis',
	from: 'Von',
	to: 'Bis',
	kinds: 'Was auf den Eigenbeleg kommt',
	kindsNote: 'Ein Eigenbeleg nur, wo Wert verbraucht wurde und niemand eine Rechnung schreibt. Netzwerkgebühren (wie Bankgebühren), Erträge (wie Zinsen), eigene Umbuchungen, Tausch und erstattbare Hinterlegungen belegt der Kontoauszug; deshalb ist hier nichts vorgewählt. Kreuzen Sie eine Art nur an, wenn Sie dafür trotzdem einen Eigenbeleg wollen.',
	kindFee: 'Netzwerkgebühren',
	kindStorage: 'Storage-Deposits (NEAR: Hinterlegung für ein Token-Konto)',
	kindTransfer: 'Überweisungen',
	kindCall: 'Vertragsaufrufe mit Deposit',
	kindSwap: 'Käufe von Aleph-Credits (Zahlung mit ALEPH auf Ethereum oder Base)',
	kindSwapDex: 'Tausch an einer DEX (NEAR gegen wNEAR, wNEAR gegen einen Token)',
	documents: 'Welche Dokumente (die CSV kommt immer mit)',
	docEigenbelege: 'Eigenbelege (je Transaktion einer)',
	docKontoauszug: 'Kontoauszug (je Adresse: Anfangssaldo, Buchungen, Endsaldo)',
	docBeide: 'Beide',
	logo: 'Logo der Blockchain auf den Dokumenten (klein, neben dem Titel)',
	chart: 'Diagramm auf dem Kontoauszug (Kontostand oder Verbrauch je Tag)',
	currency: 'Währung der Dokumente',
	docLang: 'Sprache der Dokumente',
	docLangNote: 'Deutsch für die deutsche Buchhaltung. Englisch: dieselben Dokumente mit englischen Wörtern, Dezimalpunkt und ISO-Datum, auch die Namen auf Englisch (Self-Issued Receipt, Account Statement). Für fremdsprachige Belege kann ein deutsches Finanzamt eine Übersetzung verlangen (§ 87 AO).',
	currencyMissing: 'Ihre Währung fehlt?',
	currencyMissingHelp: 'Helfen Sie mit, auch ohne Programmiererfahrung: Veröffentlicht die Europäische Zentralbank ihren Kurs, ist eine neue Währung eine einzige Zeile. Schritt für Schritt steht es in',
	currencyMissingOr: ', oder schreiben Sie uns einfach, welche Währung Sie brauchen:',
	docLangMissing: 'Ihre Sprache fehlt?',
	docLangMissingHelp: 'Helfen Sie mit, auch ohne Programmiererfahrung: Es genügt, die Wörter der Dokumente in Ihre Sprache zu übersetzen. Schritt für Schritt steht es in',
	docLangMissingOr: ', oder schicken Sie uns Ihre Übersetzung einfach per E-Mail:',
	currencyNote: 'EUR, wenn Sie nichts anderes wählen. In einer anderen Währung ist jeder Wert der Euro-Kurs des Tages mal dem amtlichen Kurs der Währung vom selben Tag (EZB-Referenzkurs, auch für USD; für RUB die Bank von Russland); jede Position nennt beide.',
	number: 'Erste Belegnummer (optional, die weiteren zählen hoch)',
	statementNumber: 'Nummer des Kontoauszugs (optional)',
	payer: 'Aussteller (steht auf dem Eigenbeleg, bleibt in diesem Browser)',
	name: 'Name',
	postal: 'Anschrift',
	postalPlaceholder: 'Musterstraße 1\n12345 Beispielstadt',
	remember: 'Name, Anschrift und Logo auf diesem Gerät merken',
	issuerLogo: 'Eigenes Logo (optional; PNG oder JPEG, höchstens 512 kB) – steht oben rechts auf jedem Eigenbeleg, nicht auf dem Kontoauszug',
	logoRemove: 'Logo entfernen',
	logoInfo: '{width} × {height} Pixel, bleibt in diesem Browser',
	logoAlt: 'Ihr Logo, wie es auf den Dokumenten steht',
	badLogo: 'Dieses Bild kann nicht als Logo verwendet werden ({error}). Erlaubt sind PNG und JPEG bis 512 kB und 2048 Pixel je Seite, höchstens sechsmal so breit wie hoch und doppelt so hoch wie breit.',
	logoNotKept: 'Der Browser hat Name, Anschrift und Logo nicht gespeichert (kein Platz oder Speichern gesperrt). Die Dokumente werden trotzdem erstellt.',
	rememberAccounts: 'Blockchain, Netz und Adressen auf diesem Gerät merken',
	rememberAccountsNote: 'Eine Adressliste je Blockchain und Netz; wechseln Sie die Blockchain oder das Netz, kommt deren Liste. Entfernen Sie das Häkchen, löscht die Seite alle gemerkten Listen auf diesem Gerät.',
	withKey: ' – mit eigenem Alchemy-Schlüssel',
	nbSummary: 'NEAR: eigener NearBlocks-Schlüssel (optional)',
	nbNote: 'Ein Monat mit sehr vielen Transaktionen kann das kostenlose Limit von NearBlocks je IP-Adresse überschreiten; die Seite meldet das dann. Mit Ihrem eigenen Schlüssel von nearblocks.io gilt Ihr Limit. Er geht von Ihrem Browser nur an NearBlocks, nie an uns.',
	nbKey: 'NearBlocks-Schlüssel (API Key)',
	rememberNbKey: 'Schlüssel auf diesem Gerät merken',
	badNbKey: 'Das sieht nicht aus wie ein NearBlocks-Schlüssel (8 bis 200 Zeichen ohne Leerzeichen). Er wird nirgendwohin geschickt.',
	keySummary: 'Ethereum und Base: mit Ihrem eigenen Alchemy-Schlüssel',
	history: 'Verlauf (CSV) der Wallet',
	historyFile: 'Exportierte Datei',
	historyNote: 'Monero verbirgt Beträge, Absender und Empfänger auf der Chain: Über die Adresse lässt sich nichts lesen. Exportieren Sie deshalb den Verlauf aus Ihrer Wallet, aus der Monero GUI im Verlauf als CSV oder in der Monero-CLI mit „export_transfers all output=verlauf.csv“, und wählen Sie die Datei hier. Die Seite liest sie nur in diesem Browser; die Datei verlässt ihn nicht und wird nicht gespeichert. Die Adresse benennt nur das Konto auf dem Kontoauszug. Mit dem Export der CLI stimmt der Kontoauszug gegen den Kontostand der Wallet ab, mit dem der GUI sind die Salden die Summe der Buchungen.',
	needHistory: 'Bitte wählen Sie den exportierten Verlauf (CSV) Ihrer Wallet.',
	oneHistory: 'Monero: eine Adresse je Kontoauszug, mit dem Verlauf ihrer Wallet.',
	badHistory: 'Die Datei ist größer als {max} MB; das ist kein Verlauf einer Wallet.',
	keyNote: 'Ethereum und Base liest die Seite über Alchemy, und das geht nur mit einem Schlüssel. Legen Sie sich einen kostenlosen Account bei alchemy.com an und tragen Sie den Schlüssel hier ein: Er geht von Ihrem Browser nur an Alchemy, nie an uns. Alchemy sieht dabei Ihre IP-Adresse, die Adressen und Ihren Schlüssel. Wählen Sie Ethereum oder Base, öffnet sich dieses Feld; ohne Schlüssel liest die Seite die beiden nicht. Auf diesem Gerät bleibt der Schlüssel nur, wenn Sie „Schlüssel auf diesem Gerät merken“ ankreuzen. Tipp: Tragen Sie im Alchemy-Dashboard eigenbeleg.le-space.de als erlaubte Domain des Schlüssels ein, dann nützt er niemand anderem.',
	alchemyKey: 'Alchemy-Schlüssel (API Key)',
	rememberKey: 'Schlüssel auf diesem Gerät merken',
	badKey: 'Das sieht nicht aus wie ein Alchemy-Schlüssel (8 bis 128 Zeichen: Buchstaben, Ziffern, _ und -). Er wird nirgendwohin geschickt.',
	needKey: 'Für Ethereum und Base brauchen Sie Ihren eigenen Alchemy-Schlüssel: unter „Ethereum und Base“ eintragen.',
	monthlyOnlyFilecoinPay: 'Filecoin Pay: je Zahler-Adresse (0x… oder f410f…) und abgeschlossenem Monat ein Verbrauchsauszug des Guthabens im Zahlungsvertrag: Anfangs- und Endbestand, Ein- und Auszahlungen und jede Abrechnung einer Rail an ihren Speicheranbieter, mit Euro-Wert. Dazu ein Eigenbeleg für den Verbrauch des Monats („Verbrauch <Monat> – kein Rechnungssteller“): die Abrechnungen in Summen je Rail; die Einzahlung ist eine Vorauszahlung und steht im Auszug. Gelesen wird nur USDFC; eine Abrechnung bezahlt bis zu dem Zeitpunkt, den sie nennt, und deckt darum nicht genau den Monat.',
	reference: 'Ihr Referenzwert für DOI',
	referenceEur: 'Euro je DOI',
	referenceFrom: 'gilt ab',
	referenceNote: 'DOI hat keinen veröffentlichten Kurs. Tragen Sie Ihren eigenen Wert ein, steht er als „Referenzwert, kein Börsenkurs“ mit Ihrem Namen auf den Dokumenten. Bleibt das Feld leer, gilt der Standardwert von 0,04 Euro je DOI für den ganzen Zeitraum, als solcher benannt. In einer anderen Währung mal dem Euro-Kurs dieser Währung vom Tag.',
	badReference: 'Der Referenzwert ist eine Zahl größer als null, zum Beispiel 0,05, und braucht das Datum, ab dem er gilt.',
	monthlyOnly: 'Aleph Cloud: je Adresse und abgeschlossenem Monat ein Verbrauchsauszug (Credits; Euro-Wert zum USD-Preis je Credit und EZB-Kurs des Tages) und ein Eigenbeleg für den Verbrauch des Monats („Verbrauch <Monat> – kein Rechnungssteller“), in Summen je Ressource. Der Kauf von Credits ist eine Vorauszahlung und steht im Auszug; einen Eigenbeleg je Kauf gibt es nur, wenn Sie ihn unten ankreuzen – dann nicht auch den Verbrauch buchen.',
	missingChain: 'Ihre Blockchain fehlt? Ein Pull Request ist willkommen, wie steht in',
	missingChainOr: ', oder schreiben Sie an',
	bandTitle: 'Testphase (Pilot)',
	bandText: 'eigenbeleg ist in der Test- und Erprobungsphase. Bitte prüfen Sie jedes Dokument und melden Sie Unstimmigkeiten an eigenbeleg@le-space.de.',
	bandSmall: 'TESTPHASE · AGPL-3.0',
	pilotConfirm: 'Mir ist bekannt, dass eigenbeleg in der Test- und Erprobungsphase ist und die Dokumente Fehler enthalten können. Ich prüfe sie vor der Verwendung selbst und melde Unstimmigkeiten an eigenbeleg@le-space.de.',
	pilotTerms: 'Bedingungen (AGB, Ziffer 9a)',
	pilotNeeded: 'Bitte bestätigen Sie zuerst den Hinweis zur Testphase.',
	pilotReason: 'Erst aktiv, wenn der Hinweis zur Testphase bestätigt ist.',
	pilotCheck: 'Testphase: Bitte prüfen Sie jedes Dokument (Beträge, Daten, Transaktions-Hashes, Kurse), bevor Sie es verwenden, und melden Sie Unstimmigkeiten an eigenbeleg@le-space.de.',
	bandClose: 'Hinweis schließen',
	// The donate dialog, worded as on the Le Space sites (DonateModal.svelte in Le-Space/landing).
	supportShort: 'Unterstützen',
	donateTitle: 'Diese Arbeit unterstützen',
	donateWhy: 'Dahinter stecken Mannjahre Arbeit, nicht Feierabende: Laptops und Telefone zum Testen, Funkgeräte, Server, Reisen zu Konferenzen, Jahre an Entwurf und Fehlersuche. Nichts davon ist finanziert und nichts ist käuflich — der Quelltext ist quelloffen und bleibt es, es kauft also nichts frei.',
	donateCopy: 'Kopieren',
	donateCopied: 'Kopiert',
	donateQr: 'QR-Code anzeigen',
	donateQrWallet: 'Mit der Wallet-App scannen — der Betrag wird dort eingegeben.',
	donateQrBank: 'GiroCode: mit der Banking-App scannen — 100 € vorbelegt, in der App änderbar.',
	donateClose: 'Schließen',
	donateSponsor: 'Auf GitHub sponsern',
	donateSource: 'Quelltext',
	donateChecked: 'Jede Adresse wurde vor der Veröffentlichung an ihrer eigenen Prüfsumme geprüft: bech32 für Bitcoin, EIP-55 für Ethereum, Keccak-256 für Monero, Mod-97 für die IBAN.',
	donateBank: 'Le Space UG (Nico Krause) · GLS Bank Bochum',
	btnCreate: 'Lesen und erstellen',
	btnReading: 'Lese die Chain …',
	progressRead: 'Lese die Chain … {account} ({n}/{of})',
	progressRates: 'Hole die Tageskurse …',
	progressDraw: 'Zeichne die PDFs …',
	progressDrawRows: 'Zeichne die PDFs … {n} von {of} Buchungen',
	hResult: 'Ergebnis',
	signHint: 'Drucken, prüfen und unterschreiben: Ein Eigenbeleg gilt erst mit Ihrer Unterschrift.',
	source: 'Quellcode',
	srcWeb: 'Web-App (PWA)',
	srcSkills: 'Skills',
	srcAgent: 'Agent',
	srcBlocks: 'Bausteine (Reader, Kurse, PDF)',

	noEigenbeleg: 'Für diesen Zeitraum ist kein Eigenbeleg nötig: Gebühren, Erträge, Depots und Tausch belegt der Kontoauszug.',
	noEigenbelegForm: 'Für diesen Zeitraum ist kein Eigenbeleg nötig: Gebühren, Erträge, Depots und Tausch belegt der Kontoauszug. Wählen Sie den Kontoauszug – oder unter „Mehr Einstellungen“ die Arten, für die Sie trotzdem einen Eigenbeleg wollen.',
	needPayer: 'Bitte Name und Anschrift ausfüllen: Sie stehen auf dem Eigenbeleg und bleiben in diesem Browser.',
	refused: 'Bitte prüfen: {error}',
	unreadable: 'Die Chain oder die Kurse sind gerade nicht lesbar, bitte später noch einmal ({error}).',
	unreadableKeyed: 'Alchemy hat nicht geantwortet oder die Anfrage abgelehnt ({error}). Ein falscher oder abgelaufener Schlüssel sieht im Browser genauso aus: bitte den Schlüssel prüfen, sonst später noch einmal.',
	nothing: 'Keine Positionen in diesem Zeitraum.',
	sumEigenbelege: 'Eigenbelege',
	sumChain: 'Blockchain',
	sumPeriod: 'Zeitraum',
	sumPeriodValue: '{from} bis {to}',
	sumPositions: 'Positionen',
	sumNotOnIt: 'Nicht auf den Belegen (andere Arten)',
	sumPriceChecks: 'Unplausible Beträge',
	priceChecksValue: '{count} Kauf/Käufe nach Alephs Listenpreis bewertet statt nach der Kaufzeile – bitte mit der Transaktion prüfen',
	sumTotal: 'Summe',
	sumQuantity: 'Menge {asset}',
	sumStatement: 'Kontoauszug {number}',
	reconciled: 'mit der Chain abgeglichen',
	derived: 'vom heutigen Saldo abgeleitet',
	byWallet: 'abgestimmt mit dem Kontostand der Wallet',
	bySum: 'Summe der Buchungen im Export',
	difference: ' (Abweichung)',
	dlEigenbelege: 'Eigenbelege (PDF/A, {n})',
	dlStatement: 'Kontoauszug {account} (PDF/A)',
	dlCsv: 'Alle Bewegungen (CSV)',
	dlZip: 'Alle Dateien (ZIP, mit Hinweis zur Testphase)'
};

/** @type {typeof de} */
const en = {
	// What search engines and share cards read (apps/web/seo.js); the tab's title too.
	metaTitle: 'Self-issued receipts for blockchain payments – free, in your browser',
	metaDescription: 'Account statements and self-issued receipts (Eigenbelege) as German bookkeeping knows them, for blockchain addresses: as PDF/A and CSV, with the day’s euro rate. All in the browser, free: name, postal address and addresses go to no server of ours.',
	cardDescription: 'Account statements and self-issued receipts for blockchain addresses as PDF/A and CSV, with the day’s euro rate. All in the browser, free: name, postal address and addresses go to no server of ours.',
	cardAlt: 'Le Space eigenbeleg: self-issued receipts for blockchain payments, as PDF/A and CSV.',
	title: 'Self-issued receipts for blockchain payments',
	startApp: 'Start app',
	navStart: 'To the start page',
	heroText: 'Your wallet address becomes self-issued receipts and an account statement for your bookkeeping. Free, open source, all in your browser.',
	heroAgents: 'For agents: through the API',
	factFree: 'Free, no account',
	factLocal: 'Runs in your browser, no server backend',
	factFiles: 'PDF/A and CSV, every booking verifiable',
	heroImageAlt: 'Example: a consumption statement with an overview, a chart and the bookings',
	heroImageNote: 'Example with made-up data',
	filmOpen: 'Film: {chain} in 90 seconds',
	filmClose: 'Close',
	hChains: 'Start right away with',
	hWhat: 'What is a self-issued receipt (Eigenbeleg)?',
	lead1: 'A self-issued receipt (Eigenbeleg) is a receipt you write for your own payments when nobody sends an invoice: for services you consumed, such as storage or compute from peer-to-peer networks (network fees, rewards, deposits and swaps are documented by the account statement, which the page makes as well). It is ',
	lead2: 'not an invoice',
	lead3: '. Whether your tax adviser accepts it is their call. The documents are in German, as German bookkeeping needs them, or in English if you choose.',
	forWhom: 'For everyone who pays on NEAR, Akash, Filecoin, Doichain, Bitcoin, Hedera, Solana or Nym (Ethereum and Base with their own Alchemy key), or uses storage through Filecoin Pay or Aleph Cloud with credits, for hosting, storage or contracts, and needs a receipt for the books.',
	sampleTitle: 'What you get',
	sampleText: 'One self-issued receipt per transaction, with the hash, from/to, every movement, a QR code to the explorer and a signature line. One account statement per address, with opening balance, bookings and closing balance, checked against the chain. Both as PDF/A, plus a CSV for the spreadsheet.',
	privacy: 'The page reads the chain, fetches the rates and makes the PDFs in this browser. Name and address never leave the device, and no server of ours sees your addresses. The source code is open (AGPL-3.0), so anyone can check what the page does.',
	install: 'The page installs as an app (browser menu: "Install" or "Add to Home Screen") and then starts without a network too.',
	hAgents: 'For agents: the same documents through the API, paid with x402',
	agentsText: 'Whoever has an agent work for them uses the API. It checks the request, reads, values and draws with the same code as this page. The agent pays per request with x402 in USDC: on NEAR without gas, on Base and Ethereum where the API offers it; what it takes right now is in /llms.txt. The preview is free, and nothing is charged unless the chain could be read. On request the API also mails the files, say to a document management system\'s inbox.',
	agentsDoi: ' Where the API offers it, in DOI on Doichain too; the documents then come after the block, about 10 minutes.',
	hPay: 'What agents pay with',
	payNet: 'Network',
	payAsset: 'Asset',
	payHow: 'How',
	payPrice: 'Receipts per request',
	payPriceStatement: 'Statement per request',
	payNearHow: 'One signed delegate action; our relayer pays the gas',
	payEvmHow: 'One signed EIP-3009 transfer; our relayer pays the gas; only where offered',
	payDoiHow: 'A signed Doichain transaction, or from a wallet by QR code; the documents after 1 confirmation (about 10 minutes)',
	payEthHow: 'As on Base; dearer, because gas on Ethereum costs many times more; only where offered',
	payHederaHow: 'One signed TransferTransaction; the facilitator pays the fee; only where offered',
	usdfcBadge: 'Agents can also pay the API in USDFC on Filecoin, over x402.',
	usdfcBadgeLink: 'How?',
	payUsdfcHow: 'Like Base, in USDFC; our relayer pays the gas in FIL; only where offered',
	payUsdfcPrice: usdfc(FIL, 'en'),
	payUsdfcStatement: usdfc(FIL_KA, 'en'),
	payHederaPrice: priced(HEDERA, 'en'),
	payHederaStatement: priced(HEDERA_KA, 'en'),
	payNearPrice: priced(NEAR, 'en'),
	payBasePrice: priced(BASE, 'en'),
	payEthPrice: priced(ETH, 'en'),
	payDoiPrice: doi('en'),
	payNearStatement: priced(NEAR_KA, 'en'),
	payBaseStatement: priced(BASE_KA, 'en'),
	payEthStatement: priced(ETH_KA, 'en'),
	payDoiStatement: doi('en', 'kontoauszug'),
	payNote: `The 402 names every way the running API takes right now, and the agent picks one; /llms.txt has the same list. The price follows the document asked for; both together cost the sum (on NEAR ${usdc(priceFor('near:mainnet', 'beide'), 'en')}). Payment is on mainnet only. All prices include ${VAT}% German VAT; 1 USDC is pegged to the US dollar, and the euro amount is a guide at the ECB rate of ${Number(d)} ${['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][Number(m) - 1]} ${y}. Invoice on request.`,
	privacyApi: 'Privacy: the free page is an app without a server backend and sends us nothing from the form (only for Akash does the address go through our proxy at Cloudflare, which stores nothing). The paid API receives the request with name and postal address, uses them for that answer only and stores nothing; a subscription keeps chain, network, addresses, issuer and e-mail address encrypted until its last statement. The controller is Le Space UG. Everything else, the NEAR AI Agent Market included:',
	privacyApiLink: 'privacy policy',
	businessOnly: 'The paid API is for businesses only (§ 14 BGB, German Civil Code), under our terms of business. Private persons make the same documents for free on this page.',
	subscriptionNote: `Whoever needs the statements every month subscribes: pay once, and from the 2nd of each month the statement for the month before arrives by e-mail, say in the document management system's inbox. A year at once (the statement ${usdc(YEAR.kontoauszug, 'en')}, the receipts ${usdc(YEAR.eigenbelege, 'en')}, both ${usdc(YEAR.beide, 'en')}; on Ethereum, where offered, ${usdc(YEAR_ETH.kontoauszug, 'en')}, ${usdc(YEAR_ETH.eigenbelege, 'en')} and ${usdc(YEAR_ETH.beide, 'en')}), or 1 to 12 months in advance at the normal price per request (POST /eigenbeleg/subscribe/<months>). For that the API keeps chain, addresses, issuer (with the logo, if one was sent) and e-mail address encrypted until the last statement is sent or you cancel through the link in every mail; the remaining months are not refunded. The subscription is paid in USDC. Whether the running API offers the subscription, /llms.txt says.`,
	agentsPrompt: 'This is how you brief Claude, say, or another agent that speaks x402; period, address and issuer are examples, put in your own:',
	copy: 'Copy to clipboard',
	copied: 'Copied',
	prompt: `Get me the self-issued receipts (Eigenbelege) and the account statement for October 2026 for my NEAR address wolkenfabrik.near from https://eigenbeleg.le-space.de. Read https://eigenbeleg.le-space.de/llms.txt first and show me the free preview before paying. Issuer: Wolkenfabrik Hosting GmbH, Musterstraße 1, 12345 Beispielstadt. Pay at most ${usdc(priceFor('near:mainnet', 'beide'), 'en')}.`,
	agentsCurl: 'What the API is, what it costs and how to pay, it says itself:',
	agentsRegistries: 'For agent directories it describes itself in an ERC-8004 registration file (the third line above); its ENS name is eigenbeleg.eth.',
	agentsRegistriesLink: 'How it is found',
	agentsMore: 'The agent in the source code buys within its budget, checks the PDFs and keeps a receipt. It can also be hired on the',
	hSkills: 'As a skill for Claude Code and other agents',
	skillsText: 'The same steps exist as Agent Skills in the open format of agentskills.io: “eigenbeleg-api” buys the documents through the API, “eigenbeleg-local” builds them for free on your own machine, and name and address never leave it. In Claude Code:',
	skillsMore: 'Other agents that read SKILL.md take the folders from',
	skillsSh: ', or through the skills.sh CLI:',
	navGuide: 'Guide',
	navAgents: 'For agents',
	navApi: 'API (llms.txt)',
	navHelp: 'Help',
	navSecurity: 'Security',
	hHelp: 'Help & support',
	navTerms: 'Terms',
	hTerms: 'Terms of business (API)',
	navPrivacy: 'Privacy',
	navImprint: 'Imprint',
	navPgp: 'OpenPGP key',
	madeWith: 'Made with',
	hPrivacy: 'Privacy policy',
	licence: 'Le Space UG · AGPL-3.0-or-later',
	build: 'Build',
	sourcesSummary: 'Which services your browser asks',
	sourcesIntro: 'Your browser asks only these services, directly. They see your IP address and, where said, the addresses you enter; never name or postal address.',
	learnsAddresses: 'learns your addresses',
	learnsAssets: 'learns only the currency',
	navSections: 'Sections',
	navMenu: 'Open the menu',
	navClose: 'Close the menu',
	langLabel: 'Language',
	githubLabel: 'Source code on GitHub',
	hForm: 'Create a self-issued receipt',
	hHow: 'How it works',
	navHow: 'How it works',
	stepAddress: 'Address',
	stepPeriod: 'Period',
	stepPayer: 'Issuer',
	stepResult: 'Result',
	moreSettings: 'More settings: document numbers and what goes on the receipt',
	chain: 'Blockchain',
	chainChange: 'choose another chain',
	network: 'Network of the payments',
	addresses: 'Own addresses (one per line, up to ten)',
	period: 'Period (finished days only, at most 92)',
	month: 'Month',
	range: 'From – to',
	from: 'From',
	to: 'To',
	kinds: 'What goes on the receipt',
	kindsNote: 'A self-issued receipt only where value was consumed and nobody invoices. Network fees (like bank fees), rewards (like interest), own transfers, swaps and refundable deposits are documented by the account statement; so nothing is ticked here. Tick a kind only if you want a receipt for it all the same.',
	kindFee: 'Network fees',
	kindStorage: 'Storage deposits (NEAR: the deposit a token account needs)',
	kindTransfer: 'Transfers',
	kindCall: 'Contract calls with a deposit',
	kindSwap: 'Purchases of Aleph credits (paid with ALEPH on Ethereum or Base)',
	kindSwapDex: 'Swaps at a DEX (NEAR for wNEAR, wNEAR for a token)',
	documents: 'Which documents (the CSV always comes along)',
	docEigenbelege: 'Self-issued receipts (one per transaction)',
	docKontoauszug: 'Account statement (per address: opening balance, bookings, closing balance)',
	docBeide: 'Both',
	logo: 'The chain’s logo on the documents (small, beside the title)',
	chart: 'A chart on the account statement (balance or usage per day)',
	currency: 'Currency of the documents',
	docLang: 'Language of the documents',
	docLangNote: 'German for German bookkeeping. English: the same documents with English words, a decimal point and ISO dates, the names in English too (Self-Issued Receipt, Account Statement). For documents in another language a German tax office may ask for a translation (§ 87 AO).',
	currencyMissing: 'Your currency is missing?',
	currencyMissingHelp: 'You can help, even with little programming experience: if the European Central Bank publishes its rate, a new currency is a single line. Step by step in',
	currencyMissingOr: ', or simply write to us which currency you need:',
	docLangMissing: 'Your language is missing?',
	docLangMissingHelp: 'You can help, even with little programming experience: translating the words of the documents into your language is enough. Step by step in',
	docLangMissingOr: ', or simply send us your translation by e-mail:',
	currencyNote: 'EUR unless you choose another. In another currency every value is the day’s euro rate times the currency’s official rate of the same day (ECB reference rate, for USD too; for RUB the Bank of Russia); every position names both.',
	number: 'First receipt number (optional; the others count up)',
	statementNumber: 'Statement number (optional)',
	payer: 'Issuer (printed on the receipt, stays in this browser)',
	name: 'Name',
	postal: 'Postal address',
	postalPlaceholder: 'Musterstraße 1\n12345 Beispielstadt',
	remember: 'Remember name, address and logo on this device',
	issuerLogo: 'Your own logo (optional; PNG or JPEG, at most 512 kB) – printed top right on every receipt, not on the account statement',
	logoRemove: 'Remove the logo',
	logoInfo: '{width} × {height} pixels, stays in this browser',
	logoAlt: 'Your logo as it is printed on the documents',
	badLogo: 'This picture cannot be used as a logo ({error}). Allowed are PNG and JPEG up to 512 kB and 2048 pixels a side, at most six times as wide as high and twice as high as wide.',
	logoNotKept: 'The browser did not keep name, address and logo (no room, or storage is blocked). The documents are made all the same.',
	rememberAccounts: 'Remember chain, network and addresses on this device',
	rememberAccountsNote: 'One address list per chain and network; switching the chain or network brings up its list. Untick the box and the page deletes every remembered list on this device.',
	withKey: ' – with your own Alchemy key',
	nbSummary: 'NEAR: your own NearBlocks key (optional)',
	nbNote: 'A month with very many transactions can exceed NearBlocks’ free limit per IP address; the page says so then. With your own key from nearblocks.io your limit applies. It goes from your browser to NearBlocks only, never to us.',
	nbKey: 'NearBlocks key (API key)',
	rememberNbKey: 'Remember the key on this device',
	badNbKey: 'That does not look like a NearBlocks key (8 to 200 characters, no spaces). It is sent nowhere.',
	keySummary: 'Ethereum and Base: with your own Alchemy key',
	history: 'Your wallet’s history (CSV)',
	historyFile: 'Exported file',
	historyNote: 'Monero hides amounts, senders and receivers on its chain: nothing can be read by the address. So export the history from your wallet – in the Monero GUI from the history as CSV, in the Monero CLI with “export_transfers all output=history.csv” – and choose the file here. The page reads it in this browser only; the file does not leave it and is not stored. The address only names the account on the statement. With the CLI’s export the statement reconciles against the wallet’s balance; with the GUI’s the balances are the sum of the bookings.',
	needHistory: 'Please choose your wallet’s exported history (CSV).',
	oneHistory: 'Monero: one address per statement, with its wallet’s history.',
	badHistory: 'The file is larger than {max} MB; that is no wallet history.',
	keyNote: 'The page reads Ethereum and Base through Alchemy, which needs a key. Create a free account at alchemy.com and enter the key here: it goes from your browser to Alchemy only, never to us. Alchemy sees your IP address, the addresses and your key. Choosing Ethereum or Base opens this field; without a key the page cannot read them. The key stays on this device only when you tick “Remember the key on this device”. Tip: in the Alchemy dashboard, allow-list eigenbeleg.le-space.de as the key’s domain, so it is of no use to anyone else.',
	alchemyKey: 'Alchemy key (API key)',
	rememberKey: 'Remember the key on this device',
	badKey: 'That does not look like an Alchemy key (8 to 128 characters: letters, digits, _ and -). It is sent nowhere.',
	needKey: 'Ethereum and Base need your own Alchemy key: enter it under “Ethereum and Base”.',
	monthlyOnlyFilecoinPay: 'Filecoin Pay: per payer address (0x… or f410f…) and finished month one usage statement of the balance in the payment contract: opening and closing balance, what was paid in and taken out, and each settlement of a rail to its storage provider, with its euro value. With it a self-issued receipt for the consumption of the month (“Consumption <month> – no invoicing party”): the settlements in sums per rail; a deposit is a prepayment and on the statement. Only USDFC is read; a settlement pays up to the moment it names, so it need not cover exactly the month.',
	reference: 'Your reference value for DOI',
	referenceEur: 'Euro per DOI',
	referenceFrom: 'holds from',
	referenceNote: 'DOI has no published rate. If you enter your own value, the documents name it as a reference value, not an exchange rate, with your name. Left empty, the default of 0.04 euro per DOI holds for the whole period, named as such. In another currency it is taken times the euro in it on the day.',
	badReference: 'The reference value is a number above zero, for example 0.05, and needs the day it holds from.',
	monthlyOnly: "Aleph Cloud: per address and finished month one usage statement (credits, euro value at the USD price per credit and the day's ECB rate) and one self-issued receipt for the month's consumption (“Consumption <month> – no invoicing party”), in sums per resource. Buying credits is a prepayment, on the statement; a self-issued receipt per purchase only if you tick it below – then do not book the consumption as well.",
	missingChain: 'Your chain is missing? A pull request is welcome; how is in',
	missingChainOr: ', or write to',
	bandTitle: 'Test phase (pilot)',
	bandText: 'eigenbeleg is in a test and trial phase. Please check every document and report discrepancies to eigenbeleg@le-space.de.',
	bandSmall: 'TEST PHASE · AGPL-3.0',
	pilotConfirm: 'I know that eigenbeleg is in a test and trial phase and that the documents may contain errors. I check them myself before using them and report discrepancies to eigenbeleg@le-space.de.',
	pilotTerms: 'Terms (section 9a)',
	pilotNeeded: 'Please confirm the note on the test phase first.',
	pilotReason: 'Active once the note on the test phase is confirmed.',
	pilotCheck: 'Test phase: please check every document (amounts, dates, transaction hashes, rates) before using it, and report discrepancies to eigenbeleg@le-space.de.',
	bandClose: 'Close this note',
	supportShort: 'Support',
	donateTitle: 'Support this work',
	donateWhy: 'Behind it are man-years of work, not evenings: laptops and phones to test on, radios, servers, travel to conferences, years of design and debugging. None of it is funded and none of it is for sale — the code is open source and stays that way, so this buys nothing and unlocks nothing.',
	donateCopy: 'Copy',
	donateCopied: 'Copied',
	donateQr: 'Show QR code',
	donateQrWallet: 'Scan with your wallet app — enter the amount there.',
	donateQrBank: 'GiroCode (EPC QR): scan with your banking app — €100 prefilled, editable in the app.',
	donateClose: 'Close',
	donateSponsor: 'Sponsor on GitHub',
	donateSource: 'Source',
	donateChecked: 'Each address was checked against its own checksum before it was published: bech32 for Bitcoin, EIP-55 for Ethereum, Keccak-256 for Monero, mod-97 for the IBAN.',
	donateBank: 'Le Space UG (Nico Krause) · GLS Bank Bochum',
	btnCreate: 'Read and create',
	btnReading: 'Reading the chain …',
	progressRead: 'Reading the chain … {account} ({n}/{of})',
	progressRates: 'Fetching the day rates …',
	progressDraw: 'Drawing the PDFs …',
	progressDrawRows: 'Drawing the PDFs … {n} of {of} bookings',
	hResult: 'Result',
	signHint: 'Print, check and sign: a self-issued receipt counts only with your signature.',
	source: 'Source code',
	srcWeb: 'Web app (PWA)',
	srcSkills: 'Skills',
	srcAgent: 'Agent',
	srcBlocks: 'Building blocks (readers, rates, PDF)',

	noEigenbeleg: 'No self-issued receipt is needed for this period: fees, rewards, deposits and swaps are documented by the account statement.',
	noEigenbelegForm: 'No self-issued receipt is needed for this period: fees, rewards, deposits and swaps are documented by the account statement. Choose the account statement – or, under “More settings”, the kinds you want a receipt for all the same.',
	needPayer: 'Please fill in name and address: they are printed on the receipt and stay in this browser.',
	refused: 'Please check: {error}',
	unreadable: 'The chain or the rates cannot be read right now; please try again later ({error}).',
	unreadableKeyed: 'Alchemy did not answer or refused the request ({error}). A wrong or expired key looks the same in a browser: please check the key, otherwise try again later.',
	nothing: 'No positions in this period.',
	sumEigenbelege: 'Self-issued receipts',
	sumChain: 'Blockchain',
	sumPeriod: 'Period',
	sumPeriodValue: '{from} to {to}',
	sumPositions: 'Positions',
	sumNotOnIt: 'Not on the receipts (other kinds)',
	sumPriceChecks: 'Implausible amounts',
	priceChecksValue: '{count} purchase(s) valued at Aleph’s list price instead of the purchase row – please check against the transaction',
	sumTotal: 'Total',
	sumQuantity: 'Quantity {asset}',
	sumStatement: 'Statement {number}',
	reconciled: 'reconciled with the chain',
	derived: "derived from today's balance",
	byWallet: "checked against the wallet's balance",
	bySum: 'the bookings in the export summed',
	difference: ' (difference)',
	dlEigenbelege: 'Self-issued receipts (PDF/A, {n})',
	dlStatement: 'Statement {account} (PDF/A)',
	dlCsv: 'All movements (CSV)',
	dlZip: 'All files (ZIP, with the test-phase notice)'
};

export const TEXTS = { de, en };

/** @type {Lang} */
let current = 'de';

/** @returns {Lang} */
export function lang() {
	return current;
}

/** @param {Lang} l @param {boolean} [keep] remember the choice in this browser (only when the user picked it) */
export function setLang(l, keep = false) {
	current = l === 'en' ? 'en' : 'de';
	if (!keep) return;
	try {
		globalThis.localStorage?.setItem('lang', current);
	} catch {
		// private mode or blocked storage: the choice lasts until reload
	}
}

/** The language the address names (`?lang=de` or `?lang=en`), or null. @param {string} [search] the address's query */
export function urlLang(search = globalThis.location?.search ?? '') {
	const l = new URLSearchParams(search).get('lang');
	return l === 'de' || l === 'en' ? l : null;
}

/**
 * The address's language (each has its own address, for search engines and
 * for a link someone shares), else the reader's saved choice, else German.
 *
 * Not the browser's language: a crawler renders with an English browser, and
 * /ui/ turning English for it made the German address a copy of ?lang=en
 * (apps/web/seo.js). English readers arrive by ?lang=en, or switch once.
 *
 * @returns {Lang}
 */
export function detectLang() {
	const named = urlLang();
	if (named) return named;
	try {
		const saved = globalThis.localStorage?.getItem('lang');
		if (saved === 'de' || saved === 'en') return saved;
	} catch {
		// no storage
	}
	return 'de';
}

/**
 * @param {keyof typeof de} key
 * @param {Record<string, string | number>} [vars]
 */
export function t(key, vars = {}) {
	const s = TEXTS[current][key] ?? de[key] ?? key;
	return s.replace(/\{(\w+)\}/g, (_, k) => (k in vars ? String(vars[k]) : `{${k}}`));
}

/** Locale for numbers and dates. */
export function locale() {
	return current === 'en' ? 'en-GB' : 'de-DE';
}
