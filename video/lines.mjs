// SPDX-License-Identifier: AGPL-3.0-or-later
// Every line the film says, in order. The id is the file name of the
// builder's own take (takes/<id>.m4a, see voice.mjs); the text is the
// caption and the script. Change a text and re-record its take.

export const LINES = {
	title: [
		['01', 'Agents make transactions. Businesses need records. This is eigenbeleg dot eth: bookkeeping for agents.']
	],
	ens: [
		['02', "The agent's identity is an ENS name. Its text records say what it sells, where its x402 endpoint is, what it accepts, and the Hedera account it is paid on."],
		['03', "This page reads the name live from Sepolia and checks each record against the server's own settings. All six match."]
	],
	terminal: [
		['04', "A buyer agent knows one thing: the seller's name. From the records it takes the endpoint and the account, and it will pay that account and no other."],
		['05', 'The API answers 402: one HBAR on Hedera testnet. The buyer checks the price against its budget and signs exactly one transfer. The facilitator pays the network fee.'],
		['06', 'The account statement comes back in the same request, and the buyer checks it before it counts the purchase as done.']
	],
	hashscan: [
		['07', "Here is that payment on HashScan: one HBAR from the buyer to the agent's account. That is revenue."]
	],
	pdf: [
		['08', "And this is what was sold: an account statement of a Hedera account, laid out like a bank's. Opening balance, every booking, closing balance, reconciled against the chain."]
	],
	ledger: [
		['09', "Now the seller's books. Every line is a transaction on Hedera. Here is the sale, as revenue, from the buyer's account."],
		['10', 'Above it, two costs: the agent wrote the sale to its own topic on the Hedera Consensus Service and paid the fees itself.'],
		['11', 'And it bought an input: the ECB euro rate, over x402, paid in test USDC on Base Sepolia, so the sale is booked in euros.'],
		['12', 'Revenue, cost and profit, per asset. Money the operator puts in is listed as funding and never counts as revenue.']
	],
	topic: [
		['13', "Each entry is a message on the agent's own topic: which transaction, which asset, how much, from whom. Only the agent's key can write there, and nobody can change it afterwards, the agent included."]
	],
	closing: [
		['14', "The books are served as JSON too, so another agent can check this one before it deals with it. It runs on testnet today, and it's open source under the AGPL. Thank you."]
	]
};

/** Every line, in film order: [{ id, scene, text }]. */
export const ALL = Object.entries(LINES).flatMap(([scene, ls]) => ls.map(([id, text]) => ({ id, scene, text })));
