// SPDX-License-Identifier: AGPL-3.0-or-later
// What the field for the own addresses shows while it is empty: an example in the chosen chain's own
// address format, so that nobody reads a NEAR account name as what Filecoin Pay or Bitcoin asks for.
//
// Every example is made up and says so: the word "example" spelled in the format's own letters, or a
// repeating pattern. Where the format carries a checksum (bech32, Filecoin's base32) the example does
// not pass it, so it is no address at all; where it carries none (0x…, Solana, a Hedera account id) it is
// a pattern nobody is known to hold. Never an address from an explorer, never a burn or system address.

/** The word in the format's letters, cut to the length the format has. @param {number} length @param {string} [word] */
const spelled = (length, word = 'example') => word.repeat(Math.ceil(length / word.length)).slice(0, length);

/** An EVM address: 0x and 40 hex digits, in a pattern. */
const EVM = `0x${'1234abcd'.repeat(5)}`;
/** A Cosmos account: the chain's prefix, "1" and 38 letters. @param {string} prefix */
const cosmos = (prefix) => `${prefix}1${spelled(38)}`;
/** Filecoin's f410f…, the same account as a 0x… address in Filecoin's own spelling. */
const F410 = `f410f${spelled(39)}`;

/**
 * Per chain (the building block's id, the chain select's value) the example, one address per line as the
 * field takes them; where a network writes its addresses differently, by network, with `default` for the rest.
 *
 * @type {Record<string, string | { default: string, [network: string]: string }>}
 */
export const ADDRESS_EXAMPLES = {
	near: { default: 'wolkenfabrik.near', testnet: 'wolkenfabrik.testnet' },
	akash: cosmos('akash'),
	nyx: cosmos('n'),
	// f1… (a wallet's own key) or f410f… (an Ethereum-style account).
	filecoin: `f1${spelled(39)}\n${F410}`,
	// The payer's address, in either spelling the form takes.
	'filecoin-pay': `${EVM}\n${F410}`,
	aleph: EVM,
	ethereum: EVM,
	base: EVM,
	bitcoin: `bc1q${spelled(38)}`,
	doichain: `dc1q${spelled(38)}`,
	// An account id far above the ones the network has given out.
	hedera: '0.0.999999999',
	// Base58 has no "l": the word with a 1.
	solana: spelled(44, 'Examp1e'),
	monero: `4${spelled(94, 'Examp1e')}`
};

/**
 * The example for a chain and network; nothing for a chain without one (the field then shows no example,
 * rather than another chain's).
 *
 * @param {string} chain
 * @param {string} [network]
 */
export function addressExample(chain, network = '') {
	if (!Object.hasOwn(ADDRESS_EXAMPLES, chain)) return '';
	const example = ADDRESS_EXAMPLES[chain];
	if (typeof example === 'string') return example;
	return Object.hasOwn(example, network) ? example[network] : example.default;
}
