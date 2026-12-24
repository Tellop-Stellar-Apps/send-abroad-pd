/**
 * `lib/stellar/exchange.ts`: the desk opens and closes, a wallet agrees to hold
 * the two coins, a price is asked, and a payment is sent.
 *
 * Nothing reaches a network. Changes run on the stand-in of
 * `tests/fixtures/press/`, whose wallet really signs them; what they do is then
 * carried out by `tests/fixtures/exchange/world.mjs`, which keeps the network's
 * own rules and throws when the network would have refused the change.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { DESK, ME, NATIVE, YOU, fourOffers, offerRecord, paymentRecord, snowyOf, stroops, sunnyOf, wholePrices, world, written } from './fixtures/exchange/world.mjs';
import { browser, standInNetwork } from './fixtures/press/page.mjs';
import { CONTRACT_ID, horizonNotFound, readBack, testAccount } from './fixtures/stellar/fake-network.mjs';

const { MESSAGES } = await import('../lib/i18n/index.js');
const { DESK_PRICES, deskCost, offersMeet } = await import('../lib/send-abroad/prices.ts');
const exchange = await import('../lib/stellar/exchange.ts');
const { EXCHANGE_REFUSALS, PAYMENTS_SHOWN, acceptCurrencies, checkReceiver, closeDesk, openDesk, quote, readDesk, readPayment, readPayments, readWallet, refusalOf, send } = exchange;
const { REFUSAL_KEYS, changeWords, currencyWords, refusalWords } = await import('../app/exchange-words.ts');

const ONE = BigInt(1);
const SUNNY = sunnyOf(DESK);
const SNOWY = snowyOf(DESK);
const OUTSIDER = testAccount(4).publicKey();
/** The four offers of a desk that is this check's own wallet. */
const mine = () => fourOffers(ME);
const rich = () => ({ [ME]: { [NATIVE]: '10000', [SUNNY]: '1000', [SNOWY]: '1000' }, [YOU]: { [NATIVE]: '10', [SUNNY]: '0', [SNOWY]: '0' }, [DESK]: { [NATIVE]: '5000' } });
const open = (changes = {}) => world({ wallets: rich(), offers: fourOffers(), ...changes });

/**
 * Runs `check` on a stand-in network that answers from `place`. `signed` are the
 * changes the wallet was shown, and `asked` the questions the network got.
 */
async function on(place, check, answer = (url, state) => place.read(url, state)) {
  const asked = [];
  const network = standInNetwork(
    () => {
      throw new Error('this app asks no contract');
    },
    undefined,
    (url, state) => {
      asked.push(url);
      return answer(url, state);
    },
  );
  const signed = [];
  const { sign } = globalThis.standInVarial;
  globalThis.standInVarial.sign = (change) => {
    signed.push(wholePrices(readBack(change)));
    return sign(change);
  };
  try {
    browser().openTab();
    const result = await check({ state: network.state, land: network.land, signed, asked });
    place.settle(network.state);
    assert.deepEqual(network.state.unanswered, []);
    return result;
  } finally {
    network.restore();
  }
}

/** The change is stopped with this name, and the wallet is never asked. */
async function stops(place, change, refusal, answer) {
  await on(
    place,
    async ({ state }) => {
      const end = await change();
      assert.deepEqual({ ok: end.ok, refusal: end.refusal, hash: end.hash }, { ok: false, refusal, hash: null });
      assert.equal(state.approvals, 0);
    },
    answer,
  );
}

const ask = (payWith, receive, amount, desk = DESK) => ({ desk, payWith, receive, stroops: stroops(amount) });
const pay = (payWith, receive, amount, most, changes = {}) => ({ ...ask(payWith, receive, amount), from: ME, to: YOU, most: stroops(most), ...changes });

/* The desk */

test('the desk opens with four offers in one approval, and the network takes them all', async () => {
  const place = world({ wallets: { [ME]: { [NATIVE]: '2000' } } });
  await on(place, async ({ signed }) => {
    assert.equal((await openDesk(ME, stroops('1000'))).ok, true);
    assert.equal(signed.length, 1);
    const [{ operations, fee }] = signed;
    assert.deepEqual(operations.map(({ type, amount, fraction, offerId }) => [type, amount, fraction, offerId]), [
      ['manageSellOffer', '1000000.0000000', [101, 50], '0'],
      ['manageSellOffer', '500.0000000', [50, 99], '0'],
      ['manageSellOffer', '1000000.0000000', [101, 20], '0'],
      ['manageSellOffer', '500.0000000', [20, 99], '0'],
    ]);
    assert.equal(fee, '40000', 'the most it may cost is counted in what the desk must keep');
    // Read back from the bytes the wallet signed, no two of them would trade with each other.
    const made = operations.map(({ selling, buying, fraction: [n, d] }) => ({ sells: selling.toString(), buys: buying.toString(), price: { n, d } }));
    for (const a of made) for (const b of made) assert.equal(offersMeet(a, b), false);
    const desk = await readDesk(ME);
    assert.equal(desk.state, 'open');
    assert.deepEqual(desk.left, {
      sunny: { toSell: stroops('1000000'), toBuyBack: stroops('500') },
      snowy: { toSell: stroops('1000000'), toBuyBack: stroops('500') },
    });
  });
  // The network's own check of offers that meet ran too: the stand-in refuses them by name.
  assert.equal(place.offers().length, 4);
  assert.equal(place.has(ME, NATIVE), stroops('2000'), 'what is on offer stays in the wallet until somebody trades');
});

test('a wallet opens a desk with exactly enough free, and not with one stroop less', async () => {
  const total = deskCost(stroops('1000')).total;
  // Every wallet keeps 1 test XLM, which is not free.
  const enough = total + stroops('1');
  const wallet = (amount) => world({ wallets: { [ME]: { [NATIVE]: written(amount) } } });
  await on(wallet(enough), async () => assert.equal((await openDesk(ME, stroops('1000'))).ok, true));
  await stops(wallet(enough - ONE), () => openDesk(ME, stroops('1000')), 'not-enough-to-open');
  await on(world({ wallets: { [ME]: { [NATIVE]: '5000' } } }), async () => assert.equal((await openDesk(ME, stroops('10'))).ok, true));
  await stops(world({ wallets: { [ME]: { [NATIVE]: '5000' } } }), () => openDesk(ME, stroops('10') - ONE), 'too-little-for-sale');
});

test('a desk that has offers already is not opened again, whatever they are', async () => {
  const wallets = { [ME]: { [NATIVE]: '5000' } };
  const older = { id: '7', seller: ME, sells: sunnyOf(ME), buys: NATIVE, amount: stroops('5'), n: 3, d: 1 };
  for (const offers of [mine(), mine().slice(0, 1), [older]]) await stops(world({ wallets, offers }), () => openDesk(ME, stroops('1000')), 'desk-already-open');
  // An offer for something else is the owner's own business.
  const other = { ...older, sells: NATIVE, buys: `USDC:${DESK}`, amount: stroops('5') };
  await on(world({ wallets, offers: [other] }), async () => assert.equal((await openDesk(ME, stroops('1000'))).ok, true));
});

test('closing takes down every offer between the three currencies, and nothing else', async () => {
  const older = { id: '7', seller: ME, sells: sunnyOf(ME), buys: snowyOf(ME), amount: stroops('5'), n: 3, d: 1 };
  const other = { id: '8', seller: ME, sells: NATIVE, buys: `USDC:${DESK}`, amount: stroops('5'), n: 3, d: 1 };
  const place = world({ wallets: { [ME]: { [NATIVE]: '5000' } }, offers: [...mine(), older, other] });
  await on(place, async ({ signed }) => {
    assert.equal((await readDesk(ME)).state, 'changed');
    assert.equal((await closeDesk(ME)).ok, true);
    assert.deepEqual(signed[0].operations.map(({ offerId, amount }) => [offerId, amount]), ['101', '102', '103', '104', '7'].map((id) => [id, '0.0000000']));
    assert.equal((await readDesk(ME)).state, 'closed');
  });
  assert.deepEqual(place.offers().map(({ id }) => id), ['8']);
  await stops(place, () => closeDesk(ME), 'already-closed');
});

test('the desk is read by its own offers at its own prices', async () => {
  const state = async (offers) => on(world({ wallets: rich(), offers }), async () => readDesk(DESK));
  const four = fourOffers();
  assert.equal((await state([])).state, 'closed');
  assert.equal((await state(four)).state, 'open');
  const short = await state(four.filter(({ id }) => id !== '102'));
  assert.deepEqual([short.state, short.left.sunny.toBuyBack, short.left.snowy.toBuyBack], ['short', BigInt(0), stroops('500')]);
  // The same price written another way is the same price.
  assert.equal((await state(four.map((offer) => ({ ...offer, n: offer.n * 10, d: offer.d * 10 })))).state, 'open');
  assert.equal((await state(four.map((offer) => (offer.id === '103' ? { ...offer, n: 102 } : offer)))).state, 'changed');
  assert.equal((await state([...four, { ...four[0], id: '105' }])).state, 'changed', 'the same offer twice');
  // Coins of the same name made by another wallet are not this desk's coins.
  assert.equal((await state(fourOffers(OUTSIDER).map((offer) => ({ ...offer, seller: DESK })))).state, 'closed');
});

/* Agreeing to hold the coins */

test('a wallet agrees to both coins in one approval, and only to those it lacks', async () => {
  const place = (coins) => world({ wallets: { [ME]: { [NATIVE]: '10', ...coins }, [DESK]: { [NATIVE]: '10' } } });
  const lines = (coins) => on(place(coins), async ({ signed }) => {
    assert.equal((await acceptCurrencies(ME, DESK)).ok, true);
    const now = await readWallet(ME, DESK);
    assert.notEqual(now.sunny, null);
    assert.notEqual(now.snowy, null);
    return signed[0].operations.map(({ type, line }) => [type, line.toString()]);
  });
  assert.deepEqual(await lines({}), [['changeTrust', SUNNY], ['changeTrust', SNOWY]]);
  assert.deepEqual(await lines({ [SUNNY]: '3' }), [['changeTrust', SNOWY]]);
  await stops(place({ [SUNNY]: '0', [SNOWY]: '0' }), () => acceptCurrencies(ME, DESK), 'already-accepted');
  await stops(place({}), () => acceptCurrencies(ME, ME), 'desk-makes-them');
  await stops(world({ wallets: { [ME]: { [NATIVE]: '10' } } }), () => acceptCurrencies(ME, DESK), 'desk-missing');
  // Coins of the same name from another wallet are other currencies: they are still to be agreed to.
  assert.equal((await lines({ [sunnyOf(OUTSIDER)]: '3' })).length, 2);
});

test('the network keeps half a test XLM for each coin: exactly enough is enough', async () => {
  const wallets = (amount) => world({ wallets: { [ME]: { [NATIVE]: written(amount) }, [DESK]: { [NATIVE]: '10' } } });
  const enough = stroops('2.002');
  await on(wallets(enough), async () => assert.equal((await acceptCurrencies(ME, DESK)).ok, true));
  await stops(wallets(enough - ONE), () => acceptCurrencies(ME, DESK), 'no-room');
});

/* What it costs */

test('a price is what the network says for the exact amount, with the way and the limit', async () => {
  await on(open(), async ({ asked, state }) => {
    const { quote: priced } = await quote(ask('sunny', 'snowy', '10'));
    assert.deepEqual(priced, {
      payWith: 'sunny',
      receive: 'snowy',
      receives: stroops('10'),
      pays: stroops('25.5050506'),
      most: stroops('25.7601012'),
      cheaper: false,
      stops: [
        { currency: 'sunny', stroops: stroops('25.5050506') },
        { currency: 'xlm', stroops: stroops('50.5') },
        { currency: 'snowy', stroops: stroops('10') },
      ],
    });
    const question = asked.find(({ pathname }) => pathname.endsWith('/paths/strict-receive'));
    assert.deepEqual(Object.fromEntries(question.searchParams), {
      source_assets: SUNNY,
      destination_asset_type: 'credit_alphanum12',
      destination_asset_code: 'SNOWY',
      destination_asset_issuer: DESK,
      destination_amount: '10',
    });
    assert.equal(state.approvals, 0);
    asked.length = 0;
    assert.equal((await quote(ask('snowy', 'xlm', '4.95'))).quote.pays, stroops('1'));
    assert.deepEqual(Object.fromEntries(asked.find(({ pathname }) => pathname.endsWith('/strict-receive')).searchParams), {
      source_assets: SNOWY,
      destination_asset_type: 'native',
      destination_amount: '4.95',
    });
    // The same currency on both sides needs no desk: nobody is asked.
    asked.length = 0;
    assert.deepEqual((await quote(ask('snowy', 'snowy', '3'))).quote, { payWith: 'snowy', receive: 'snowy', receives: stroops('3'), pays: stroops('3'), most: stroops('3'), cheaper: false, stops: [{ currency: 'snowy', stroops: stroops('3') }] });
    assert.equal(asked.length, 0);
  });
});

/** The name `quote` gives for why there is no price, or `null` when there is one. */
const why = (place, request, answer) => on(place, async () => (await quote(request)).refusal ?? null, answer);

test('a desk that is closed, short or changed gives no price, each by its own name', async () => {
  assert.equal(await why(open({ offers: [] }), ask('xlm', 'snowy', '10')), 'desk-closed');
  assert.equal(await why(world(), ask('xlm', 'snowy', '10')), 'desk-closed', 'a cleared test network');
  const older = fourOffers().map((offer) => (offer.id === '103' ? { ...offer, n: 102 } : offer));
  assert.equal(await why(open({ offers: older }), ask('xlm', 'snowy', '10')), 'desk-changed');
  const noSunnyBack = fourOffers().filter(({ id }) => id !== '102');
  assert.equal(await why(open({ offers: noSunnyBack }), ask('sunny', 'snowy', '10')), 'desk-too-little');
  assert.equal(await why(open({ offers: noSunnyBack }), ask('xlm', 'snowy', '10')), null, 'the rest of the desk still trades');
  // The network's search can lag a moment behind the offers.
  const lagging = open();
  assert.equal(await why(lagging, ask('xlm', 'snowy', '10'), (url, state) => (url.pathname.endsWith('/strict-receive') ? { _embedded: { records: [] } } : lagging.read(url, state))), 'no-route');
});

test('an amount above what the desk has left is refused, on whichever stop it runs out', async () => {
  // 500 test XLM are there for sunny coins: that is the middle stop of sunny to snowy.
  assert.equal(await why(open(), ask('sunny', 'xlm', '499.9999999')), null);
  assert.equal(await why(open(), ask('sunny', 'xlm', '500')), 'desk-too-little', 'the last stroop is not sold: the network rounds it differently');
  assert.equal(await why(open(), ask('sunny', 'snowy', '99.0099')), null);
  assert.equal(await why(open(), ask('sunny', 'snowy', '99.01')), 'desk-too-little');
  assert.equal(await why(open(), ask('xlm', 'snowy', '999999.9999999')), null);
  assert.equal(await why(open(), ask('xlm', 'snowy', '1000000')), 'desk-too-little');
  assert.equal(await why(open(), ask('xlm', 'snowy', '922337203685')), 'desk-too-little');
});

test('a price above the desk’s is never shown or paid, and somebody else’s cheaper offer never stops a payment', async () => {
  const other = (n, d, amount = '3') => ({ id: '50', seller: OUTSIDER, sells: SNOWY, buys: NATIVE, amount: stroops(amount), n, d });
  const withOther = (offer) => open({ offers: [...fourOffers(), offer] });
  const priced = (place, request) => on(place, async () => (await quote(request)).quote);
  // 3 of the 10 come from somebody else at 5, and 7 from the desk at 5.05: 15 + 35.35.
  const direct = await priced(withOther(other(5, 1)), ask('xlm', 'snowy', '10'));
  assert.deepEqual([direct.pays, direct.cheaper], [stroops('50.35'), true]);
  assert.deepEqual(direct.stops, [{ currency: 'xlm', stroops: stroops('50.35') }, { currency: 'snowy', stroops: stroops('10') }]);
  // At one stop of two: the network does not tell how much test XLM is on the way.
  const across = await priced(withOther(other(5, 1)), ask('sunny', 'snowy', '10'));
  assert.equal(across.cheaper, true);
  assert.equal(across.pays < stroops('25.5050506'), true);
  assert.deepEqual(across.stops.map(({ currency, stroops: amount }) => [currency, amount]), [['sunny', across.pays], ['xlm', null], ['snowy', stroops('10')]]);
  assert.equal((await priced(open(), ask('sunny', 'snowy', '10'))).cheaper, false);
  assert.equal(await why(withOther(other(6, 1)), ask('xlm', 'snowy', '10')), null, 'a dearer offer is not used');
  assert.equal(await why(withOther({ ...other(1, 1), sells: SUNNY }), ask('xlm', 'snowy', '10')), null, 'nor is one for another coin');
  // The network's own answer, moved by single stroops around the desk's price.
  const answered = (amount) => (url, state) => {
    const place = open();
    const body = place.read(url, state);
    if (url.pathname.endsWith('/strict-receive')) for (const record of body._embedded.records) record.source_amount = amount;
    return body;
  };
  // A higher answer than the desk's price is not what the payment costs: the desk still has all of it.
  const said = async (request, amount) => (await on(open(), async () => (await quote(request)).quote, answered(amount))).pays;
  for (const [amount, pays] of [['50.5000001', '50.5000001'], ['50.4999999', '50.4999999'], ['50.5000002', '50.5'], ['60', '50.5'], ['50.4999998', '50.4999998'], ['0.0000001', '0.0000001']]) {
    assert.equal(await said(ask('xlm', 'snowy', '10'), amount), stroops(pays), `${amount}: one stroop for one exchange`);
  }
  assert.equal(await said(ask('sunny', 'snowy', '10'), '25.5050508'), stroops('25.5050508'), 'two exchanges, two stroops');
  assert.equal(await said(ask('sunny', 'snowy', '10'), '25.5050509'), stroops('25.5050506'));
});

test('a way through a currency this app does not know is never taken', async () => {
  const strange = `SUNNY:${OUTSIDER}`;
  const bridge = [
    { id: '60', seller: OUTSIDER, sells: SNOWY, buys: strange, amount: stroops('100'), n: 1, d: 1 },
    { id: '61', seller: OUTSIDER, sells: strange, buys: NATIVE, amount: stroops('100'), n: 1, d: 1 },
  ];
  const place = open({ offers: [...fourOffers(), ...bridge] });
  await on(place, async () => {
    // The network offers 10 test XLM through the stranger's coin first; the desk's own way costs 50.5.
    const { quote: priced } = await quote(ask('xlm', 'snowy', '10'));
    assert.deepEqual(priced.stops.map(({ currency }) => currency), ['xlm', 'snowy']);
    assert.equal(priced.pays, stroops('50.5'));
  });
  // The network's list may leave the desk's own way out when a stranger offers cheaper ones.
  const only = (url, state) => {
    const body = place.read(url, state);
    if (url.pathname.endsWith('/strict-receive')) body._embedded.records = body._embedded.records.filter(({ path }) => path.length === 1);
    return body;
  };
  await on(
    place,
    async ({ signed }) => {
      const { quote: priced } = await quote(ask('xlm', 'snowy', '10'));
      assert.deepEqual([priced.pays, priced.cheaper], [stroops('50.5'), false], 'the desk’s price, for the desk’s way');
      assert.equal((await send(pay('xlm', 'snowy', '10', '51.005'))).ok, true, 'and the payment is not stopped');
      assert.deepEqual([signed[0].operations[0].path, signed[0].operations[0].sendMax], [[], '51.0050000']);
    },
    only,
  );
  assert.equal(place.has(ME, NATIVE), stroops('9949.5'));
});

test('many tiny offers of a stranger do not stop a payment', async () => {
  // The network's search rounds up at each offer it uses, so three crumbs just below the desk's price make its answer dearer than the desk.
  const crumbs = ['71', '72', '73'].map((id) => ({ id, seller: OUTSIDER, sells: SNOWY, buys: NATIVE, amount: BigInt(41), n: 50_499, d: 10_000 }));
  const wallets = { ...rich(), [OUTSIDER]: { [NATIVE]: '10', [SNOWY]: '1' } };
  const place = open({ wallets, offers: [...crumbs, ...fourOffers()] });
  await on(place, async ({ asked }) => {
    assert.equal((await send(pay('xlm', 'snowy', '10', '51.005'))).ok, true);
    const { search } = asked.find(({ pathname }) => pathname.endsWith('/strict-receive'));
    const [{ source_amount: said }] = open({ wallets, offers: [...crumbs, ...fourOffers()] }).read(new URL(`https://horizon/paths/strict-receive${search}`), { changes: [] })._embedded.records;
    assert.equal(said, '50.5000003', 'what the network says');
  });
  assert.equal(place.has(ME, NATIVE), stroops('9949.5'), 'what it takes');
});

test('an amount that is none is refused before anybody is asked', async () => {
  await on(open(), async ({ asked }) => {
    for (const amount of [BigInt(0), BigInt(-1), BigInt('9223372036854775808')]) {
      assert.deepEqual(await quote({ desk: DESK, payWith: 'xlm', receive: 'snowy', stroops: amount }), { ok: false, reason: 'invalid-amount' });
    }
    assert.deepEqual(await quote({ ...ask('xlm', 'snowy', '1'), desk: CONTRACT_ID }), { ok: false, reason: 'invalid-address' });
    assert.equal(asked.length, 0);
  });
});

/* Sending */

test('a payment holds the exact amount, the way through the desk, and the limit the person saw', async () => {
  const place = open();
  await on(place, async ({ signed }) => {
    // A limit that is not the newest quote's: the one on the page is the one that counts.
    assert.equal((await send(pay('sunny', 'snowy', '10', '25.6'))).ok, true);
    const [step, ...more] = signed[0].operations;
    assert.equal(more.length, 0);
    assert.equal(step.type, 'pathPaymentStrictReceive');
    assert.deepEqual([step.sendAsset, step.destAsset, ...step.path].map(String), [SUNNY, SNOWY, NATIVE]);
    assert.deepEqual([step.sendMax, step.destAmount, step.destination], ['25.6000000', '10.0000000', YOU]);
  });
  assert.equal(place.has(YOU, SNOWY), stroops('10'), 'the receiver gets exactly that');
  assert.equal(place.has(ME, SUNNY), stroops('1000') - stroops('25.5050506'), 'the payer pays what the quote said');
  assert.equal(place.has(DESK, NATIVE), stroops('5000'), 'the test XLM came to the desk and left it again');
});

test('the limit is the edge: a price on it is sent, one stroop above it shows the new price instead', async () => {
  await on(open(), async () => assert.equal((await send(pay('xlm', 'snowy', '10', '50.5'))).ok, true));
  await on(open(), async ({ state }) => {
    const end = await send(pay('xlm', 'snowy', '10', '50.4999999'));
    assert.equal(end.refusal, 'price-moved');
    assert.equal(end.quote.pays, stroops('50.5'));
    assert.equal(end.quote.most, stroops('51.005'));
    assert.equal(state.approvals, 0);
  });
});

test('the same currency on both sides is an ordinary payment, also when the desk is closed', async () => {
  const place = open({ offers: [] });
  await on(place, async ({ signed }) => {
    assert.equal((await send(pay('snowy', 'snowy', '2.5', '2.5'))).ok, true);
    const [{ type, asset, amount, destination }] = signed[0].operations;
    assert.deepEqual([type, asset.toString(), amount, destination], ['payment', SNOWY, '2.5000000', YOU]);
  });
  assert.equal(place.has(YOU, SNOWY), stroops('2.5'));
});

test('the desk makes the coins it sends, and a coin sent back to it stops existing', async () => {
  const wallets = { [ME]: { [NATIVE]: '100' }, [YOU]: { [NATIVE]: '10', [sunnyOf(ME)]: '0' } };
  const place = world({ wallets });
  await on(place, async () => assert.equal((await send(pay('sunny', 'sunny', '7', '7', { desk: ME }))).ok, true));
  assert.equal(place.has(YOU, sunnyOf(ME)), stroops('7'), 'it held none and sent seven');

  const back = open();
  await on(back, async () => {
    assert.deepEqual(await checkReceiver({ desk: DESK, receive: 'sunny', stroops: ONE, from: ME, to: DESK }), { ok: true, state: 'ends-here' });
    assert.deepEqual(await checkReceiver({ desk: DESK, receive: 'xlm', stroops: ONE, from: ME, to: DESK }), { ok: true, state: 'ready' });
    assert.equal((await send(pay('sunny', 'sunny', '7', '7', { to: DESK }))).ok, true);
  });
  assert.equal(back.has(ME, SUNNY), stroops('993'));
  assert.equal(back.has(DESK, SUNNY), undefined, 'nobody has them any more');
});

test('who cannot receive is told by name, before the wallet is asked', async () => {
  const receiver = (has) => open({ wallets: { ...rich(), [YOU]: has } });
  const { [YOU]: _, ...without } = rich();
  const sending = (changes) => () => send(pay('xlm', 'snowy', '10', '60', changes));
  await stops(open(), sending({ to: ME }), 'same-wallet');
  await stops(open({ wallets: without }), sending(), 'receiver-missing');
  await stops(receiver({ [NATIVE]: '10' }), sending(), 'receiver-no-trust');
  await stops(receiver({ [NATIVE]: '10', [SUNNY]: '0', [snowyOf(OUTSIDER)]: '0' }), sending(), 'receiver-no-trust');
  // A limit the receiver set: room for exactly 10, then for one stroop less.
  const limited = (limit, expected) => {
    const place = open();
    return (url, state) => {
      const body = place.read(url, state);
      if (url.pathname.endsWith(YOU)) Object.assign(body.balances.find(({ asset_code: code }) => code === 'SNOWY'), { limit, buying_liabilities: expected });
      return body;
    };
  };
  await stops(open(), sending(), 'receiver-full', limited('9.9999999', '0.0000000'));
  await stops(open(), sending(), 'receiver-full', limited('10.0000000', '0.0000001'));
  await on(open(), async () => assert.equal((await sending()()).ok, true), limited('10.0000000', '0.0000000'));
});

test('who cannot pay is told by name, before the wallet is asked', async () => {
  const payer = (has) => open({ wallets: { ...rich(), [ME]: has } });
  await stops(payer({ [NATIVE]: '100' }), () => send(pay('sunny', 'snowy', '10', '60')), 'sender-no-trust');
  await stops(payer({ [NATIVE]: '100', [SUNNY]: '25.5050505' }), () => send(pay('sunny', 'snowy', '10', '60')), 'not-enough');
  await on(payer({ [NATIVE]: '100', [SUNNY]: '25.5050506' }), async () => assert.equal((await send(pay('sunny', 'snowy', '10', '60'))).ok, true));
  // 50.5 to pay, 1 that every wallet keeps, and at most 0.001 for the network.
  await on(payer({ [NATIVE]: '51.501' }), async () => assert.equal((await send(pay('xlm', 'snowy', '10', '60'))).ok, true));
  await stops(payer({ [NATIVE]: '51.5009999' }), () => send(pay('xlm', 'snowy', '10', '60')), 'not-enough');
  // The desk would trade with its own offers.
  await stops(world({ wallets: rich(), offers: mine() }), () => send(pay('xlm', 'snowy', '10', '60', { desk: ME })), 'own-offers');
  await on(world({ wallets: { [DESK]: { [NATIVE]: '10' } } }), async ({ state }) => {
    assert.deepEqual(await send(pay('xlm', 'xlm', '1', '1', { to: DESK })), { ok: false, reason: 'not-funded', refusal: null, hash: null });
    assert.equal(state.approvals, 0);
  });
});

test('the network’s own names for a refused step, each in the change it belongs to', async () => {
  const refused = (place, change, operations) =>
    on(place, async ({ state }) => {
      state.refusing = { transaction: 'tx_failed', operations };
      const end = await change();
      assert.equal(end.ok, false);
      return refusalOf(end);
    });
  const sending = () => send(pay('sunny', 'snowy', '10', '30'));
  const names = [
    ['op_over_source_max', 'price-moved'],
    ['op_too_few_offers', 'desk-too-little'],
    ['op_cross_self', 'own-offers'],
    ['op_underfunded', 'not-enough'],
    ['op_src_no_trust', 'sender-no-trust'],
    ['op_no_destination', 'receiver-missing'],
    ['op_no_trust', 'receiver-no-trust'],
    ['op_line_full', 'receiver-full'],
    ['op_malformed', null],
  ];
  for (const [name, refusal] of names) assert.equal(await refused(open(), sending, [name]), refusal, name);
  const wallets = { [ME]: { [NATIVE]: '5000' }, [DESK]: { [NATIVE]: '10' } };
  for (const [name, refusal] of [['op_low_reserve', 'no-room'], ['op_no_issuer', 'desk-missing'], ['op_self_not_allowed', 'desk-makes-them']]) {
    assert.equal(await refused(world({ wallets }), () => acceptCurrencies(ME, DESK), ['op_success', name]), refusal, name);
  }
  for (const [name, refusal] of [['op_underfunded', 'not-enough-to-open'], ['op_low_reserve', 'not-enough-to-open'], ['op_cross_self', 'desk-already-open']]) {
    assert.equal(await refused(world({ wallets }), () => openDesk(ME, stroops('1000')), ['op_success', name]), refusal, name);
  }
  assert.equal(await refused(world({ wallets, offers: mine() }), () => closeDesk(ME), ['op_offer_not_found']), 'offers-changed');
  assert.equal(refusalOf({ ok: false, reason: 'declined', hash: null }), null);
});

test('while a payment may still go through, the same payment is not sent again', async () => {
  const place = open();
  await on(place, async ({ state, land }) => {
    state.slow = true;
    const first = await send(pay('xlm', 'snowy', '10', '60'));
    assert.deepEqual([first.ok, first.reason, first.refusal], [false, 'still-pending', null]);
    const again = await send(pay('xlm', 'snowy', '10', '60'));
    assert.deepEqual([again.ok, again.reason, again.hash], [false, 'another-change', first.hash]);
    assert.equal(state.sent, 1);
    land();
  });
  assert.equal(place.has(YOU, SNOWY), stroops('10'));
});

test('many payments in any order: each receiver gets the exact amount for the price that was said, and no test XLM appears or is lost', async () => {
  const place = open();
  const currencies = [['xlm', NATIVE], ['sunny', SUNNY], ['snowy', SNOWY]];
  const inAll = () => [ME, YOU, DESK].reduce((sum, wallet) => sum + place.has(wallet, NATIVE), BigInt(0));
  const before = inAll();
  let seed = 1224;
  const next = () => (seed = (seed * 48_271) % 2_147_483_647);
  let refused = 0;
  await on(place, async ({ state }) => {
    for (let round = 0; round < 120; round += 1) {
      const [payWith, paid] = currencies[next() % 3];
      const [receive, received] = currencies[next() % 3];
      const amount = BigInt(1 + (next() % (round % 3 === 0 ? 50 : 300_000_000)));
      const [mineBefore, theirsBefore] = [place.has(ME, paid), place.has(YOU, received)];
      const answer = await quote({ desk: DESK, payWith, receive, stroops: amount });
      if (answer.state === 'refused') {
        assert.equal(answer.refusal, 'desk-too-little');
        refused += 1;
        continue;
      }
      const end = await send({ desk: DESK, payWith, receive, stroops: amount, from: ME, to: YOU, most: answer.quote.most });
      assert.equal(end.ok, true, end.refusal ?? end.reason);
      place.settle(state);
      assert.equal(place.has(YOU, received) - theirsBefore, amount);
      assert.equal(mineBefore - place.has(ME, paid), answer.quote.pays);
      assert.equal(inAll(), before);
    }
  });
  assert.equal(refused < 60, true, 'most of them were sent');
});

/* Reading */

test('what a wallet has: all of it, what it can send, and what it did not agree to hold', async () => {
  const read = (place, wallet) => on(place, async () => readWallet(wallet, DESK));
  const wallet = await read(open({ wallets: { ...rich(), [ME]: { [NATIVE]: '100', [SUNNY]: '3', [`USDC:${OUTSIDER}`]: '9' } } }), ME);
  // Two currencies agreed to: 1 test XLM every wallet keeps, and half for each.
  assert.deepEqual([wallet.state, wallet.xlm.stroops, wallet.xlm.free], ['funded', stroops('100'), stroops('98')]);
  assert.deepEqual([wallet.sunny.stroops, wallet.sunny.free, wallet.snowy, wallet.isDesk], [stroops('3'), stroops('3'), null, false]);
  // The network also keeps half for each thing it pays for in another wallet, and nothing for what another wallet pays for here.
  const shared = open();
  const paidFor = (url, state) => ({ ...shared.read(url, state), num_sponsoring: 3, num_sponsored: 1 });
  assert.equal((await on(shared, () => readWallet(ME, DESK), paidFor)).xlm.free, stroops('9997'), '10,000 less 1, less 1 for two coins, less 1.5, and 0.5 back');
  const desk = await read(open(), DESK);
  assert.deepEqual([desk.isDesk, desk.sunny, desk.xlm.stroops, desk.xlm.free], [true, null, stroops('5000'), stroops('3997')]);
  assert.deepEqual(await read(open(), OUTSIDER), { ok: true, state: 'not-funded' });
  assert.deepEqual(await read(open(), 'GABC'), { ok: false, reason: 'invalid-address' });
});

test('the last payments: both currencies and both amounts, the newest first, and only this app’s three currencies', async () => {
  const place = open();
  const payments = await on(place, async () => {
    await send(pay('sunny', 'snowy', '10', '30'));
    await send(pay('xlm', 'xlm', '2', '2'));
    return (await readPayments(ME, DESK)).payments;
  });
  assert.deepEqual(payments.map(({ way, other, paid, received }) => [way, other, paid, received]), [
    ['sent', YOU, { currency: 'xlm', stroops: stroops('2') }, { currency: 'xlm', stroops: stroops('2') }],
    ['sent', YOU, { currency: 'sunny', stroops: stroops('25.5050506') }, { currency: 'snowy', stroops: stroops('10') }],
  ]);
  const theirs = await on(place, async () => (await readPayments(YOU, DESK)).payments);
  assert.deepEqual(theirs.map(({ way, other }) => [way, other]), [['received', ME], ['received', ME]]);

  const one = { from: ME, to: YOU, paid: NATIVE, leaves: ONE, received: SNOWY, arrives: ONE, type: 'path_payment_strict_receive' };
  const many = open({ payments: Array.from({ length: PAYMENTS_SHOWN + 3 }, () => one) });
  await on(many, async ({ asked }) => {
    assert.equal((await readPayments(ME, DESK)).payments.length, PAYMENTS_SHOWN);
    assert.equal(asked[0].search, '?order=desc&limit=50');
  });
  const record = paymentRecord(one);
  assert.deepEqual(readPayment(record, ME, DESK), { id: '1', way: 'sent', other: YOU, paid: { currency: 'xlm', stroops: ONE }, received: { currency: 'snowy', stroops: ONE }, at: Date.parse('2026-12-24T08:03:49Z') / 1000, hash: '1'.padStart(64, '0') });
  assert.equal(readPayment({ ...record, type: 'path_payment_strict_send' }, ME, DESK).paid.currency, 'xlm');
  const odd = {
    'another currency': { asset_code: 'USDC' },
    'the same name from another wallet': { asset_issuer: OUTSIDER },
    'paid in another currency': { source_asset_type: 'credit_alphanum4', source_asset_code: 'USDC', source_asset_issuer: DESK },
    'one that failed': { transaction_successful: false },
    'another kind of record': { type: 'create_account' },
    'somebody else’s': { from: DESK },
    'no amount': { amount: '-1' },
  };
  for (const [what, changes] of Object.entries(odd)) assert.equal(readPayment({ ...record, ...changes }, ME, DESK), null, what);
});

test('an answer that cannot be used says why, and never looks like a closed desk or an empty wallet', async () => {
  const [offer] = fourOffers();
  const offersOf = (record) => (url) => (url.pathname.endsWith('/offers') ? { _embedded: { records: [record] } } : undefined);
  for (const [answer, reason] of [
    [() => Response.json({}, { status: 429 }), 'busy'],
    [() => Response.json({}, { status: 503 }), 'unreachable'],
    [() => new Response('<html>'), 'unexpected-answer'],
    [() => ({ _embedded: { records: 'none' } }), 'unexpected-answer'],
    [offersOf(offerRecord({ ...offer, seller: OUTSIDER })), 'unexpected-answer'],
    [offersOf({ ...offerRecord(offer), price_r: { n: 1, d: 0 } }), 'unexpected-answer'],
    [offersOf({ ...offerRecord(offer), id: '../7' }), 'unexpected-answer'],
    [() => ({ _embedded: { records: Array.from({ length: 200 }, () => offerRecord(offer)) } }), 'unexpected-answer'],
  ]) {
    await on(open(), async () => assert.deepEqual(await readDesk(DESK), { ok: false, reason }), answer);
  }
  const place = open();
  const account = (changes) => (url, state) => ({ ...place.read(url, state), ...changes });
  for (const changes of [{ account_id: YOU }, { subentry_count: -1 }, { num_sponsoring: undefined }, { balances: [] }, { balances: 'none' }]) {
    await on(place, async () => assert.deepEqual(await readWallet(ME, DESK), { ok: false, reason: 'unexpected-answer' }), account(changes));
  }
  // One question of three is not answered: nothing is sent.
  for (const missing of ['/offers', '/strict-receive', YOU]) {
    await on(open(), async ({ state }) => {
      assert.deepEqual(await send(pay('xlm', 'snowy', '10', '60')), { ok: false, reason: 'busy', refusal: null, hash: null });
      assert.equal(state.approvals, 0);
    }, (url, state) => (url.pathname.endsWith(missing) ? Response.json({}, { status: 429 }) : place.read(url, state)));
  }
  await on(open(), async () => assert.deepEqual((await readDesk(DESK)).state, 'closed'), () => horizonNotFound());
});

/* Words */

test('every refusal and every currency has words in English and Turkish, with the currencies in them', () => {
  assert.deepEqual(Object.keys(REFUSAL_KEYS), [...EXCHANGE_REFUSALS]);
  for (const locale of ['en', 'tr']) {
    const own = Object.keys(MESSAGES[locale]).filter((key) => key.startsWith('abroad.refused'));
    assert.deepEqual(own.sort(), Object.values(REFUSAL_KEYS).sort());
    for (const refusal of EXCHANGE_REFUSALS) {
      const words = refusalWords(refusal, { payWith: 'sunny', receive: 'snowy' }, locale);
      assert.doesNotMatch(words, /[{}]|abroad\./u);
    }
  }
  assert.equal(refusalWords('receiver-no-trust', { payWith: 'sunny', receive: 'snowy' }, 'en').includes('snowy coins'), true);
  assert.equal(refusalWords('not-enough', { payWith: 'sunny', receive: 'snowy' }, 'tr').includes('güneş parası'), true);
  assert.deepEqual([currencyWords('snowy', 'en', stroops('1')), currencyWords('snowy', 'en', stroops('10')), currencyWords('xlm', 'tr')], ['snowy coin', 'snowy coins', 'test XLM']);
  const about = { payWith: 'xlm', receive: 'snowy' };
  assert.equal(changeWords({ ok: false, reason: 'declined', hash: null }, about, 'en'), undefined, 'the kit’s own words are used');
  assert.equal(changeWords({ ok: false, reason: 'rejected', refusal: 'price-moved', hash: null }, about, 'en'), MESSAGES.en['abroad.refusedPriceMoved']);
});

test('the prices the page may show are the ones the desk opens with', () => {
  const [sunny, forSunny, snowy, forSnowy] = fourOffers();
  assert.deepEqual([sunny, snowy].map(({ n, d }) => ({ n, d })), [DESK_PRICES.sunny.sells, DESK_PRICES.snowy.sells]);
  assert.deepEqual([forSunny, forSnowy].map(({ n, d }) => ({ n: d, d: n })), [DESK_PRICES.sunny.buys, DESK_PRICES.snowy.buys]);
});
