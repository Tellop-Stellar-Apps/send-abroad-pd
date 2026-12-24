/**
 * A small stand-in for the exchange that is built into Stellar, for the checks:
 * wallets, what they hold, their offers, and the payments between them.
 *
 * It keeps the network's own rules (stellar-core's `OfferExchange.cpp` and
 * Horizon's path search) and uses none of the app's sums, so the two can be
 * held against each other. It answers in the shapes the real test network used
 * on 24 December 2026. A change that the network would refuse throws here with
 * the network's own name for it: the app must never send one by itself.
 */

import { BENEFICIARY, FRIEND, WALLET, horizonNotFound } from '../stellar/fake-network.mjs';

/** The wallet that signs in the checks, the other person, and the desk. */
export const ME = WALLET.publicKey();
export const YOU = FRIEND.publicKey();
export const DESK = BENEFICIARY.publicKey();

const ZERO = BigInt(0);
const ONE = BigInt(1);
const UNIT = BigInt(10_000_000);
const MOST = BigInt('9223372036854775807');

/** "12.5" in stroops. */
export function stroops(text) {
  const [whole, fraction = ''] = String(text).split('.');
  return BigInt(whole) * UNIT + BigInt(fraction.padEnd(7, '0'));
}

/** Stroops the way Horizon writes an amount: always seven decimals. */
export const written = (amount) => `${amount / UNIT}.${String(amount % UNIT).padStart(7, '0')}`;

export const NATIVE = 'native';
export const sunnyOf = (desk) => `SUNNY:${desk}`;
export const snowyOf = (desk) => `SNOWY:${desk}`;

/** A currency in Horizon's fields, each name led by `lead`. */
function fields(currency, lead = '') {
  if (currency === NATIVE) return { [`${lead}asset_type`]: 'native' };
  const [code, issuer] = currency.split(':');
  return { [`${lead}asset_type`]: code.length > 4 ? 'credit_alphanum12' : 'credit_alphanum4', [`${lead}asset_code`]: code, [`${lead}asset_issuer`]: issuer };
}

const makes = (wallet, currency) => currency.endsWith(`:${wallet}`);
const isDearer = (a, b) => a.n * b.d - b.n * a.d;
const nameOf = (asset) => (asset.isNative() ? NATIVE : `${asset.getCode()}:${asset.getIssuer()}`);

/** The four offers of a desk that has 1,000 test XLM aside, written out by hand from the prices the app promises. */
export function fourOffers(desk = DESK) {
  return [
    { id: '101', seller: desk, sells: sunnyOf(desk), buys: NATIVE, amount: stroops('1000000'), n: 101, d: 50 },
    { id: '102', seller: desk, sells: NATIVE, buys: sunnyOf(desk), amount: stroops('500'), n: 50, d: 99 },
    { id: '103', seller: desk, sells: snowyOf(desk), buys: NATIVE, amount: stroops('1000000'), n: 101, d: 20 },
    { id: '104', seller: desk, sells: NATIVE, buys: snowyOf(desk), amount: stroops('500'), n: 20, d: 99 },
  ];
}

/**
 * A world. `wallets` maps an address to what it has, `{ native: '100', [sunnyOf(DESK)]: '5' }`:
 * a currency that is not named there is one the wallet has not agreed to hold.
 */
export function world({ wallets = {}, offers = [], payments = [] } = {}) {
  const held = new Map(Object.entries(wallets).map(([wallet, has]) => [wallet, new Map(Object.entries(has).map(([currency, amount]) => [currency, stroops(amount)]))]));
  let book = offers.map((offer) => ({ ...offer }));
  const sent = [...payments];
  let nextOffer = 9_000;
  let settled = 0;
  /** The reference of the change that is carried out now. */
  let hash;

  const promised = (wallet, currency) => book.filter((offer) => offer.seller === wallet && offer.sells === currency).reduce((sum, { amount }) => sum + amount, ZERO);
  const entries = (wallet) => held.get(wallet).size - 1 + book.filter(({ seller }) => seller === wallet).length;
  const free = (wallet, currency) => held.get(wallet).get(currency) - promised(wallet, currency) - (currency === NATIVE ? (BigInt(2 + entries(wallet)) * UNIT) / BigInt(2) : ZERO);
  const refuse = (name) => {
    throw new Error(`the network refuses this: ${name}`);
  };

  const give = (wallet, currency, amount) => {
    if (makes(wallet, currency)) return;
    if (!held.get(wallet)?.has(currency)) refuse(amount > ZERO ? 'op_no_trust' : 'op_src_no_trust');
    held.get(wallet).set(currency, held.get(wallet).get(currency) + amount);
  };

  /** The offers that sell `wanted` for `paid`, the cheapest first and then the oldest. */
  const facing = (wanted, paid) =>
    book.filter((offer) => offer.sells === wanted && offer.buys === paid).sort((a, b) => isDearer(a, b) || Number(a.id) - Number(b.id));

  /** What the network's own search says `amount` of `wanted` costs in `paid`, or `null`. It rounds up at each offer. */
  const searched = (wanted, paid, amount) => {
    let need = amount;
    let cost = ZERO;
    for (const { amount: has, n, d } of facing(wanted, paid)) {
      const take = need < has ? need : has;
      cost += (take * BigInt(n) + BigInt(d) - ONE) / BigInt(d);
      need -= take;
      if (need === ZERO) return cost;
    }
    return null;
  };

  /** Buys exactly `amount` of `wanted` with `paid` from the offers, and answers what it cost. */
  const buy = (payer, wanted, paid, amount) => {
    let need = amount;
    let cost = ZERO;
    for (const offer of facing(wanted, paid)) {
      if (need === ZERO) break;
      if (offer.seller === payer) refuse('op_cross_self');
      const whole = need >= offer.amount;
      const take = whole ? offer.amount : need;
      // An offer that stays is paid rounded up; one that is used up whole is paid rounded down.
      const asks = (take * BigInt(offer.n) + (whole ? ZERO : BigInt(offer.d) - ONE)) / BigInt(offer.d);
      give(offer.seller, wanted, -take);
      give(offer.seller, paid, asks);
      offer.amount -= take;
      cost += asks;
      need -= take;
    }
    book = book.filter(({ amount: left }) => left > ZERO);
    if (need > ZERO) refuse('op_too_few_offers');
    return cost;
  };

  const steps = {
    changeTrust(wallet, { line }) {
      if (makes(wallet, nameOf(line))) refuse('op_self_not_allowed');
      if (!held.has(line.getIssuer())) refuse('op_no_issuer');
      if (!held.get(wallet).has(nameOf(line))) held.get(wallet).set(nameOf(line), ZERO);
      if (free(wallet, NATIVE) < ZERO) refuse('op_low_reserve');
    },
    manageSellOffer(wallet, step) {
      const offer = { seller: wallet, sells: nameOf(step.selling), buys: nameOf(step.buying), amount: stroops(step.amount) };
      if (step.offerId !== '0') {
        if (offer.amount !== ZERO) throw new Error('this stand-in only takes offers down');
        const before = book.length;
        book = book.filter(({ id, seller, sells, buys }) => !(id === step.offerId && seller === wallet && sells === offer.sells && buys === offer.buys));
        if (book.length === before) refuse('op_offer_not_found');
        return;
      }
      const [n, d] = step.fraction;
      for (const other of facing(offer.buys, offer.sells)) {
        if (BigInt(other.n) * BigInt(n) > BigInt(other.d) * BigInt(d)) break;
        refuse(other.seller === wallet ? 'op_cross_self' : 'this stand-in does not trade while an offer is made');
      }
      book.push({ ...offer, id: String((nextOffer += 1)), n, d });
      if (free(wallet, NATIVE) < ZERO) refuse('op_underfunded');
      if (!makes(wallet, offer.sells) && !held.get(wallet).has(offer.sells)) refuse('op_sell_no_trust');
      if (!makes(wallet, offer.buys) && !held.get(wallet).has(offer.buys)) refuse('op_buy_no_trust');
    },
    payment(wallet, { destination, asset, amount }) {
      pay(wallet, destination, nameOf(asset), stroops(amount), nameOf(asset), stroops(amount), 'payment');
    },
    pathPaymentStrictReceive(wallet, step) {
      const way = [step.sendAsset, ...step.path].map(nameOf);
      let wanted = nameOf(step.destAsset);
      let amount = stroops(step.destAmount);
      for (const paid of way.reverse()) {
        amount = buy(wallet, wanted, paid, amount);
        wanted = paid;
      }
      if (amount > stroops(step.sendMax)) refuse('op_over_source_max');
      pay(wallet, step.destination, nameOf(step.sendAsset), amount, nameOf(step.destAsset), stroops(step.destAmount), 'path_payment_strict_receive');
    },
  };

  function pay(from, to, paid, leaves, received, arrives, type) {
    if (!held.has(to)) refuse('op_no_destination');
    give(to, received, arrives);
    if (!makes(from, paid) && held.get(from).has(paid) && free(from, paid) < leaves) refuse('op_underfunded');
    give(from, paid, -leaves);
    sent.unshift({ type, from, to, paid, leaves, received, arrives, hash });
  }

  /** Carries out the changes that went through since the last time. */
  const settle = (state) => {
    for (; settled < state.changes.length; settled += 1) {
      const change = wholePrices(state.changes[settled]);
      hash = change.hash().toString('hex');
      for (const step of change.operations) steps[step.type](change.source, step);
    }
  };

  const account = (wallet, sequence) => ({
    id: wallet,
    account_id: wallet,
    sequence,
    subentry_count: entries(wallet),
    num_sponsoring: 0,
    num_sponsored: 0,
    balances: [...held.get(wallet)].map(([currency, amount]) => ({
      balance: written(amount),
      ...(currency === NATIVE ? {} : { limit: written(MOST) }),
      buying_liabilities: '0.0000000',
      selling_liabilities: written(promised(wallet, currency)),
      ...fields(currency),
    })),
  });

  const list = (records) => ({ _embedded: { records } });

  /** Every way from one currency to another with at most one stop between. */
  const paths = (paid, wanted, amount) => {
    const between = new Set(book.flatMap(({ sells, buys }) => [sells, buys]));
    const found = [[], ...[...between].filter((stop) => stop !== paid && stop !== wanted).map((stop) => [stop])].flatMap((path) => {
      let cost = amount;
      let currency = wanted;
      for (const stop of [...path, paid]) {
        cost = cost === null ? null : searched(currency, stop, cost);
        currency = stop;
      }
      return cost === null ? [] : [{ ...fields(paid, 'source_'), source_amount: written(cost), ...fields(wanted, 'destination_'), destination_amount: written(amount), path: path.map((stop) => fields(stop)) }];
    });
    return found.sort((a, b) => Number(stroops(a.source_amount) - stroops(b.source_amount)));
  };

  /** Answers a question to Horizon, for `standInNetwork`. */
  const read = (url, state) => {
    settle(state);
    const [, wallet, more] = /\/accounts\/([A-Z0-9]+)(\/payments)?$/u.exec(url.pathname) ?? [];
    if (wallet !== undefined && !held.has(wallet)) return horizonNotFound();
    if (more !== undefined) {
      const mine = sent.filter(({ from, to }) => from === wallet || to === wallet);
      return list(mine.slice(0, Number(url.searchParams.get('limit'))).map((payment, at) => paymentRecord({ ...payment, id: String(mine.length - at) })));
    }
    if (wallet !== undefined) return account(wallet, wallet === ME ? String(state.sequence) : '1');
    if (url.pathname.endsWith('/offers')) return list(book.filter(({ seller }) => seller === url.searchParams.get('seller')).map(offerRecord));
    if (url.pathname.endsWith('/paths/strict-receive')) {
      const ask = (name) => url.searchParams.get(name);
      const wanted = ask('destination_asset_type') === 'native' ? NATIVE : `${ask('destination_asset_code')}:${ask('destination_asset_issuer')}`;
      return list(paths(ask('source_assets'), wanted, stroops(ask('destination_amount'))));
    }
    return undefined;
  };

  return {
    read,
    settle,
    has: (wallet, currency) => held.get(wallet)?.get(currency),
    offers: () => book.map((offer) => ({ ...offer })),
    /** Somebody else's offer appears, as it can at any moment. */
    offer: (offer) => book.push({ id: String((nextOffer += 1)), ...offer }),
  };
}

/** Notes the price of each offer in a change as the whole fraction in the bytes the wallet signed: the library shows only decimals. */
export function wholePrices(change) {
  const bodies = change.toEnvelope().v1().tx().operations();
  change.operations.forEach((step, at) => {
    if (step.type !== 'manageSellOffer') return;
    const price = bodies[at].body().manageSellOfferOp().price();
    step.fraction = [price.n(), price.d()];
  });
  return change;
}

export function offerRecord({ id, seller, sells, buys, amount, n, d }) {
  return {
    id,
    paging_token: id,
    seller,
    selling: fields(sells),
    buying: fields(buys),
    amount: written(amount),
    price_r: { n, d },
    price: (n / d).toFixed(7),
    last_modified_ledger: 6_415_154,
    last_modified_time: '2026-12-24T08:03:49Z',
  };
}

export function paymentRecord({ id = '1', type = 'payment', from, to, paid, leaves, received, arrives, at = '2026-12-24T08:03:49Z', hash = id.padStart(64, '0') }) {
  return {
    id,
    paging_token: id,
    transaction_successful: true,
    source_account: from,
    type,
    created_at: at,
    transaction_hash: hash,
    ...fields(received),
    from,
    to,
    amount: written(arrives),
    ...(type === 'payment' ? {} : { path: [], source_amount: written(leaves), source_max: written(leaves), ...fields(paid, 'source_') }),
  };
}
