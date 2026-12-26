// SPDX-License-Identifier: AGPL-3.0-or-later
// Made-up invoices as the API issues them for a paid request (#124), written
// as files so that the reference validators can read them: CI checks every
// XML with the KoSIT validator against EN 16931 and every PDF with veraPDF as
// PDF/A-3b (.github/workflows/test.yml). Every name, address, tax number and
// transaction hash here is made up.
//
//   node scripts/invoice-samples.js [out/invoices]

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { fixedRates } from '@le-space/eigenbeleg';
import { createInvoices, createInvoiceStore, sellerFromEnv } from '../apps/api/src/invoices.js';

const out = process.argv[2] ?? 'out/invoices';
const { seller, problems } = sellerFromEnv({
	INVOICE_SELLER_NAME: 'Beispiel Belege UG (haftungsbeschränkt)',
	INVOICE_SELLER_STREET: 'Beispielweg 2',
	INVOICE_SELLER_POSTCODE: '54321',
	INVOICE_SELLER_CITY: 'Musterhausen',
	INVOICE_SELLER_COUNTRY: 'DE',
	INVOICE_SELLER_VAT_ID: 'DE123456789',
	INVOICE_SELLER_REGISTER: 'Amtsgericht Musterhausen, HRB 12345',
	INVOICE_SELLER_DIRECTORS: 'Erika Beispiel',
	INVOICE_SELLER_EMAIL: 'rechnung@beispiel-belege.example'
});
if (!seller) throw new Error(problems.join('; '));

const payer = { name: 'Wolkenfabrik Hosting GmbH', address: 'Musterstraße 1, 12345 Musterstadt' };
const service = (/** @type {string} */ chain) => ({
	title: 'Eigenbelege und Kontoauszug',
	details: [`Kette: ${chain} (mainnet)`, 'Zeitraum: 01.11.2026 – 30.11.2026', '2 Adressen']
});
/** One per kind of network, the smallest price (0.00 EUR), a buyer abroad, the English page. */
const SAMPLES = [
	{ network: 'near:mainnet', amount: '105000', payer, service: service('NEAR'), transaction: '8mQzKp4vXw2dT7sYh3nB6cRf9jL1aG5eUoZiNtVqWxyA' },
	{ network: 'eip155:8453', amount: '5000', payer, service: service('Base'), transaction: `0x${'ab12'.repeat(16)}` },
	{ network: 'eip155:1', amount: '1100000', payer, service: service('Ethereum'), transaction: `0x${'cd34'.repeat(16)}` },
	{ network: 'eip155:314', amount: '105000000000000000', payer, service: service('Filecoin'), transaction: `0x${'ef56'.repeat(16)}` },
	{ network: 'hedera:mainnet', amount: '1200000', payer, service: service('Hedera'), transaction: '0.0.123456@1798329600.000000001' },
	{
		network: 'near:mainnet',
		amount: '12000000',
		payer: { name: 'Nuage Exemple SARL', address: '1 rue de l\'Exemple, 75001 Paris' },
		country: 'FR',
		language: /** @type {const} */ ('en'),
		service: { title: 'Account statement, subscription', details: ['Chain: NEAR (mainnet)', '12 months in advance', '1 address'] },
		transaction: '3fHkTq8sVb1yNc6wRz4mJd9xLp2aGe7uUoZiBtCqWnyE'
	}
];

const dir = await mkdtemp(join(tmpdir(), 'eigenbeleg-invoice-samples-'));
try {
	const invoices = createInvoices({
		store: createInvoiceStore({ dir, key: 'a made-up key for samples' }),
		seller,
		rates: fixedRates({ USDC: '0.8512', USDFC: '0.86' }),
		now: () => new Date('2026-12-27T10:00:00Z')
	});
	await mkdir(out, { recursive: true });
	for (const { transaction, ...sample } of SAMPLES) {
		const draft = await invoices.draft({ ...sample, kept: {} });
		if (!draft) throw new Error(`no invoice for a payment on ${sample.network}`);
		const invoice = await invoices.issue(draft, transaction);
		await writeFile(join(out, `${invoice.number}.pdf`), invoice.pdf);
		await writeFile(join(out, `${invoice.number}.xml`), invoice.xml);
		console.log(`${invoice.number}  ${sample.network}  ${invoice.eur.gross} cents gross`);
	}
} finally {
	await rm(dir, { recursive: true, force: true });
}
