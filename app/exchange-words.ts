/**
 * Words for the three currencies, and for everything that can stand in the way
 * of a payment or of the desk (`EXCHANGE_REFUSALS` in `lib/stellar/exchange.ts`).
 *
 * The keys are written out one by one, as in `stellar-problems.ts`, so that a
 * check that looks for them in the code finds every one.
 */

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import type { Currency } from '../lib/send-abroad/prices.ts';
import type { ChangeRefused } from '../lib/stellar/change.ts';
import { refusalOf } from '../lib/stellar/exchange.ts';
import type { ExchangeRefusal } from '../lib/stellar/exchange.ts';
import { STROOPS_PER_UNIT } from '../lib/stellar/network.ts';

const CURRENCY_KEYS: Readonly<Record<Currency, string>> = Object.freeze({
  xlm: 'abroad.xlm',
  sunny: 'abroad.sunny',
  snowy: 'abroad.snowy',
});
const ONE_KEYS: Readonly<Record<Currency, string>> = Object.freeze({
  xlm: 'abroad.xlm',
  sunny: 'abroad.sunnyOne',
  snowy: 'abroad.snowyOne',
});

/** A currency's name, to stand after an amount: "1 snowy coin", "10 snowy coins". Without an amount it is the plural. */
export function currencyWords(currency: Currency, locale: Locale, stroops?: bigint): string {
  return t((stroops === STROOPS_PER_UNIT ? ONE_KEYS : CURRENCY_KEYS)[currency], locale);
}

/** The message key for each refusal. `{pays}` and `{gets}` in its words are the names of the two currencies. */
export const REFUSAL_KEYS: Readonly<Record<ExchangeRefusal, string>> = Object.freeze({
  'desk-closed': 'abroad.refusedDeskClosed',
  'desk-too-little': 'abroad.refusedDeskTooLittle',
  'desk-changed': 'abroad.refusedDeskChanged',
  'no-route': 'abroad.refusedNoRoute',
  'same-wallet': 'abroad.refusedSameWallet',
  'receiver-missing': 'abroad.refusedReceiverMissing',
  'receiver-no-trust': 'abroad.refusedReceiverNoTrust',
  'receiver-full': 'abroad.refusedReceiverFull',
  'sender-no-trust': 'abroad.refusedSenderNoTrust',
  'not-enough': 'abroad.refusedNotEnough',
  'price-moved': 'abroad.refusedPriceMoved',
  'own-offers': 'abroad.refusedOwnOffers',
  'already-accepted': 'abroad.refusedAlreadyAccepted',
  'desk-makes-them': 'abroad.refusedDeskMakesThem',
  'desk-missing': 'abroad.refusedDeskMissing',
  'no-room': 'abroad.refusedNoRoom',
  'too-little-for-sale': 'abroad.refusedTooLittleForSale',
  'desk-already-open': 'abroad.refusedDeskAlreadyOpen',
  'not-enough-to-open': 'abroad.refusedNotEnoughToOpen',
  'already-closed': 'abroad.refusedAlreadyClosed',
  'offers-changed': 'abroad.refusedOffersChanged',
});

/** The two currencies of the payment that the words are about. */
export type About = { readonly payWith: Currency; readonly receive: Currency };

/** Why it cannot be done, in `locale`. */
export function refusalWords(refusal: ExchangeRefusal, about: About, locale: Locale): string {
  return t(REFUSAL_KEYS[refusal], locale, { pays: currencyWords(about.payWith, locale), gets: currencyWords(about.receive, locale) });
}

/** The words for a change that did not go through, or `undefined` for the kit's words for its reason. Made for `useChange`. */
export function changeWords(end: ChangeRefused, about: About, locale: Locale): string | undefined {
  const refusal = refusalOf(end);
  return refusal === null ? undefined : refusalWords(refusal, about, locale);
}
