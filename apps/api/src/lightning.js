// SPDX-License-Identifier: AGPL-3.0-or-later
// Payment in Bitcoin over Lightning in this API: @le-space/pay/x402's step (how an invoice is tied to a request,
// checked and redeemed is written there), with what is this API's own:
//
//   - a GET that only asks a document's price (app.js, res.locals.priceOnly) gets no invoice: it stands for
//     another request than the one it is
//   - a payment that holds is delivered (res.locals.paidOnchain): what was paid is not answered with "nothing to do"
//
// Built, and switched off: only with LN_INVOICE_URL, LN_INVOICE_PASSWORD and LN_PAYTO, never in a production build
// (release.js, checkLightning). What is kept, in PAYMENTS_DIR/lnbtc, is one small file per payment, without preimage,
// invoice, body or payer.

/** @typedef {import('@le-space/pay/x402').LightningRecord} LightningRecord */

import { createLightning as createStep } from '@le-space/pay/x402';

export { BOUND_HEADERS, IN_USE, NODE_RETRY_SECONDS, REDEEM_SECONDS, createLightningStore, memoryLightningStore } from '@le-space/pay/x402';

/** @param {Omit<Parameters<typeof createStep>[0], 'priceOnly' | 'onPaid'>} o */
export const createLightning = (o) =>
	createStep({
		...o,
		priceOnly: (_req, res) => Boolean(res.locals?.priceOnly),
		onPaid: (_req, res) => {
			if (res.locals) res.locals.paidOnchain = true;
		}
	});
