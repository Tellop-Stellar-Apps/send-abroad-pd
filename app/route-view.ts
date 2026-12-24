/**
 * What the route on the page shows: its stops with their amounts, the price of
 * one, and the most that may leave the wallet. Amounts are whole stroops; how
 * they are written for a reader is here too. Pure, so a check can run it.
 */

import { formatDecimal } from '../lib/format.js';
import type { Locale } from '../lib/i18n/index.js';
import { mostToPay, priceRoute, routeOf } from '../lib/send-abroad/prices.ts';
import type { Currency } from '../lib/send-abroad/prices.ts';
import type { Quote } from '../lib/stellar/exchange.ts';
import { STROOPS_PER_UNIT, formatTestMoney } from '../lib/stellar/network.ts';

import { currencyWords } from './exchange-words.ts';

export type RouteStop = { readonly currency: Currency; readonly stroops: bigint | null };

export type RouteView = {
  /** `example`: the app's fixed prices. `now`: what the network asks. `asking` and `none` have no price. */
  readonly kind: 'example' | 'now' | 'asking' | 'none';
  /** The payer's currency first, the receiver's last: at least two, also when both are the same. */
  readonly stops: readonly RouteStop[];
  readonly price: { readonly one: bigint; readonly most: bigint } | null;
  /** Somebody else sells cheaper than the desk. */
  readonly cheaper: boolean;
};

/** A payment that is not exchanged has one stop: it leaves and arrives as the same amount. */
const bothEnds = (stops: readonly RouteStop[]) => (stops.length === 1 ? [stops[0], stops[0]] : stops);

/** What one of `receive` costs in `payWith` at the desk's prices. */
const oneAtDesk = (payWith: Currency, receive: Currency) => priceRoute(payWith, receive, STROOPS_PER_UNIT)[0].stroops;

/** The route at the app's fixed prices. It asks nobody. */
export function exampleRoute(payWith: Currency, receive: Currency, stroops: bigint): RouteView {
  const stops = priceRoute(payWith, receive, stroops);
  const [{ stroops: pays }] = stops;
  const most = payWith === receive ? pays : mostToPay(pays);
  return { kind: 'example', stops: bothEnds(stops), price: { one: oneAtDesk(payWith, receive), most }, cheaper: false };
}

/** The route at the price the network gave. */
export function quotedRoute(quote: Quote): RouteView {
  const one = quote.cheaper ? (quote.pays * STROOPS_PER_UNIT) / quote.receives : oneAtDesk(quote.payWith, quote.receive);
  return { kind: 'now', stops: bothEnds(quote.stops), price: { one, most: quote.most }, cheaper: quote.cheaper };
}

/** The route while there is no price: only the amount that should arrive is known, if any. */
export function unpricedRoute(kind: 'asking' | 'none', payWith: Currency, receive: Currency, stroops: bigint | null): RouteView {
  const way = routeOf(payWith, receive);
  const stops = bothEnds(way.map((currency) => ({ currency, stroops: null })));
  return { kind, stops: stops.map((stop, at) => (at === stops.length - 1 ? { ...stop, stroops } : stop)), price: null, cheaper: false };
}

/** Every digit of an amount. */
export const exactly = (stroops: bigint, locale: Locale): string => formatDecimal(formatTestMoney(stroops), locale);

/** An amount and its currency: "10 snowy coins". */
export const amountWords = (stroops: bigint, currency: Currency, locale: Locale): string => `${exactly(stroops, locale)} ${currencyWords(currency, locale, stroops)}`;

const HUNDREDTH = STROOPS_PER_UNIT / BigInt(100);
const TEN_THOUSANDTH = STROOPS_PER_UNIT / BigInt(10_000);

/** What a payment costs, short enough to read: two decimals, never less than it really is. Less than one coin keeps every digit. */
export function readable(stroops: bigint): bigint {
  return stroops < STROOPS_PER_UNIT ? stroops : ((stroops + HUNDREDTH - BigInt(1)) / HUNDREDTH) * HUNDREDTH;
}

/** The price of one, to the nearest fourth decimal. */
export function readablePrice(stroops: bigint): bigint {
  return ((stroops + TEN_THOUSANDTH / BigInt(2)) / TEN_THOUSANDTH) * TEN_THOUSANDTH;
}
