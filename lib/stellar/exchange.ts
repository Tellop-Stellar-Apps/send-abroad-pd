/**
 * Send Abroad's exchange: pay in one currency while the other person receives
 * another, in one step and with a limit on the price. Stellar has all of it
 * built in, so there is no contract.
 *
 *  - Any wallet can make a currency: its code and that wallet's address are its
 *    whole name. One wallet, the exchange desk, makes both coins of this app.
 *    So it can sell them without holding any, and a coin that is sent back to
 *    it stops existing.
 *  - A wallet must first agree to hold a currency ({@link acceptCurrencies}).
 *  - The desk trades through four public offers ({@link openDesk}). While they
 *    stand, the network itself makes the exchange.
 *  - {@link quote} asks the network what an exact amount costs, and
 *    {@link send} pays it. The receiver gets exactly that amount, and never
 *    more than the limit the person saw is paid for it (the network's own small
 *    fee comes on top, in test XLM).
 *
 * Every wallet, amount and offer here is public. A thing that may simply be so
 * (a closed desk, a wallet that does not exist yet) is an answer with a name
 * from {@link EXCHANGE_REFUSALS}, never an error.
 */

import { Asset, Operation } from '@stellar/stellar-sdk';

import { COINS, HELD_PER_ENTRY, LEAST_XLM_FOR_SALE, STEP_FEE_MOST, deskCost, deskOffers, mostToPay, priceRoute, routeOf, sameFraction } from '../send-abroad/prices.ts';
import type { Coin, Currency, Fraction, Offer, Stop } from '../send-abroad/prices.ts';

import { STEPS_MOST, changeAccount } from './change.ts';
import type { ChangeRefused, OnStage } from './change.ts';
import { isRecord, joinUrl, requestJson } from './http.ts';
import { MAX_STROOPS, balanceToStroops, formatTestMoney, isAccountAddress, isTransactionHash, resolveEndpoints } from './network.ts';
import type { Endpoints, StellarProblem } from './network.ts';

const ZERO = BigInt(0);

/** Everything that can stand in the way besides the network itself. `app/exchange-words.ts` has words for each. */
export const EXCHANGE_REFUSALS = Object.freeze([
  // The desk.
  'desk-closed',
  'desk-too-little',
  'desk-changed',
  'no-route',
  // The receiver.
  'same-wallet',
  'receiver-missing',
  'receiver-no-trust',
  'receiver-full',
  // The payer.
  'sender-no-trust',
  'not-enough',
  'price-moved',
  'own-offers',
  // Agreeing to hold the two coins.
  'already-accepted',
  'desk-makes-them',
  'desk-missing',
  'no-room',
  // Opening and closing the desk.
  'too-little-for-sale',
  'desk-already-open',
  'not-enough-to-open',
  'already-closed',
  'offers-changed',
] as const);
export type ExchangeRefusal = (typeof EXCHANGE_REFUSALS)[number];

/** The network gave no answer that can be used. */
type Unread = { readonly ok: false; readonly reason: StellarProblem };
/** An ordinary answer: this is why it cannot be done now. */
export type NotNow = { readonly ok: true; readonly state: 'refused'; readonly refusal: ExchangeRefusal };

const notNow = (refusal: ExchangeRefusal): NotNow => ({ ok: true, state: 'refused', refusal });

/* ------------------------------------------------------------------------ */
/* The currencies                                                           */
/* ------------------------------------------------------------------------ */

const CODES: Readonly<Record<Coin, string>> = Object.freeze({ sunny: 'SUNNY', snowy: 'SNOWY' });

/** A currency as the Stellar library writes it. */
export function assetOf(currency: Currency, desk: string): Asset {
  return currency === 'xlm' ? Asset.native() : new Asset(CODES[currency], desk);
}

/** Which of the three currencies Horizon speaks of, or `null`. A coin of the same name made by another wallet is another currency. */
function currencyOf(type: unknown, code: unknown, issuer: unknown, desk: string): Currency | null {
  if (type === 'native') return 'xlm';
  if (type !== 'credit_alphanum12' || issuer !== desk) return null;
  return COINS.find((coin) => CODES[coin] === code) ?? null;
}

const assetIn = (value: unknown, desk: string) => (isRecord(value) ? currencyOf(value.asset_type, value.asset_code, value.asset_issuer, desk) : null);

/* ------------------------------------------------------------------------ */
/* Reading                                                                  */
/* ------------------------------------------------------------------------ */

type Heard = { readonly kind: 'heard'; readonly body: Record<string, unknown> } | { readonly kind: 'missing' } | ({ readonly kind: 'unread' } & Unread);

async function ask(path: string, endpoints?: Endpoints): Promise<Heard> {
  const unread = (reason: StellarProblem): Heard => ({ kind: 'unread', ok: false, reason });
  const answer = await requestJson(joinUrl(resolveEndpoints(endpoints).horizonUrl, path), { method: 'GET', timeoutMs: 15_000 });
  if (answer.kind === 'unreachable' || answer.status >= 500) return unread('unreachable');
  if (answer.status === 404) return { kind: 'missing' };
  if (answer.status === 429) return unread('busy');
  return answer.status === 200 && isRecord(answer.body) ? { kind: 'heard', body: answer.body } : unread('unexpected-answer');
}

/** The records of one of Horizon's lists; none for a wallet that does not exist. */
async function askList(path: string, endpoints?: Endpoints): Promise<{ readonly ok: true; readonly records: readonly unknown[] } | Unread> {
  const heard = await ask(path, endpoints);
  if (heard.kind === 'unread') return { ok: false, reason: heard.reason };
  if (heard.kind === 'missing') return { ok: true, records: [] };
  const inside = heard.body._embedded;
  return isRecord(inside) && Array.isArray(inside.records) ? { ok: true, records: inside.records } : { ok: false, reason: 'unexpected-answer' };
}

/** What a wallet has of one currency. `free` is what it can send now; `room` is how much more it may receive. */
export type Held = { readonly stroops: bigint; readonly free: bigint; readonly room: bigint };

export type Purse = {
  readonly state: 'funded';
  /** The network keeps a part of every wallet's test XLM, so `free` is less than `stroops`. */
  readonly xlm: Held;
  /** `null`: the wallet has not agreed to hold this coin, or it is the desk, which makes them. */
  readonly sunny: Held | null;
  readonly snowy: Held | null;
  readonly isDesk: boolean;
};

const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const atLeastZero = (stroops: bigint) => (stroops > ZERO ? stroops : ZERO);

function readPurse(account: Record<string, unknown>, wallet: string, desk: string): Purse | null {
  const { subentry_count: entries, num_sponsoring: sponsoring, num_sponsored: sponsored, balances } = account;
  if (account.account_id !== wallet || !isCount(entries) || !isCount(sponsoring) || !isCount(sponsored) || !Array.isArray(balances)) return null;
  const held = new Map<Currency, Held>();
  for (const line of balances) {
    const currency = assetIn(line, desk);
    if (currency === null) continue;
    const stroops = balanceToStroops(line.balance);
    const promised = balanceToStroops(line.selling_liabilities);
    const expected = balanceToStroops(line.buying_liabilities);
    const most = currency === 'xlm' ? MAX_STROOPS : balanceToStroops(line.limit);
    if (stroops === null || promised === null || expected === null || most === null) return null;
    // Every wallet keeps two entries' worth of test XLM, and one more for each offer it opened or currency it agreed to hold.
    const kept = currency === 'xlm' ? HELD_PER_ENTRY * BigInt(2 + entries + sponsoring - sponsored) : ZERO;
    held.set(currency, { stroops, free: atLeastZero(stroops - promised - kept), room: atLeastZero(most - stroops - expected) });
  }
  const xlm = held.get('xlm');
  if (xlm === undefined) return null;
  return { state: 'funded', xlm, sunny: held.get('sunny') ?? null, snowy: held.get('snowy') ?? null, isDesk: wallet === desk };
}

/** What `wallet` has of the three currencies. A wallet the network has never seen answers `not-funded`. */
export async function readWallet(wallet: string, desk: string, endpoints?: Endpoints): Promise<({ readonly ok: true } & (Purse | { readonly state: 'not-funded' })) | Unread> {
  if (!isAccountAddress(wallet) || !isAccountAddress(desk)) return { ok: false, reason: 'invalid-address' };
  const heard = await ask(`accounts/${wallet}`, endpoints);
  if (heard.kind === 'unread') return { ok: false, reason: heard.reason };
  if (heard.kind === 'missing') return { ok: true, state: 'not-funded' };
  const purse = readPurse(heard.body, wallet, desk);
  return purse === null ? { ok: false, reason: 'unexpected-answer' } : { ok: true, ...purse };
}

/** The most offers read at once. The desk has four; a wallet with more than these is not one this app can speak for. */
const OFFERS_READ = 200;

type StandingOffer = Offer & { readonly id: string };

function readOffer(record: unknown, desk: string): StandingOffer | 'other' | null {
  if (!isRecord(record) || record.seller !== desk || typeof record.id !== 'string' || !/^[1-9][0-9]{0,18}$/u.test(record.id)) return null;
  const sells = assetIn(record.selling, desk);
  const buys = assetIn(record.buying, desk);
  const stroops = balanceToStroops(record.amount);
  const price = record.price_r;
  if (stroops === null || !isRecord(price) || !isCount(price.n) || !isCount(price.d) || price.n === 0 || price.d === 0) return null;
  // The same wallet may trade other things: they are not this app's to show or to close.
  if (sells === null || buys === null) return 'other';
  return { id: record.id, sells, buys, stroops, price: { n: price.n, d: price.d } };
}

/** How much the desk still trades: coins it sells, and test XLM it gives for coins that come back. */
export type DeskLeft = Readonly<Record<Coin, { readonly toSell: bigint; readonly toBuyBack: bigint }>>;

export type DeskReading = {
  readonly ok: true;
  /**
   * `closed`: no offers. `open`: all four. `short`: one or more is used up.
   * `changed`: offers this app does not make, such as those at older prices.
   */
  readonly state: 'closed' | 'open' | 'short' | 'changed';
  readonly left: DeskLeft;
};

type DeskOffers = DeskReading & { readonly offers: readonly StandingOffer[] };

async function readOffers(desk: string, endpoints?: Endpoints): Promise<DeskOffers | Unread> {
  if (!isAccountAddress(desk)) return { ok: false, reason: 'invalid-address' };
  const list = await askList(`offers?seller=${desk}&limit=${OFFERS_READ}`, endpoints);
  if (!list.ok) return list;
  const read = list.records.map((record) => readOffer(record, desk));
  if (read.includes(null) || read.length >= OFFERS_READ) return { ok: false, reason: 'unexpected-answer' };
  const offers = read.filter((offer) => offer !== null && offer !== 'other');
  const ours = deskOffers(LEAST_XLM_FOR_SALE).map((made) => offers.filter((offer) => isSameTrade(offer, made)));
  const [sunnySold, sunnyBought, snowySold, snowyBought] = ours.map((found) => found.reduce((sum, { stroops }) => sum + stroops, ZERO));
  const left = { sunny: { toSell: sunnySold, toBuyBack: sunnyBought }, snowy: { toSell: snowySold, toBuyBack: snowyBought } };
  // One offer for each of the four trades at most: more than one, or any other price, was not made by this app.
  const changed = ours.some((found) => found.length > 1) || ours.flat().length !== offers.length;
  const state = offers.length === 0 ? 'closed' : changed ? 'changed' : offers.length === ours.length ? 'open' : 'short';
  return { ok: true, state, left, offers };
}

const isSameTrade = (a: Offer, b: Offer) => a.sells === b.sells && a.buys === b.buys && sameFraction(a.price, b.price);

/** Whether the desk is open, and how much it still trades. */
export async function readDesk(desk: string, endpoints?: Endpoints): Promise<DeskReading | Unread> {
  const read = await readOffers(desk, endpoints);
  return read.ok ? { ok: true, state: read.state, left: read.left } : read;
}

/** How many of a wallet's newest payments are looked through, and how many of them are shown. */
export const PAYMENTS_READ = 50;
export const PAYMENTS_SHOWN = 10;

/** `paid` left the payer's wallet and `received` arrived. They differ when the payment went through the exchange. */
export type Payment = {
  readonly id: string;
  readonly way: 'sent' | 'received';
  /** The other wallet. */
  readonly other: string;
  readonly paid: Stop;
  readonly received: Stop;
  /** When, in seconds, or `null` when the network did not say. */
  readonly at: number | null;
  readonly hash: string;
};

function secondsOf(moment: unknown): number | null {
  if (typeof moment !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/u.test(moment)) return null;
  const seconds = Date.parse(moment) / 1000;
  return Number.isSafeInteger(seconds) ? seconds : null;
}

/** One of the network's records as a payment in the three currencies, or `null` for anything else. */
export function readPayment(record: unknown, wallet: string, desk: string): Payment | null {
  if (!isRecord(record) || record.transaction_successful !== true || typeof record.id !== 'string') return null;
  const exchanged = record.type === 'path_payment_strict_receive' || record.type === 'path_payment_strict_send';
  if (!exchanged && record.type !== 'payment') return null;
  const { from, to, transaction_hash: hash } = record;
  if (!isAccountAddress(from) || !isAccountAddress(to) || (from !== wallet && to !== wallet) || !isTransactionHash(hash)) return null;
  const arrived = { currency: assetIn(record, desk), stroops: balanceToStroops(record.amount) };
  const left = exchanged
    ? { currency: currencyOf(record.source_asset_type, record.source_asset_code, record.source_asset_issuer, desk), stroops: balanceToStroops(record.source_amount) }
    : arrived;
  const [paid, received] = [left, arrived].map(({ currency, stroops }) => (currency === null || stroops === null ? null : { currency, stroops }));
  if (paid === null || received === null) return null;
  const way = from === wallet ? 'sent' : 'received';
  return { id: record.id, way, other: way === 'sent' ? to : from, paid, received, at: secondsOf(record.created_at), hash };
}

/** The last payments `wallet` sent or received in the three currencies, newest first. Anything else it did is left out. */
export async function readPayments(wallet: string, desk: string, endpoints?: Endpoints): Promise<{ readonly ok: true; readonly payments: readonly Payment[] } | Unread> {
  if (!isAccountAddress(wallet) || !isAccountAddress(desk)) return { ok: false, reason: 'invalid-address' };
  const list = await askList(`accounts/${wallet}/payments?order=desc&limit=${PAYMENTS_READ}`, endpoints);
  if (!list.ok) return list;
  const payments = list.records.map((record) => readPayment(record, wallet, desk)).filter((payment) => payment !== null);
  return { ok: true, payments: payments.slice(0, PAYMENTS_SHOWN) };
}

/* ------------------------------------------------------------------------ */
/* What a payment costs                                                     */
/* ------------------------------------------------------------------------ */

export type QuoteRequest = {
  readonly desk: string;
  readonly payWith: Currency;
  readonly receive: Currency;
  /** The exact amount that arrives, in stroops. */
  readonly stroops: bigint;
};

export type Quote = {
  readonly payWith: Currency;
  readonly receive: Currency;
  readonly receives: bigint;
  /** What it costs now. */
  readonly pays: bigint;
  /** The most that may leave the wallet: hand it to {@link send} as the person saw it. */
  readonly most: bigint;
  /** The network found a better price than the desk's: somebody else sells cheaper. */
  readonly cheaper: boolean;
  /**
   * The way through the exchange, the payer's currency first. The amount at a
   * middle stop is `null` when the price is `cheaper`: the network does not tell it.
   */
  readonly stops: readonly { readonly currency: Currency; readonly stroops: bigint | null }[];
};

export type QuoteAnswer = { readonly ok: true; readonly state: 'priced'; readonly quote: Quote } | NotNow | Unread;

const isAmount = (stroops: bigint) => stroops > ZERO && stroops <= MAX_STROOPS;

/**
 * Whether the desk has more of each currency on the way than a payment takes.
 * It must be more, not as much: an offer is rounded differently when it is used up whole.
 */
function deskHasEnough(stops: readonly Stop[], left: DeskLeft): boolean {
  return stops.slice(1).every(({ currency, stroops }, at) => {
    const { currency: before } = stops[at];
    const has = currency !== 'xlm' ? left[currency].toSell : before !== 'xlm' ? left[before].toBuyBack : ZERO;
    return stroops < has;
  });
}

/** What the network's list says for exactly this route, or `null` when the list does not have it. */
function askedFor(records: readonly unknown[], { desk, payWith, receive, stroops }: QuoteRequest): bigint | null {
  const between = routeOf(payWith, receive).slice(1, -1);
  for (const record of records) {
    if (!isRecord(record) || !Array.isArray(record.path)) continue;
    const from = currencyOf(record.source_asset_type, record.source_asset_code, record.source_asset_issuer, desk);
    const to = currencyOf(record.destination_asset_type, record.destination_asset_code, record.destination_asset_issuer, desk);
    if (from !== payWith || to !== receive || balanceToStroops(record.destination_amount) !== stroops) continue;
    const way: readonly unknown[] = record.path;
    if (way.length === between.length && way.every((stop, at) => assetIn(stop, desk) === between[at])) return balanceToStroops(record.source_amount);
  }
  return null;
}

/**
 * What it costs now for exactly `stroops` of `receive` to arrive, paid with
 * `payWith`. It asks the network for the price and the desk for its offers.
 *
 * The network always uses the cheapest offers, whoever made them. So while the
 * desk has more of everything than the payment takes, this route costs what the
 * desk asks or less, and the network is asked only whether it is less. Anybody
 * can make its answer odd with offers of their own: a lower price, a higher one
 * (it rounds up at every tiny offer), or cheaper ways, beside which its list may
 * leave this one out. None of them may stop a payment, so without a lower price
 * the desk's own is taken. If it is wrong all the same, the limit in the payment
 * holds and nothing is sent.
 */
export async function quote(request: QuoteRequest, endpoints?: Endpoints): Promise<QuoteAnswer> {
  const { desk, payWith, receive, stroops } = request;
  if (!isAccountAddress(desk)) return { ok: false, reason: 'invalid-address' };
  if (!isAmount(stroops)) return { ok: false, reason: 'invalid-amount' };
  const stops = priceRoute(payWith, receive, stroops);
  const [{ stroops: deskAsks }] = stops;
  const same = { payWith, receive, receives: stroops };
  // The same currency on both sides is an ordinary payment: nothing is exchanged.
  if (payWith === receive) return { ok: true, state: 'priced', quote: { ...same, pays: stroops, most: stroops, cheaper: false, stops } };

  const question = new URLSearchParams({
    // "native", or "SUNNY:" and the desk's address.
    source_assets: assetOf(payWith, desk).toString(),
    destination_asset_type: assetOf(receive, desk).getAssetType(),
    destination_amount: formatTestMoney(stroops),
    ...(receive === 'xlm' ? {} : { destination_asset_code: CODES[receive], destination_asset_issuer: desk }),
  });
  const [offers, paths] = await Promise.all([readOffers(desk, endpoints), askList(`paths/strict-receive?${question.toString()}`, endpoints)]);
  if (!offers.ok) return offers;
  if (!paths.ok) return paths;
  if (offers.state === 'closed') return notNow('desk-closed');
  if (offers.state === 'changed') return notNow('desk-changed');
  if (!deskHasEnough(stops, offers.left)) return notNow('desk-too-little');
  if (paths.records.length === 0) return notNow('no-route');
  // Each exchange on the way may round by one stroop.
  const rounding = BigInt(stops.length - 1);
  const said = askedFor(paths.records, request);
  const pays = said === null || said > deskAsks + rounding ? deskAsks : said;
  const cheaper = pays < deskAsks - rounding;
  const way = stops.map(({ currency, stroops: atDesk }, at) => {
    if (at === 0) return { currency, stroops: pays };
    return { currency, stroops: cheaper && at < stops.length - 1 ? null : atDesk };
  });
  return { ok: true, state: 'priced', quote: { ...same, pays, most: mostToPay(pays), cheaper, stops: way } };
}

/* ------------------------------------------------------------------------ */
/* Changes                                                                  */
/* ------------------------------------------------------------------------ */

/** How a change of this app ended when it did not go through. `refusal` is `null` when only `reason` says why. */
export type ExchangeRefused = ChangeRefused & {
  readonly refusal: ExchangeRefusal | null;
  /** With `price-moved`: what the payment costs now. */
  readonly quote?: Quote;
};
export type ExchangeEnd = { readonly ok: true; readonly hash: string } | ExchangeRefused;

/** Stopped before the wallet was asked. */
function stopped(refusal: ExchangeRefusal | null, reason: StellarProblem = 'invalid-value'): ExchangeRefused {
  return { ok: false, reason, refusal, hash: null };
}

type Names = ReadonlyMap<string, ExchangeRefusal>;

/*
 * The network's own names for a refused step, as Horizon spells them. The same
 * name can mean something else in another change, so each change has its own.
 * Pairs, not an object, for the reason `horizon.ts` gives.
 */
const SENDING: Names = new Map([
  ['op_over_source_max', 'price-moved'],
  ['op_too_few_offers', 'desk-too-little'],
  ['op_cross_self', 'own-offers'],
  ['op_underfunded', 'not-enough'],
  ['op_src_no_trust', 'sender-no-trust'],
  ['op_no_destination', 'receiver-missing'],
  ['op_no_trust', 'receiver-no-trust'],
  ['op_line_full', 'receiver-full'],
]);
const ACCEPTING: Names = new Map([
  ['op_low_reserve', 'no-room'],
  ['op_no_issuer', 'desk-missing'],
  ['op_self_not_allowed', 'desk-makes-them'],
]);
const OPENING: Names = new Map([
  ['op_underfunded', 'not-enough-to-open'],
  ['op_low_reserve', 'not-enough-to-open'],
  ['op_cross_self', 'desk-already-open'],
]);
const CLOSING: Names = new Map([['op_offer_not_found', 'offers-changed']]);

/** Steps from `wallet`, and the network's refusal by its name in `names`. */
async function change(wallet: string, steps: Parameters<typeof changeAccount>[1], names: Names, onStage?: OnStage, endpoints?: Endpoints): Promise<ExchangeEnd> {
  const end = await changeAccount(wallet, steps, onStage, undefined, endpoints);
  if (end.ok) return end;
  return { ...end, refusal: end.codes?.operations.map((code) => names.get(code)).find((refusal) => refusal !== undefined) ?? null };
}

/** The name of what stood in the way, or `null` when only `reason` says why. For `useChange`, which knows every change's end by one shape. */
export function refusalOf(end: ChangeRefused): ExchangeRefusal | null {
  return 'refusal' in end ? ((end as ExchangeRefused).refusal ?? null) : null;
}

/** `wallet` agrees to hold both coins of `desk`, in one approval. A coin it already agreed to is left out. */
export async function acceptCurrencies(wallet: string, desk: string, onStage?: OnStage, endpoints?: Endpoints): Promise<ExchangeEnd> {
  onStage?.('preparing');
  if (wallet === desk) return stopped('desk-makes-them');
  const [mine, maker] = await Promise.all([readWallet(wallet, desk, endpoints), readWallet(desk, desk, endpoints)]);
  if (!mine.ok) return stopped(null, mine.reason);
  if (!maker.ok) return stopped(null, maker.reason);
  if (mine.state === 'not-funded') return stopped(null, 'not-funded');
  if (maker.state === 'not-funded') return stopped('desk-missing');
  const missing = COINS.filter((coin) => mine[coin] === null);
  if (missing.length === 0) return stopped('already-accepted');
  if (mine.xlm.free < (HELD_PER_ENTRY + STEP_FEE_MOST) * BigInt(missing.length)) return stopped('no-room');
  return change(wallet, () => missing.map((coin) => Operation.changeTrust({ asset: assetOf(coin, desk) })), ACCEPTING, onStage, endpoints);
}

const noOffer: Fraction = { n: 1, d: 1 };

/** `desk` opens: its four offers in one approval, with `xlmForSale` stroops of test XLM set aside to buy coins back. */
export async function openDesk(desk: string, xlmForSale: bigint, onStage?: OnStage, endpoints?: Endpoints): Promise<ExchangeEnd> {
  onStage?.('preparing');
  if (xlmForSale < LEAST_XLM_FOR_SALE) return stopped('too-little-for-sale');
  const [mine, offers] = await Promise.all([readWallet(desk, desk, endpoints), readOffers(desk, endpoints)]);
  if (!mine.ok) return stopped(null, mine.reason);
  if (!offers.ok) return stopped(null, offers.reason);
  if (mine.state === 'not-funded') return stopped(null, 'not-funded');
  if (offers.state !== 'closed') return stopped('desk-already-open');
  if (mine.xlm.free < deskCost(xlmForSale).total) return stopped('not-enough-to-open');
  const steps = () =>
    deskOffers(xlmForSale).map(({ sells, buys, stroops, price }) =>
      Operation.manageSellOffer({ selling: assetOf(sells, desk), buying: assetOf(buys, desk), amount: formatTestMoney(stroops), price }),
    );
  return change(desk, steps, OPENING, onStage, endpoints);
}

/** `desk` closes: every offer it has between the three currencies is taken down in one approval, also those at older prices. */
export async function closeDesk(desk: string, onStage?: OnStage, endpoints?: Endpoints): Promise<ExchangeEnd> {
  onStage?.('preparing');
  const read = await readOffers(desk, endpoints);
  if (!read.ok) return stopped(null, read.reason);
  if (read.offers.length === 0) return stopped('already-closed');
  // An amount of nothing takes an offer down. The price is not used then, but must be there.
  const steps = () =>
    read.offers
      .slice(0, STEPS_MOST)
      .map(({ id, sells, buys }) => Operation.manageSellOffer({ selling: assetOf(sells, desk), buying: assetOf(buys, desk), amount: '0', price: noOffer, offerId: id }));
  return change(desk, steps, CLOSING, onStage, endpoints);
}

export type ReceiverRequest = Pick<QuoteRequest, 'desk' | 'receive' | 'stroops'> & { readonly from: string; readonly to: string };

/** `ready`: it can receive this. `ends-here`: it is the desk, so coins sent to it stop existing. */
export type ReceiverAnswer = { readonly ok: true; readonly state: 'ready' | 'ends-here' } | NotNow | Unread;

/** Whether what is sent to the wallet `to` stops existing: the desk makes the coins, so it never holds any. It asks nobody. */
export function stopsExisting(desk: string, receive: Currency, to: string): boolean {
  return to === desk && receive !== 'xlm';
}

/** Whether the wallet `to` can receive `stroops` of `receive` from `from`. */
export async function checkReceiver({ desk, receive, stroops, from, to }: ReceiverRequest, endpoints?: Endpoints): Promise<ReceiverAnswer> {
  if (!isAccountAddress(from) || !isAccountAddress(to)) return { ok: false, reason: 'invalid-address' };
  if (from === to) return notNow('same-wallet');
  const theirs = await readWallet(to, desk, endpoints);
  if (!theirs.ok) return theirs;
  if (theirs.state === 'not-funded') return notNow('receiver-missing');
  if (stopsExisting(desk, receive, to)) return { ok: true, state: 'ends-here' };
  const held = theirs[receive];
  if (held === null) return notNow('receiver-no-trust');
  return held.room < stroops ? notNow('receiver-full') : { ok: true, state: 'ready' };
}

export type SendRequest = QuoteRequest & {
  /** The connected wallet, which pays and signs. */
  readonly from: string;
  readonly to: string;
  /** The limit the person saw: `most` of the quote on the page. */
  readonly most: bigint;
};

/** Why `purse` cannot pay `pays` of `payWith` now, or `null`. */
export function cannotPay(purse: Purse, payWith: Currency, pays: bigint): ExchangeRefusal | null {
  // The desk makes the coins it sends.
  if (purse.isDesk && payWith !== 'xlm') return null;
  const held = purse[payWith];
  if (held === null) return 'sender-no-trust';
  return held.free < pays + (payWith === 'xlm' ? STEP_FEE_MOST : ZERO) ? 'not-enough' : null;
}

/**
 * Pays `to` exactly `stroops` of `receive` out of `from`'s `payWith`.
 *
 * The price is asked again first. When it is over the limit the person saw,
 * nothing is sent and the answer carries the new quote. The change itself holds
 * the limit they saw, never a newer one, so the network refuses to take more.
 */
export async function send(request: SendRequest, onStage?: OnStage, endpoints?: Endpoints): Promise<ExchangeEnd> {
  const { desk, from, to, payWith, receive, stroops, most } = request;
  onStage?.('preparing');
  if (from === to) return stopped('same-wallet');
  if (from === desk && payWith !== receive) return stopped('own-offers');
  const [receiver, mine, priced] = await Promise.all([checkReceiver(request, endpoints), readWallet(from, desk, endpoints), quote(request, endpoints)]);
  if (!receiver.ok) return stopped(null, receiver.reason);
  if (!mine.ok) return stopped(null, mine.reason);
  if (!priced.ok) return stopped(null, priced.reason);
  if (mine.state === 'not-funded') return stopped(null, 'not-funded');
  if (receiver.state === 'refused') return stopped(receiver.refusal);
  if (priced.state === 'refused') return stopped(priced.refusal);
  if (priced.quote.pays > most) return { ...stopped('price-moved'), quote: priced.quote };
  const short = cannotPay(mine, payWith, priced.quote.pays);
  if (short !== null) return stopped(short);
  const amount = formatTestMoney(stroops);
  const steps = () => [
    payWith === receive
      ? Operation.payment({ destination: to, asset: assetOf(receive, desk), amount })
      : Operation.pathPaymentStrictReceive({
          sendAsset: assetOf(payWith, desk),
          sendMax: formatTestMoney(most),
          destination: to,
          destAsset: assetOf(receive, desk),
          destAmount: amount,
          path: routeOf(payWith, receive).slice(1, -1).map((currency) => assetOf(currency, desk)),
        }),
  ];
  return change(from, steps, SENDING, onStage, endpoints);
}
