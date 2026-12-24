/**
 * Send Abroad's page, pressed as a person presses it, on the stand-in network
 * of `tests/fixtures/press/` and the stand-in exchange of
 * `tests/fixtures/exchange/`: a payment, agreeing to hold the coins, opening
 * and closing the desk, each only once however slow the network is.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { DESK, ME, NATIVE, YOU, fourOffers, snowyOf, stroops, sunnyOf, world, written } from './fixtures/exchange/world.mjs';
import { horizonNotFound, horizonTransaction } from './fixtures/stellar/fake-network.mjs';
import { browser, leaveAll, openPage, standInNetwork } from './fixtures/press/page.mjs';
import { connected, goesThroughOnce, words } from './fixtures/press/twice.mjs';

const { createElement } = await import('react');
const { t } = await import('../lib/i18n/index.js');
const { ExchangeArea, SendFirst } = await import('../app/exchange-area.tsx');
const { CoinsPart } = await import('../app/coins-part.tsx');
const { DeskPart } = await import('../app/desk-part.tsx');

const say = (key, values) => t(key, 'en', values);
const SEND = words('abroad.sendAction');
const AGREE = words('abroad.agreeAction');
const MAKE = words('abroad.deskMake');
const OPEN = words('abroad.deskOpen');
const CLOSE = words('abroad.deskClose');
const LOOK = 'abroad.lookAgain';

const FOUR = Array(4).fill('manageSellOffer').join(' + ');
const both = (desk, xlm, sunny, snowy) => ({ [NATIVE]: xlm, [sunnyOf(desk)]: sunny, [snowyOf(desk)]: snowy });
/** The desk is open, my wallet and the other one hold both coins. */
const ORDINARY = { wallets: { [ME]: both(DESK, '1000', '100', '0'), [YOU]: both(DESK, '50', '0', '0'), [DESK]: { [NATIVE]: '2000' } }, offers: () => fourOffers() };
/** My wallet is the desk. */
const MINE = { wallets: { [ME]: { [NATIVE]: '3000' }, [YOU]: both(ME, '50', '0', '0') } };

/** Answers for one network after another: each gets a new world of its own. */
function worlds({ wallets, offers = () => [], payments }) {
  let place;
  let of;
  const now = (state) => {
    if (of !== state) {
      of = state;
      place = world({ wallets, offers: offers(), payments });
    }
    return place;
  };
  return { read: (url, state) => now(state).read(url, state), place: () => place };
}

const nothing = () => {
  throw new Error('this app calls no contract');
};
const saved = [];
const save = async (walletAddress) => {
  saved.push(walletAddress);
  return { ok: true, walletAddress };
};
const area = (props = {}) => createElement(ExchangeArea, { locale: 'en', desk: DESK, isOwner: false, save, ...props });

const choose = (page, at, value) => page.pieces('select')[at].onChange({ target: { value } });
const RECEIVE = 0;
const PAY = 1;
const priced = (page) => page.until(() => page.text().includes(words('abroad.tagNow')), 'the price is there');

/** Fills the sentence in and presses Send, once the price for it is there. */
async function pay(page, { amount = '10', to = YOU, payWith = 'xlm', receive = 'snowy' } = {}) {
  await page.until(() => page.button(SEND) !== undefined, 'the form is there');
  choose(page, RECEIVE, receive);
  choose(page, PAY, payWith);
  page.type(SEND, 'Ada', amount, to);
  await priced(page);
  return page.press(SEND);
}

goesThroughOnce({ what: 'a payment through the exchange', call: 'pathPaymentStrictReceive', answer: nothing, read: worlds(ORDINARY).read, element: area, ready: LOOK, left: '949.5 test XLM', start: pay });
goesThroughOnce({
  what: 'a payment in one currency',
  call: 'payment',
  answer: nothing,
  read: worlds(ORDINARY).read,
  element: area,
  ready: LOOK,
  left: '975 test XLM',
  start: (page) => pay(page, { amount: '25', receive: 'xlm' }),
});
goesThroughOnce({
  what: 'agreeing to hold the coins',
  call: 'changeTrust + changeTrust',
  answer: nothing,
  read: worlds({ ...ORDINARY, wallets: { ...ORDINARY.wallets, [ME]: { [NATIVE]: '1000' } } }).read,
  element: area,
  ready: LOOK,
  left: '1,000 test XLM',
  // Once the wallet agreed there is nothing left to agree to: the next change is a payment.
  start: async (page) => (page.button(AGREE) === undefined ? pay(page) : page.press(AGREE)),
});
const deskPress = async (page) => {
  await page.until(() => page.button(OPEN) !== undefined || page.button(CLOSE) !== undefined || page.text().includes(words('error.stellarStillPending')), 'the desk is read');
  return page.press(page.button(OPEN) === undefined ? CLOSE : OPEN);
};
goesThroughOnce({ what: 'opening the desk', call: FOUR, answer: nothing, read: worlds(MINE).read, element: () => area({ desk: ME, isOwner: true }), ready: LOOK, left: words('abroad.deskIsOpen'), start: deskPress, goes: true });
goesThroughOnce({
  what: 'closing the desk',
  call: FOUR,
  answer: nothing,
  read: worlds({ ...MINE, offers: () => fourOffers(ME) }).read,
  element: () => area({ desk: ME, isOwner: true }),
  ready: LOOK,
  left: words('abroad.deskIsClosed'),
  start: deskPress,
});

/** One page with its wallet connected, on one world. `offline` leaves the wallet unconnected. */
async function onPage(setting, props, check, { offline = false, around = (read) => read } = {}) {
  const { read, place } = worlds(setting);
  const asked = [];
  const network = standInNetwork(nothing, undefined, (url, state) => {
    asked.push(`${url.pathname}${url.search}`);
    return around(read)(url, state);
  });
  try {
    const tabs = browser();
    let page;
    if (offline) {
      tabs.openTab();
      page = openPage(area(props));
      await page.until(() => page.button(words('wallet.connect')) !== undefined, 'the wallet can be connected');
      await page.settle();
    } else {
      page = await connected(tabs, () => area(props), props?.desk === null ? 'abroad.deskMake' : LOOK);
    }
    await check(page, network.state, { asked, place, land: () => network.land() });
    assert.deepEqual(network.state.unanswered, [], 'every question had an answer written for it');
  } finally {
    leaveAll();
    network.restore();
  }
}

const ferryOf = (page) => page.piece('section')['data-ferry'];

/** The route's stops as a reader sees them: label, amount and currency of each. */
const routeOf = (page) => {
  const text = page.text();
  return text.slice(0, text.indexOf(words('abroad.priceOneLabel')));
};

test('before a wallet or a desk nothing is asked, and the form works on example prices', async () => {
  for (const props of [{ desk: DESK }, { desk: null, isOwner: true }]) {
    await onPage(
      ORDINARY,
      props,
      async (page, state, { asked }) => {
        const text = page.text();
        assert.ok(text.includes(words('abroad.tagExample')), 'it is marked as an example');
        for (const shown of ['25.51', '50.5', '10', '25.7601012 sunny coins', '1 snowy coin costs about 2.5505 sunny coins']) assert.ok(text.includes(shown), shown);
        assert.ok(text.includes(words('abroad.stopPayAbout')) && !text.includes(words('abroad.stopBetweenAbout')), '25.51 is rounded and says so, 50.5 is not');
        page.pieces('Input')[1].onChange({ target: { value: '3.333' } });
        assert.ok(page.text().includes('16.84') && page.text().includes(words('abroad.stopBetweenAbout')), '16.83165 is rounded, and says so');
        choose(page, PAY, 'xlm');
        page.pieces('Input')[1].onChange({ target: { value: '3' } });
        assert.ok(page.text().includes('15.15'), 'the route follows what is written');
        assert.ok(page.text().includes('1 snowy coin costs 5.05 test XLM'));
        assert.equal(page.button(SEND), undefined, 'nothing to send with');
        assert.ok(page.text().includes(words('abroad.connectToSend')));
        await page.settle();
        assert.deepEqual(asked, []);
        assert.equal(state.sent, 0);
      },
      { offline: true },
    );
  }
});

test('the words after a payment say what arrived and what it really cost, and the list keeps it', async () => {
  await onPage(ORDINARY, {}, async (page, state) => {
    assert.equal(await pay(page, { payWith: 'sunny' }), true);
    await page.until(() => page.text().includes('Ada got exactly 10 snowy coins. You paid 25.5050506 sunny coins.'), 'every digit of what left the wallet, as in the list');
    const [{ operations }] = state.changes;
    assert.equal(operations[0].sendMax, '25.7601012', 'the limit that was on the page');
    assert.equal(operations[0].destAmount, '10.0000000');
    assert.equal(page.fields(SEND)[2].value, '', 'the address is empty again');
    assert.equal(ferryOf(page), 'arrived');
    page.type(SEND, 'Bo');
    assert.ok(!page.text().includes('got exactly 10 snowy coins. You paid 25.5050506'), 'the next payment starts without the last one’s words');
  });
});

test('a sentence rewritten while a payment is under way changes neither the payment nor the words about it', async () => {
  await onPage(ORDINARY, {}, async (page, state) => {
    assert.equal(ferryOf(page), 'waiting');
    assert.equal(await pay(page), true);
    assert.equal(ferryOf(page), 'sailing');
    // The button says how far it is now, so the fields are found by their place.
    ['Bo', '3', DESK].forEach((value, at) => page.pieces('Input')[at].onChange({ target: { value } }));
    await page.until(() => page.text().includes('Ada got exactly 10 snowy coins. You paid 50.5 test XLM.'), 'the words are about Ada');
    await priced(page);
    assert.equal(state.changes[0].operations[0].destination, YOU);
    assert.equal(page.fields(SEND)[2].value, DESK, 'the next address stays');
    assert.equal(ferryOf(page), 'waiting', 'no ferry arrived for Bo');
  });
});

test('a payment told late takes its address with it, whatever else was written meanwhile, and leaves another address alone', async () => {
  for (const [what, written, left] of [
    ['only the name', ['Ada B.'], ['Ada B.', '10', '']],
    ['the same sentence once more', ['Ada', '10', YOU], ['Ada', '10', '']],
    ['another amount', ['Ada', '25'], ['Ada', '25', '']],
    ['another address', ['Bo', '10', DESK], ['Bo', '10', DESK]],
  ]) {
    await onPage(ORDINARY, {}, async (page, state, { land }) => {
      state.slow = true;
      assert.equal(await pay(page), true);
      await page.until(() => page.lineButton() !== undefined, 'it may still go through');
      page.type(SEND, ...written);
      state.slow = false;
      land();
      page.lineButton().onClick();
      await page.until(() => page.text().includes('Ada got exactly 10 snowy coins. You paid 50.5 test XLM.'), `${what}: the words are about the payment that was sent`);
      await page.settle();
      assert.deepEqual(page.fields(SEND).map(({ value }) => value), left, what);
      if (left[2] !== '') return;
      await priced(page);
      page.press(SEND);
      await page.settle();
      assert.equal(state.approvals, 1, `${what}: Send as it stands asks the wallet nothing`);
      assert.equal(state.landed.length, 1, what);
    });
  }
});

test('when the list does not show the payment yet, the words name the limit, never a sum they do not know', async () => {
  await onPage(
    ORDINARY,
    {},
    async (page) => {
      await pay(page, { payWith: 'sunny' });
      await page.until(() => page.text().includes('Ada got exactly 10 snowy coins. You paid at most 25.7601012 sunny coins.'), 'the limit is named');
    },
    { around: (read) => (url, state) => (url.pathname.endsWith('/payments') ? { _embedded: { records: [] } } : read(url, state)) },
  );
});

test('a price is only ever sent for exactly what the sentence says', async () => {
  await onPage(ORDINARY, {}, async (page, state) => {
    await page.until(() => page.button(SEND) !== undefined, 'the form is there');
    page.type(SEND, 'Ada', '10', YOU);
    await priced(page);
    page.type(SEND, 'Ada', '20', YOU);
    assert.equal(page.press(SEND), false, 'the price for 10 is gone the moment 20 is written');
    assert.ok(!page.text().includes(words('abroad.tagNow')));
    choose(page, PAY, 'xlm');
    await priced(page);
    assert.equal(page.press(SEND), true);
    await page.until(() => page.text().includes('Ada got exactly 20 snowy coins. You paid 101 test XLM.'), 'and 20 arrive');
    assert.equal(state.changes[0].operations[0].sendMax, '102.0100000');
  });
});

/** Somebody else sells snowy coins for 4 test XLM each. */
const cheapOffer = { id: '99', seller: YOU, sells: snowyOf(DESK), buys: NATIVE, amount: stroops('500'), n: 4, d: 1 };
const CHEAP = { wallets: { ...ORDINARY.wallets, [YOU]: both(DESK, '50', '0', '500') }, offers: () => [cheapOffer, ...fourOffers()] };

test('a price below the desk’s leaves the middle stop without an amount', async () => {
  await onPage(CHEAP, {}, async (page) => {
    await priced(page);
    const route = routeOf(page);
    assert.ok(route.includes('20.21'), '40 test XLM at 1.98');
    assert.ok(route.includes(words('abroad.stopNoAmount')));
    assert.ok(!route.includes('50.5') && !route.includes('\n40\n'));
    assert.ok(page.text().includes(words('abroad.cheaper')));
    assert.ok(page.text().includes('1 snowy coin costs about 2.0202 sunny coins'));
  });
});

test('when the price rises over the limit nothing is sent, and the new price waits for a new press', async () => {
  let gone = false;
  const { read: dear } = worlds({ ...CHEAP, offers: () => fourOffers() });
  await onPage(
    CHEAP,
    {},
    async (page, state) => {
      await page.until(() => page.button(SEND) !== undefined, 'the form is there');
      page.type(SEND, 'Ada', '10', YOU);
      await priced(page);
      assert.ok(page.text().includes('20.4040406 sunny coins'), 'the first limit');
      gone = true;
      assert.equal(page.press(SEND), true);
      await page.until(() => page.text().includes(words('abroad.refusedPriceMoved')), 'the page says so');
      assert.equal(state.approvals, 0, 'the wallet was not asked');
      assert.ok(page.text().includes('25.7601012 sunny coins'), 'the new limit is on the page');
      assert.equal(page.press(SEND), true);
      await page.until(() => page.text().includes('Ada got exactly 10 snowy coins.'), 'it arrives');
      assert.equal(state.changes[0].operations[0].sendMax, '25.7601012');
    },
    { around: (read) => (url, state) => (gone ? dear : read)(url, state) },
  );
});

test('what stands in the way is said before a press, and Send rests', async () => {
  const cases = [
    ['the desk is closed', { ...ORDINARY, offers: () => [] }, {}, 'abroad.refusedDeskClosed'],
    ['the desk has too little', ORDINARY, { amount: '100' }, 'abroad.refusedDeskTooLittle'],
    ['somebody else’s offers under the desk’s name', { ...ORDINARY, offers: () => fourOffers().map((offer) => ({ ...offer, n: offer.n + 1 })) }, {}, 'abroad.refusedDeskChanged'],
    ['no such wallet', { ...ORDINARY, wallets: { [ME]: ORDINARY.wallets[ME], [DESK]: ORDINARY.wallets[DESK] } }, {}, 'abroad.refusedReceiverMissing'],
    ['the receiver has not agreed', { ...ORDINARY, wallets: { ...ORDINARY.wallets, [YOU]: { [NATIVE]: '50' } } }, {}, 'abroad.refusedReceiverNoTrust'],
    ['my own address', ORDINARY, { to: ME }, 'abroad.refusedSameWallet'],
    ['no sunny coins', { ...ORDINARY, wallets: { ...ORDINARY.wallets, [ME]: { [NATIVE]: '1000' } } }, {}, 'abroad.refusedSenderNoTrust'],
    ['not enough', { ...ORDINARY, wallets: { ...ORDINARY.wallets, [ME]: both(DESK, '1000', '20', '0') } }, {}, 'abroad.refusedNotEnough'],
  ];
  for (const [what, setting, { amount = '10', to = YOU }, key] of cases) {
    await onPage(setting, {}, async (page, state) => {
      page.type(SEND, 'Ada', amount, to);
      const said = say(key, { pays: 'sunny coins', gets: 'snowy coins' });
      await page.until(() => page.text().includes(said), what);
      await page.settle();
      assert.equal(page.press(SEND), false, what);
      assert.equal(state.approvals, 0, what);
      if (key === 'abroad.refusedDeskClosed') assert.ok(page.text().includes(words('abroad.tagNone')) && !page.text().includes('25.51'), 'no price is drawn');
    });
  }
});

test('coins sent to the desk stop existing, and the page says so before the press', async () => {
  await onPage(ORDINARY, {}, async (page) => {
    await priced(page);
    page.type(SEND, 'Ada', '10', DESK);
    // The button works from this moment on, so the words may not wait for the network.
    assert.equal(page.button(SEND).disabled, false);
    assert.ok(page.text().includes(words('abroad.endsHere')), 'the page warns');
    choose(page, RECEIVE, 'xlm');
    assert.ok(!page.text().includes(words('abroad.endsHere')), 'test XLM does not end there');
  });
  await onPage({ ...MINE, offers: () => fourOffers(ME) }, { desk: ME }, async (page) => {
    page.type(SEND, 'Ada', '10', ME);
    choose(page, PAY, 'snowy');
    await page.until(() => page.text().includes(words('abroad.refusedSameWallet')), 'the desk’s own address is refused');
    assert.ok(!page.text().includes(words('abroad.endsHere')));
  });
});

test('a wrong amount or address is told beside its field, and the wallet is not asked', async () => {
  await onPage(ORDINARY, {}, async (page, state) => {
    page.type(SEND, 'Ada', '1,000', YOU);
    assert.ok(page.text().includes(words('wallet.amountFormat')));
    assert.ok(page.text().includes(words('abroad.tagNone')));
    page.type(SEND, 'Ada', '10', 'GABC');
    await priced(page);
    assert.equal(page.press(SEND), true);
    assert.ok(page.text().includes(words('error.stellarInvalidAddress')));
    assert.equal(state.approvals, 0);
  });
});

test('a price that cannot be read says why, and “Try again” asks once more', async () => {
  let down = true;
  await onPage(
    ORDINARY,
    {},
    async (page) => {
      await page.until(() => page.text().includes(words('error.stellarBusy')), 'the page says why');
      assert.equal(page.press(SEND), false);
      down = false;
      page.press(words('wallet.tryAgain'));
      await priced(page);
    },
    { around: (read) => (url, state) => (down && url.pathname.endsWith('/strict-receive') ? Response.json({}, { status: 429 }) : read(url, state)) },
  );
});

test('the network’s own refusals are told in the app’s words', async () => {
  await onPage(ORDINARY, {}, async (page, state) => {
    page.type(SEND, 'Ada', '10', YOU);
    await priced(page);
    for (const [code, key] of [
      ['op_over_source_max', 'abroad.refusedPriceMoved'],
      ['op_too_few_offers', 'abroad.refusedDeskTooLittle'],
      ['op_line_full', 'abroad.refusedReceiverFull'],
    ]) {
      state.refusing = { transaction: 'tx_failed', operations: [code] };
      assert.equal(page.press(SEND), true, code);
      await page.until(() => page.text().includes(say(key, { pays: 'sunny coins', gets: 'snowy coins' })), key);
      await page.settle();
    }
    assert.deepEqual(state.landed, []);
    assert.equal(page.fields(SEND)[2].value, YOU, 'what was written is still there');
  });
});

test('while a payment may still go through, every other change of this wallet rests', async () => {
  await onPage({ ...ORDINARY, wallets: { ...ORDINARY.wallets, [ME]: { [NATIVE]: '1000' } } }, {}, async (page, state) => {
    state.slow = true;
    await pay(page);
    await page.until(() => page.lineButton() !== undefined, 'the line about it is there');
    await page.settle();
    for (const button of [SEND, AGREE]) assert.equal(page.button(button).disabled, true, button);
  });
});

test('the owner makes a wallet the desk: it is kept first, then opened with what was typed', async () => {
  saved.length = 0;
  await onPage(MINE, { desk: null, isOwner: true }, async (page, state, { place }) => {
    assert.ok(page.text().includes(words('abroad.noDesk')) && page.text().includes(words('abroad.noDeskOwner')));
    assert.ok(page.text().includes(words('abroad.paymentsNoDesk')) && !page.text().includes(words('abroad.paymentsNone')), 'payments nobody read are not called none');
    assert.ok(page.text().includes('1,003 test XLM'), 'all it takes: 1,000, 2 and 1');
    page.type(MAKE, '9.9');
    assert.ok(page.text().includes(words('abroad.refusedTooLittleForSale')));
    assert.equal(page.press(MAKE), false);
    page.type(MAKE, '2998');
    assert.ok(page.text().includes(words('abroad.refusedNotEnoughToOpen')));
    assert.equal(page.press(MAKE), false);
    page.type(MAKE, '600');
    assert.equal(page.press(MAKE), true);
    await page.until(() => page.text().includes(words('abroad.deskOpened')), 'the desk is open');
    assert.deepEqual(saved, [ME]);
    assert.deepEqual(state.landed, [FOUR]);
    assert.deepEqual(place().offers().map(({ sells, amount }) => [sells.split(':')[0], written(amount)]), [
      ['SUNNY', '1000000.0000000'],
      ['native', '300.0000000'],
      ['SNOWY', '1000000.0000000'],
      ['native', '300.0000000'],
    ]);
    await page.until(() => page.text().includes('300 test XLM'), 'what is left to buy back is on the page');
    await page.until(() => page.text().includes(words('abroad.refusedOwnOffers')), 'the desk cannot exchange with itself');
    assert.equal(page.press(SEND), false);
    assert.ok(page.text().includes(words('abroad.refusedDeskMakesThem')));
  });
});

test('a wallet that was named as the desk but did not open is not told that nothing happened', async () => {
  // Another desk works. The owner names this wallet instead, and then says no in Varial.
  await onPage(ORDINARY, { isOwner: true }, async (page, state) => {
    saved.length = 0;
    const { sign } = globalThis.standInVarial;
    globalThis.standInVarial.sign = async () => ({ signedTxXdr: '', signerAddress: '', error: { code: -4, message: 'The user rejected this request.' } });
    page.type(MAKE, '500');
    assert.equal(page.press(MAKE), true);
    await page.until(() => page.text().includes(words('abroad.deskNamedOnly')), 'the page says that the desk is another one now');
    assert.deepEqual(saved, [ME]);
    assert.ok(!page.text().includes(words('error.stellarDeclined')), 'and not that nothing happened');
    // Opening the desk that is named already is an ordinary press again.
    await page.until(() => page.button(OPEN) !== undefined, 'the desk was looked at');
    page.type(OPEN, '500');
    assert.equal(page.press(OPEN), true);
    await page.until(() => page.text().includes(words('error.stellarDeclined')), 'now nothing happened');
    assert.ok(!page.text().includes(words('abroad.deskNamedOnly')));
    globalThis.standInVarial.sign = sign;
    assert.equal(state.sent, 0);
  });
});

test('a closed desk is not told that it has offers', async () => {
  await onPage(MINE, { desk: ME }, async (page) => {
    await page.until(() => page.text().includes(words('abroad.refusedDeskClosed')), 'the desk is closed');
    assert.ok(!page.text().includes(words('abroad.refusedOwnOffers')));
    assert.equal(page.button(SEND).disabled, true);
  });
});

test('a wallet whose offers still stand becomes the desk again, and is not called closed', async () => {
  const setting = { ...ORDINARY, offers: () => [...fourOffers(), ...fourOffers(ME)] };
  await onPage(setting, { isOwner: true }, async (page, state) => {
    page.type(MAKE, '500');
    assert.equal(page.press(MAKE), true);
    await page.until(() => page.text().includes(words('abroad.deskIsOpen')), 'its offers are there');
    await page.settle();
    assert.ok(!page.text().includes(words('abroad.deskNamedOnly')), 'and nothing says that it is not open');
    assert.ok(!page.text().includes(words('abroad.refusedDeskAlreadyOpen')), 'or that it has to be closed first');
    assert.equal(page.button(CLOSE)?.disabled, false);
    assert.equal(state.approvals, 0, 'there was nothing to sign');
  });
});

test('when the app cannot keep the desk, nothing is opened and the reason is told', async () => {
  const refuses = async () => ({ ok: false, problem: 'error.cannotChange' });
  await onPage(MINE, { desk: null, isOwner: true, save: refuses }, async (page, state) => {
    assert.equal(page.press(MAKE), true);
    await page.until(() => page.text().includes(words('error.cannotChange')), 'the reason');
    assert.equal(state.approvals, 0);
    assert.ok(page.button(MAKE) !== undefined, 'there is still no desk');
  });
});

test('only the owner and the desk’s own wallet see the desk’s part, each with what they may do', async () => {
  const title = words('abroad.deskTitle');
  await onPage(ORDINARY, {}, async (page) => assert.ok(!page.text().split('\n').includes(title), 'a visitor does not'));
  await onPage(ORDINARY, { isOwner: true }, async (page) => {
    assert.ok(page.text().includes('The exchange desk is the wallet'), 'the owner is told which wallet it is');
    assert.ok(page.text().includes(words('abroad.deskInsteadNote')), 'and what naming another one does');
    assert.equal(page.button(CLOSE), undefined, 'this wallet cannot close it');
  });
  await onPage({ ...MINE, offers: () => fourOffers(ME) }, { desk: ME }, async (page) => {
    assert.equal(page.button(CLOSE)?.disabled, false, 'the desk’s wallet can, whoever holds it');
    assert.equal(page.button(MAKE), undefined);
  });
  for (const [offers, key] of [
    [() => fourOffers(ME).slice(1), 'abroad.deskIsShort'],
    [() => fourOffers(ME).map((offer) => ({ ...offer, n: offer.n + 1 })), 'abroad.refusedDeskChanged'],
  ]) {
    await onPage({ ...MINE, offers }, { desk: ME }, async (page) => {
      assert.ok(page.text().includes(words(key)), key);
      assert.equal(page.button(CLOSE)?.disabled, false);
    });
  }
});

test('a wallet that agreed shows its coins and its address; one with no test XLM is told where to start', async () => {
  await onPage(ORDINARY, {}, async (page) => {
    assert.ok(page.text().includes(words('abroad.holdsBoth')) && page.text().includes(ME));
    assert.equal(page.button(AGREE), undefined);
    assert.ok(page.text().includes(words('abroad.paymentsNone')));
  });
  await onPage({ ...ORDINARY, wallets: { [DESK]: { [NATIVE]: '2000' } } }, {}, async (page) => {
    assert.ok(page.text().includes(words('error.stellarNotFunded')));
    assert.equal(page.button(AGREE), undefined);
    await priced(page);
    assert.equal(page.button(SEND).disabled, true);
  });
});

test('after “Get test XLM” the rest of the page knows of it too', async () => {
  let given = false;
  const empty = (url) => !given && url.pathname.endsWith(`/accounts/${ME}`);
  await onPage(
    { ...ORDINARY, wallets: { ...ORDINARY.wallets, [ME]: { [NATIVE]: '10000' } } },
    {},
    async (page) => {
      await page.until(() => page.button(words('wallet.getTestMoney')) !== undefined, 'free test XLM is offered');
      await page.settle();
      assert.equal(page.button(AGREE), undefined);
      page.press(words('wallet.getTestMoney'));
      await page.until(() => page.text().includes('10,000 test XLM'), 'the wallet card shows it');
      await page.until(() => page.button(AGREE)?.disabled === false, 'the wallet can agree now');
      assert.ok(!page.text().includes(words('error.stellarNotFunded')), 'and nothing says that it has none');
    },
    {
      around: (read) => (url, state) => {
        if (url.hostname.includes('friendbot')) {
          given = true;
          return horizonTransaction('f'.repeat(64));
        }
        return empty(url) ? horizonNotFound() : read(url, state);
      },
    },
  );
});

test('without a connected wallet every part says what to do first, in the right words for where it is', async () => {
  const wrong = () => assert.fail('nothing can be started');
  const changes = { busy: false, onBusy() {}, holds: () => false, wentThrough: () => false, onChanged() {} };
  const shared = { desk: null, changes, held: null, onStart: wrong, locale: 'en' };
  for (const [kind, key] of [
    ['preview', 'error.stellarOpenInBrowser'],
    ['missing', 'error.stellarWalletMissing'],
    ['wrong-network', 'wallet.wrongNetwork'],
  ]) {
    const wallet = { kind };
    for (const [part, props] of [
      [CoinsPart, { purse: { kind: 'off' } }],
      [DeskPart, { reading: { kind: 'off' }, save: wrong, onNamed: wrong }],
      [SendFirst, {}],
    ]) {
      const page = openPage(createElement(part, { ...shared, ...props, wallet }));
      try {
        assert.ok(page.text().includes(words(key)), `${part.name}: ${kind}`);
        assert.deepEqual(page.buttons(), []);
      } finally {
        leaveAll();
      }
    }
  }
});
