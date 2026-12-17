// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What each chain film says, per language, scene by scene. A film is these
// scenes in this order (record.mjs); the cards take `intro`, `problem` and
// `outro`, the browser scenes the rest. Change a line and the next recording
// speaks it anew (the narrator keeps lines by their words).
//
// The data on screen is real and public: the payer's address and its payments
// on the chain. The company on the receipt is made up (Wolkenfabrik Hosting
// GmbH); the films say so.

export const FILMS = {
	'filecoin-pay': {
		en: {
			intro: { sub: 'Receipts for Filecoin Onchain Cloud', say: 'Receipts for Filecoin Onchain Cloud.' },
			problem: {
				eyebrow: 'The gap',
				title: 'Paid on chain. No invoice.',
				sub: 'Public data from Filecoin mainnet; the company is made up.',
				say: 'A company stores its data on Filecoin. It paid USDFC into Filecoin Pay, and every rail settled with a storage provider. No one sends an invoice. In Germany, Austria and many EU countries, every expense needs a receipt. Without an invoice, the company makes its own: an Eigenbeleg.'
			},
			link: ['One link. Filecoin Pay is already chosen. No account.'],
			form: ["The payer's address, the month, the company's name."],
			create: ['The page reads the public data and computes everything here, in the browser.'],
			statement: ["A usage statement: what went in, and each settlement per rail and provider, in euros at the day's rate."],
			receipt: ["And the receipt for the month's consumption. The deposit is a prepayment, so it is not booked twice."],
			csv: ['PDF/A for the archive, CSV for the books.'],
			subscribe: ['Every month by e-mail? That is a paid subscription, for agents too.'],
			outro: { say: "Free in your browser. It's a pilot, and whether it fits your books, your tax adviser decides." }
		},
		de: {
			intro: { sub: 'Eigenbelege für Filecoin Onchain Cloud', say: 'Eigenbelege für Filecoin Onchain Cloud.' },
			problem: {
				eyebrow: 'Die Lücke',
				title: 'Bezahlt auf der Chain. Keine Rechnung.',
				sub: 'Öffentliche Daten aus dem Filecoin-Mainnet; die Firma ist erfunden.',
				say: 'Eine Firma speichert ihre Daten auf Filecoin. Sie hat USDFC in Filecoin Pay eingezahlt, und jede Rail hat mit einem Speicheranbieter abgerechnet. Eine Rechnung schickt niemand. In Deutschland, Österreich und vielen EU-Ländern braucht jede Ausgabe einen Beleg. Ohne Rechnung macht die Firma ihn selbst: einen Eigenbeleg.'
			},
			link: ['Ein Link. Filecoin Pay ist schon gewählt. Kein Konto.'],
			form: ['Die Adresse des Zahlers, der Monat, der Name der Firma.'],
			create: ['Die Seite liest die öffentlichen Daten und rechnet alles hier, im Browser.'],
			statement: ['Ein Verbrauchsauszug: was eingezahlt wurde und jede Abrechnung je Rail und Anbieter, in Euro zum Tageskurs.'],
			receipt: ['Dazu der Eigenbeleg für den Verbrauch des Monats. Die Einzahlung ist eine Vorauszahlung und wird nicht doppelt gebucht.'],
			csv: ['PDF/A fürs Archiv, CSV für die Buchhaltung.'],
			subscribe: ['Jeden Monat per E-Mail? Das ist ein bezahltes Abo, auch für Agenten.'],
			outro: { say: 'Kostenlos im Browser. Noch im Pilotbetrieb, und ob es zu Ihrer Buchhaltung passt, entscheidet Ihre Steuerberatung.' }
		}
	}
};
