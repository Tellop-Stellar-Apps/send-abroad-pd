/**
 * The exchange desk's prices, and every sum made with them. Amounts are whole
 * stroops (`bigint`) and prices are whole fractions, as on the network, so
 * nothing is ever rounded by accident.
 *
 * The desk trades each coin for test XLM at two prices: it sells a coin a
 * little above the middle price and buys it back a little below.
 *
 *     one sunny coin   middle 2 test XLM   sold for 2.02   bought back for 1.98
 *     one snowy coin   middle 5 test XLM   sold for 5.05   bought back for 4.95
 *
 * The gap between the two is 2% of the middle price. Without a gap the desk's
 * own offers would meet each other, and the network refuses that.
 *
 * To change the prices, change {@link DESK_PRICES}. A desk that is open keeps
 * its old offers until it is closed and opened again.
 */

import { STROOPS_PER_UNIT } from '../stellar/network.ts';

/** The two invented currencies. */
export const COINS = Object.freeze(['sunny', 'snowy'] as const);
export type Coin = (typeof COINS)[number];
export type Currency = 'xlm' | Coin;

/** A price as a whole fraction, `n / d`. The network takes no other kind. */
export type Fraction = { readonly n: number; readonly d: number };

/** What the desk asks for one coin, and what it gives for one, in test XLM. */
export const DESK_PRICES: Readonly<Record<Coin, { readonly sells: Fraction; readonly buys: Fraction }>> = Object.freeze({
  sunny: { sells: { n: 101, d: 50 }, buys: { n: 99, d: 50 } },
  snowy: { sells: { n: 101, d: 20 }, buys: { n: 99, d: 20 } },
});

/**
 * How many of each coin the desk offers. The desk's wallet makes both coins, so
 * it needs to hold none of them. The test XLM it offers it must really have.
 */
export const COINS_FOR_SALE = BigInt(1_000_000) * STROOPS_PER_UNIT;

/** The least test XLM a desk opens with, for its two coins together. */
export const LEAST_XLM_FOR_SALE = BigInt(10) * STROOPS_PER_UNIT;

/** The most a payment may cost: what the network says it costs now, and 1% more. */
export const LIMIT: Fraction = Object.freeze({ n: 101, d: 100 });

/** One of the desk's offers. `price` is how much of `buys` it asks for one of `sells`. */
export type Offer = { readonly sells: Currency; readonly buys: Currency; readonly stroops: bigint; readonly price: Fraction };

export function flip({ n, d }: Fraction): Fraction {
  return { n: d, d: n };
}

export function sameFraction(a: Fraction, b: Fraction): boolean {
  return BigInt(a.n) * BigInt(b.d) === BigInt(b.n) * BigInt(a.d);
}

/** What `stroops` cost at `price`, rounded up to a whole stroop, as the network rounds for an exact amount received. */
export function costOf(stroops: bigint, price: Fraction): bigint {
  const d = BigInt(price.d);
  return (stroops * BigInt(price.n) + d - BigInt(1)) / d;
}

/** What the desk asks, in `buys`, for one of `sells`. One of the two is always test XLM. */
export function deskPrice(sells: Currency, buys: Currency): Fraction {
  if (sells !== 'xlm' && buys === 'xlm') return DESK_PRICES[sells].sells;
  if (sells === 'xlm' && buys !== 'xlm') return flip(DESK_PRICES[buys].buys);
  throw new RangeError('the desk trades a coin for test XLM, or test XLM for a coin');
}

/** The four offers of a desk that sets `xlmForSale` stroops of test XLM aside, half of it to buy back each coin. */
export function deskOffers(xlmForSale: bigint): readonly Offer[] {
  const half = xlmForSale / BigInt(2);
  const aside: Record<Coin, bigint> = { sunny: half, snowy: xlmForSale - half };
  return COINS.flatMap((coin): Offer[] => [
    { sells: coin, buys: 'xlm', stroops: COINS_FOR_SALE, price: deskPrice(coin, 'xlm') },
    { sells: 'xlm', buys: coin, stroops: aside[coin], price: deskPrice('xlm', coin) },
  ]);
}

/** Whether two offers would trade with each other: they face each other, and neither asks more than the other gives. */
export function offersMeet(a: Pick<Offer, 'sells' | 'buys' | 'price'>, b: Pick<Offer, 'sells' | 'buys' | 'price'>): boolean {
  if (a.sells !== b.buys || a.buys !== b.sells) return false;
  return BigInt(a.price.n) * BigInt(b.price.n) <= BigInt(a.price.d) * BigInt(b.price.d);
}

/** One stop of a payment's way: this much of this currency. */
export type Stop = { readonly currency: Currency; readonly stroops: bigint };

/** The way from one currency to another through the desk. Two coins meet in test XLM: the desk does not trade them for each other. */
export function routeOf(payWith: Currency, receive: Currency): readonly Currency[] {
  if (payWith === receive) return [payWith];
  return payWith === 'xlm' || receive === 'xlm' ? [payWith, receive] : [payWith, 'xlm', receive];
}

/**
 * The stops of a payment at the desk's prices, the payer's first. It is worked
 * out backwards from the exact amount that arrives, rounding up at each stop.
 * It asks nobody, so the page can also use it for its example.
 */
export function priceRoute(payWith: Currency, receive: Currency, stroops: bigint): readonly Stop[] {
  const [last, ...before] = [...routeOf(payWith, receive)].reverse();
  const stops: Stop[] = [{ currency: last, stroops }];
  for (const currency of before) {
    const [next] = stops;
    stops.unshift({ currency, stroops: costOf(next.stroops, deskPrice(next.currency, currency)) });
  }
  return stops;
}

/** The most that may leave the payer's wallet when a payment costs `pays` now, rounded up to a whole stroop. */
export function mostToPay(pays: bigint): bigint {
  return costOf(pays, LIMIT);
}

/** The network keeps this much of a wallet's test XLM aside for each offer it has open and each currency it agreed to hold. */
export const HELD_PER_ENTRY = STROOPS_PER_UNIT / BigInt(2);

/** The most the network may charge for one step of a change (`change.ts`). It normally charges a hundredth of it. */
export const STEP_FEE_MOST = BigInt(10_000);

/** What a desk keeps free of its offers, so that it can pay the network for closing again. */
export const LEFT_FOR_FEES = STROOPS_PER_UNIT;

export type DeskCost = { readonly forSale: bigint; readonly held: bigint; readonly fees: bigint; readonly total: bigint };

/**
 * What a wallet needs free to open a desk. All of it stays in the wallet:
 * `forSale` until somebody sells coins back, `held` until the desk closes, and
 * `fees` is the little that opening and closing may cost.
 */
export function deskCost(xlmForSale: bigint): DeskCost {
  const held = HELD_PER_ENTRY * BigInt(deskOffers(xlmForSale).length);
  return { forSale: xlmForSale, held, fees: LEFT_FOR_FEES, total: xlmForSale + held + LEFT_FOR_FEES };
}
