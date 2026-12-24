/**
 * `lib/send-abroad/prices.ts`: the desk's two prices for each coin, and every
 * sum made with them, down to one stroop. Nothing here asks a network.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

const { COINS, COINS_FOR_SALE, DESK_PRICES, HELD_PER_ENTRY, LEAST_XLM_FOR_SALE, LEFT_FOR_FEES, costOf, deskCost, deskOffers, deskPrice, flip, mostToPay, offersMeet, priceRoute, routeOf, sameFraction } =
  await import('../lib/send-abroad/prices.ts');

const big = BigInt;
const XLM = big(10_000_000);
const MIDDLE = { sunny: 2, snowy: 5 };

test('each coin has a middle price and a gap of 2% around it, written as fractions the network takes', () => {
  assert.deepEqual([...COINS], ['sunny', 'snowy']);
  for (const coin of COINS) {
    const { sells, buys } = DESK_PRICES[coin];
    assert.equal(sameFraction(sells, { n: MIDDLE[coin] * 101, d: 100 }), true, `${coin} is sold 1% above`);
    assert.equal(sameFraction(buys, { n: MIDDLE[coin] * 99, d: 100 }), true, `${coin} is bought back 1% below`);
    // The network keeps a price in two numbers of 32 bits.
    for (const part of [sells.n, sells.d, buys.n, buys.d]) assert.equal(Number.isInteger(part) && part > 0 && part < 2 ** 31, true);
  }
});

test('the desk’s own offers never meet, and would without a gap', () => {
  for (const forSale of [LEAST_XLM_FOR_SALE, big(1000) * XLM, big(1000) * XLM + big(1)]) {
    const offers = deskOffers(forSale);
    assert.equal(offers.length, 4);
    for (const a of offers) for (const b of offers) assert.equal(offersMeet(a, b), false, `${a.sells} for ${a.buys} and ${b.sells} for ${b.buys}`);
  }
  const ask = { sells: 'sunny', buys: 'xlm', price: { n: 2, d: 1 } };
  const bid = (price) => ({ sells: 'xlm', buys: 'sunny', price: flip(price) });
  assert.equal(offersMeet(ask, bid({ n: 2, d: 1 })), true, 'the same price on both sides meets');
  assert.equal(offersMeet(ask, bid({ n: 201, d: 100 })), true, 'giving more than it asks meets');
  assert.equal(offersMeet(ask, bid({ n: 199, d: 100 })), false);
  assert.equal(offersMeet(ask, { ...ask, price: { n: 1, d: 100 } }), false, 'two offers of the same kind never meet');
  assert.equal(offersMeet(ask, { sells: 'xlm', buys: 'snowy', price: { n: 1, d: 100 } }), false, 'nor do offers for different coins');
});

test('the test XLM set aside is split between the two coins, and none of it is lost', () => {
  const total = big(1001) * XLM + big(1);
  const [sunny, forSunny, snowy, forSnowy] = deskOffers(total);
  assert.deepEqual([sunny.sells, sunny.buys, snowy.sells, snowy.buys], ['sunny', 'xlm', 'snowy', 'xlm']);
  assert.deepEqual([forSunny.sells, forSunny.buys, forSnowy.sells, forSnowy.buys], ['xlm', 'sunny', 'xlm', 'snowy']);
  assert.deepEqual([sunny.stroops, snowy.stroops], [COINS_FOR_SALE, COINS_FOR_SALE]);
  assert.equal(forSunny.stroops + forSnowy.stroops, total);
  assert.equal(forSnowy.stroops - forSunny.stroops, big(1));
});

test('a cost is rounded up, and only when there is something to round', () => {
  const half = { n: 1, d: 2 };
  assert.deepEqual([big(0), big(1), big(2), big(3), big(4)].map((stroops) => costOf(stroops, half)), [big(0), big(1), big(1), big(2), big(2)]);
  assert.equal(costOf(big(1), { n: 101, d: 20 }), big(6));
  assert.equal(costOf(big(20), { n: 101, d: 20 }), big(101));
  // Far past what a decimal number in a page can hold.
  assert.equal(costOf(big('9007199254740993'), { n: 1, d: 1 }), big('9007199254740993'));
});

test('the limit is the price and 1% more, rounded up to a whole stroop', () => {
  assert.deepEqual([big(1), big(99), big(100), big(101), big(10_000)].map(mostToPay), [big(2), big(100), big(101), big(103), big(10_100)]);
});

test('two coins meet in test XLM; the same currency goes straight', () => {
  assert.deepEqual(routeOf('sunny', 'snowy'), ['sunny', 'xlm', 'snowy']);
  assert.deepEqual(routeOf('xlm', 'snowy'), ['xlm', 'snowy']);
  assert.deepEqual(routeOf('sunny', 'xlm'), ['sunny', 'xlm']);
  assert.deepEqual(routeOf('snowy', 'snowy'), ['snowy']);
  assert.throws(() => deskPrice('sunny', 'snowy'), RangeError);
  assert.throws(() => deskPrice('xlm', 'xlm'), RangeError);
});

test('the sums of an ordinary payment, worked out by hand', () => {
  const ten = big(10) * XLM;
  const stops = (payWith, receive) => priceRoute(payWith, receive, ten).map(({ currency, stroops }) => [currency, stroops]);
  // 10 snowy coins at 5.05 are 50.5 test XLM; at 1.98 those take 25.505050505... sunny coins.
  assert.deepEqual(stops('sunny', 'snowy'), [['sunny', big(255_050_506)], ['xlm', big(505_000_000)], ['snowy', ten]]);
  // 10 sunny coins at 2.02 are 20.2 test XLM; at 4.95 those take 4.080808... snowy coins.
  assert.deepEqual(stops('snowy', 'sunny'), [['snowy', big(40_808_081)], ['xlm', big(202_000_000)], ['sunny', ten]]);
  assert.deepEqual(stops('xlm', 'snowy'), [['xlm', big(505_000_000)], ['snowy', ten]]);
  assert.deepEqual(stops('sunny', 'xlm'), [['sunny', big(50_505_051)], ['xlm', ten]]);
  assert.deepEqual(stops('xlm', 'xlm'), [['xlm', ten]]);
});

test('every stop is the least that covers the next one', () => {
  const currencies = ['xlm', ...COINS];
  let seed = 20_261_224;
  const next = () => (seed = (seed * 48_271) % 2_147_483_647);
  for (let round = 0; round < 400; round += 1) {
    const [payWith, receive] = [currencies[next() % 3], currencies[next() % 3]];
    const stops = priceRoute(payWith, receive, big(1 + (next() % (round < 200 ? 200 : 2_000_000_000))));
    for (let at = 0; at + 1 < stops.length; at += 1) {
      const { n, d } = deskPrice(stops[at + 1].currency, stops[at].currency);
      const covers = (pays) => pays * big(d) >= stops[at + 1].stroops * big(n);
      assert.equal(covers(stops[at].stroops), true);
      assert.equal(covers(stops[at].stroops - big(1)), false, 'one stroop less would not');
    }
  }
});

test('what a desk needs free: what it offers, half a test XLM for each of four offers, and one for fees', () => {
  assert.equal(HELD_PER_ENTRY, big(5_000_000));
  assert.deepEqual(deskCost(big(1000) * XLM), { forSale: big(1000) * XLM, held: big(2) * XLM, fees: LEFT_FOR_FEES, total: big(1003) * XLM });
});
