'use client';

/**
 * The working part of the page. It keeps the sentence, asks the network once a
 * wallet is connected and a desk is named (and never before: until then the
 * route shows the app's fixed prices as an example), and lets one change run at
 * a time.
 *
 * The price on the page belongs to exactly what the sentence says. Its limit is
 * the one that is sent. When the price moved above it, nothing is sent, the new
 * price is drawn, and the person decides again.
 */

import { RefreshCw } from 'lucide-react';
import { useState } from 'react';
import type { FormEvent, ReactNode } from 'react';

import { Button } from '@/components/ui/button';
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import { cannotPay, checkReceiver, quote as askPrice, readDesk, readPayments, readWallet, refusalOf, send, stopsExisting } from '../lib/stellar/exchange.ts';
import type { DeskReading, ExchangeEnd, ExchangeRefusal, Payment, Purse, Quote, QuoteAnswer, ReceiverAnswer } from '../lib/stellar/exchange.ts';
import { isAccountAddress } from '../lib/stellar/network.ts';

import { amountProblemWords, readAmount } from './amount-text.ts';
import { CoinsPart } from './coins-part.tsx';
import { DeskPart } from './desk-part.tsx';
import { changeWords, refusalWords } from './exchange-words.ts';
import { FerryLine } from './ferry-line.tsx';
import type { FerryPlace } from './ferry-line.tsx';
import { HeldChangeLine, useHeldChange } from './held-change.tsx';
import { NoticeLine } from './notice-line.tsx';
import { PaymentsList } from './payments-list.tsx';
import { useReading } from './reading.ts';
import { amountWords, exampleRoute, quotedRoute, unpricedRoute } from './route-view.ts';
import type { RouteView } from './route-view.ts';
import { saveDesk } from './save-desk.ts';
import { SendSentence } from './send-sentence.tsx';
import type { Draft } from './send-sentence.tsx';
import { shortAddress } from './short-address.ts';
import { problemWords } from './stellar-problems.ts';
import { useChange } from './use-change.ts';
import type { ChangeDesk } from './use-change.ts';
import { useSettled } from './use-settled.ts';
import { OutcomeLine, WaitButton, WalletCard } from './wallet-card.tsx';
import { walletFirst } from './wallet-first.ts';
import type { WalletSeen } from './wallet-seen.ts';

const ZERO = BigInt(0);

/** An answer that says the network could not be asked: `useReading` keeps those apart. */
type Unread = { readonly ok: false };

/** A payment as the person agreed to it, for the words about its end. */
type Agreed = Pick<Quote, 'payWith' | 'receive' | 'receives' | 'most'> & { readonly name: string };

/** In place of the address and the button, until a wallet is connected. */
export function SendFirst({ wallet, locale }: { readonly wallet: WalletSeen; readonly locale: Locale }) {
  return <p className="abroad-first-step">{walletFirst(wallet, t('abroad.connectToSend', locale), locale)}</p>;
}

export function ExchangeArea(props: {
  readonly locale: Locale;
  /** The wallet that the app keeps as its exchange desk. */
  readonly desk: string | null;
  readonly isOwner: boolean;
  readonly save?: typeof saveDesk;
  readonly children?: ReactNode;
}) {
  const { locale } = props;
  const [desk, setDesk] = useState(props.desk);
  const [draft, setDraft] = useState<Draft>({ name: t('abroad.exampleName', locale), amount: '10', receive: 'snowy', payWith: 'sunny', to: '' });
  const [wallet, setWallet] = useState<WalletSeen>({ kind: 'checking' });
  const [busy, setBusy] = useState(false);
  const [balanceTurn, setBalanceTurn] = useState(0);
  /** Where the last change was started: the line about one that may still go through stands there. */
  const [place, setPlace] = useState<'form' | 'coins' | 'desk'>('form');
  const [moved, setMoved] = useState<{ readonly about: string; readonly quote: Quote } | null>(null);
  const [agreed, setAgreed] = useState<Agreed | null>(null);
  const [showsAddressProblem, setShowsAddressProblem] = useState(false);

  const { payWith, receive } = draft;
  const about = { payWith, receive };
  const name = draft.name.trim() === '' ? t('abroad.someone', locale) : draft.name.trim();
  const amount = readAmount(draft.amount, locale);
  const stroops = amount.ok ? amount.stroops : ZERO;
  const to = draft.to.trim();
  const address = wallet.kind === 'connected' ? wallet.address : null;
  const isDesk = address !== null && address === desk;

  /* What the network is asked, each once for what it is about. */
  const pair = address === null || desk === null ? null : `${address} ${desk}`;
  // An empty wallet that gets its free test XLM is another question: only the wallet card sees that happen.
  const isEmpty = wallet.kind === 'connected' && wallet.testMoney === ZERO;
  const purse = useReading<Purse | { readonly state: 'not-funded' }>(pair === null || !isEmpty ? pair : `${pair} empty`, () => readWallet(address ?? '', desk ?? ''));
  const payments = useReading<{ readonly payments: readonly Payment[] }>(pair, () => readPayments(address ?? '', desk ?? ''));
  const offers = useReading<DeskReading>(pair !== null && (props.isOwner || isDesk) ? desk : null, () => readDesk(desk ?? ''));
  const paying = pair === null || !amount.ok ? null : `${pair} ${payWith} ${receive} ${stroops}`;
  const price = useReading<Exclude<QuoteAnswer, Unread>>(useSettled(paying), () => askPrice({ desk: desk ?? '', payWith, receive, stroops }));
  const reaching = paying === null || address === null || !isAccountAddress(to) ? null : `${paying} ${to}`;
  const receiver = useReading<Exclude<ReceiverAnswer, Unread>>(useSettled(reaching), () => checkReceiver({ desk: desk ?? '', receive, stroops, from: address ?? '', to }));

  const readAll = async () => {
    setMoved(null);
    setBalanceTurn((turn) => turn + 1);
    await Promise.all([purse.again(), payments.again(), offers.again(), price.again(), receiver.again()]);
  };
  const held = useHeldChange(address, () => void readAll());
  const heldAt = (here: typeof place) => (place === here ? <HeldChangeLine busy={busy} held={held} locale={locale} /> : null);
  const changes: ChangeDesk = { busy: busy || held.hash !== null, onBusy: setBusy, holds: held.holds, wentThrough: held.wentThrough, onChanged: readAll };
  const change = useChange(changes, (end) => changeWords(end, about, locale) ?? (end.reason === 'invalid-value' ? t('abroad.notDone', locale) : undefined));

  const edit = (next: Partial<Draft>) => {
    setDraft((before) => ({ ...before, ...next }));
    // Until the end of a payment is told, the words, the ferry and what happens at that end belong to the payment, whatever is written meanwhile.
    if (changes.busy) return;
    change.clear();
    setAgreed(null);
  };

  /* The price of exactly this payment, or none. */
  const answer = price.state.kind === 'read' ? price.state.value : null;
  const read = answer?.state === 'priced' ? answer.quote : null;
  const known = moved !== null && moved.about === paying ? moved.quote : read;
  const quote = known !== null && amount.ok && known.receives === stroops && known.payWith === payWith && known.receive === receive ? known : null;

  const has = purse.state.kind === 'read' && purse.state.value.state === 'funded' ? purse.state.value : null;
  /** Why this wallet cannot pay, known before it is asked to. */
  const payer: ExchangeRefusal | null = isDesk && payWith !== receive ? (quote === null ? null : 'own-offers') : has === null ? null : cannotPay(has, payWith, quote?.pays ?? ZERO);
  const theirs = receiver.state.kind === 'read' ? receiver.state.value : null;
  /** Told from the address alone, so the words are there before Send can be pressed. */
  const endsThere = desk !== null && to !== address && stopsExisting(desk, receive, to);
  const receiverRefusal = theirs?.state === 'refused' ? theirs.refusal : null;

  const route = (): RouteView => {
    if (!amount.ok) return unpricedRoute('none', payWith, receive, null);
    if (pair === null) return exampleRoute(payWith, receive, stroops);
    if (quote !== null) return quotedRoute(quote);
    const ended = price.state.kind === 'problem' || (price.state.kind === 'read' && answer?.state === 'refused');
    return unpricedRoute(ended ? 'none' : 'asking', payWith, receive, stroops);
  };
  const view = route();
  /** Whether the sentence still says what was sent: it can be rewritten while a payment is under way. */
  const isAgreed = agreed !== null && quote !== null && agreed.name === name && agreed.receives === quote.receives && agreed.payWith === payWith && agreed.receive === receive;
  const isUnderWay = change.wait !== null || (place === 'form' && held.hash !== null && agreed !== null);
  const ferry: FerryPlace = isUnderWay ? 'sailing' : change.outcome?.ok && isAgreed ? 'arrived' : 'waiting';

  const press = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setShowsAddressProblem(true);
    if (quote === null || paying === null || address === null || desk === null || payer !== null || receiverRefusal !== null || !isAccountAddress(to)) return;
    setPlace('form');
    setAgreed({ payWith, receive, receives: quote.receives, most: quote.most, name });
    const ended: { end: ExchangeEnd | null } = { end: null };
    await change.start(
      async (onStage) => {
        ended.end = await send({ desk, from: address, to, payWith, receive, stroops: quote.receives, most: quote.most }, onStage);
        return ended.end;
      },
      t('abroad.sentAtMost', locale, { name, received: amountWords(quote.receives, receive, locale), most: amountWords(quote.most, payWith, locale) }),
      () => {
        // Another address may have been written meanwhile: it stays.
        setDraft((before) => (before.to.trim() === to ? { ...before, to: '' } : before));
        setShowsAddressProblem(false);
      },
    );
    const { end } = ended;
    if (end === null || end.ok) return;
    if (end.quote !== undefined) setMoved({ about: paying, quote: end.quote });
    else if (end.hash === null && refusalOf(end) !== null) void readAll();
  };

  /** What a payment that went through really cost, from the network's own list; `null` while it is not on it. */
  const paidWords = (hash: string | null, who: string | null): string | null => {
    const payment = payments.state.kind === 'read' ? payments.state.value.payments.find((one) => one.hash === hash && one.way === 'sent') : undefined;
    if (payment === undefined) return null;
    return t('abroad.sent', locale, {
      name: who ?? shortAddress(payment.other),
      received: amountWords(payment.received.stroops, payment.received.currency, locale),
      paid: amountWords(payment.paid.stroops, payment.paid.currency, locale),
    });
  };
  const outcome = change.outcome?.ok ? { ...change.outcome, words: paidWords(change.outcome.hash, agreed?.name ?? null) ?? change.outcome.words } : change.outcome;
  const late = held.hash === null && held.ended?.end === 'went-through' ? paidWords(held.ended.hash, agreed?.name ?? null) : null;

  const routeNote = () => {
    if (pair === null || !amount.ok || quote !== null) return null;
    if (price.state.kind === 'problem') {
      return (
        <>
          <p>{problemWords(price.state.reason, locale)}</p>
          <Button className="abroad-button abroad-quiet" onClick={() => void readAll()} variant="outline">
            {t('wallet.tryAgain', locale)}
          </Button>
        </>
      );
    }
    return answer?.state === 'refused' ? <p role="status">{refusalWords(answer.refusal, about, locale)}</p> : null;
  };

  const work = () => {
    if (address === null) return <SendFirst locale={locale} wallet={wallet} />;
    if (desk === null) {
      return (
        <div className="abroad-first-step">
          <p>{t('abroad.noDesk', locale)}</p>
          {props.isOwner ? (
            <a className="st-link" href="#abroad-desk">
              {t('abroad.noDeskOwner', locale)}
            </a>
          ) : (
            <p>{t('abroad.noDeskOther', locale)}</p>
          )}
        </div>
      );
    }
    const wrongAddress = showsAddressProblem && !isAccountAddress(to);
    const notFunded = purse.state.kind === 'read' && purse.state.value.state === 'not-funded';
    return (
      <>
        <Field data-invalid={wrongAddress || receiverRefusal !== null}>
          <FieldLabel htmlFor="abroad-to">{t('abroad.toLabel', locale)}</FieldLabel>
          <Input
            aria-invalid={wrongAddress || receiverRefusal !== null}
            autoCapitalize="characters"
            autoComplete="off"
            className="abroad-field"
            id="abroad-to"
            maxLength={80}
            onBlur={() => setShowsAddressProblem(to !== '')}
            onChange={(event) => edit({ to: event.target.value })}
            placeholder="G…"
            spellCheck={false}
            value={draft.to}
          />
          {wrongAddress ? (
            <FieldError>{problemWords('invalid-address', locale)}</FieldError>
          ) : receiverRefusal !== null ? (
            <FieldError>{refusalWords(receiverRefusal, about, locale)}</FieldError>
          ) : (
            <FieldDescription>{theirs?.state === 'ready' ? t('abroad.toReady', locale) : t('abroad.toHint', locale)}</FieldDescription>
          )}
        </Field>
        {endsThere ? <NoticeLine kind="flag">{t('abroad.endsHere', locale)}</NoticeLine> : null}
        {notFunded ? <NoticeLine kind="flag">{problemWords('not-funded', locale)}</NoticeLine> : null}
        {payer === null ? null : <NoticeLine kind="flag">{refusalWords(payer, about, locale)}</NoticeLine>}
        <WaitButton
          busy={changes.busy || quote === null || notFunded || payer !== null || receiverRefusal !== null}
          className="abroad-button abroad-go"
          locale={locale}
          size="lg"
          type="submit"
          wait={change.wait}
        >
          {t('abroad.sendAction', locale)}
        </WaitButton>
        <div className="abroad-receipt">
          <OutcomeLine locale={locale} outcome={outcome} />
        </div>
      </>
    );
  };

  return (
    <>
      <form className="abroad-form" noValidate onSubmit={(event) => void press(event)}>
        <div className="abroad-sky">
          <div className="abroad-shell">
            {props.children}
            <SendSentence amountProblem={amount.ok ? null : amountProblemWords(amount.problem, locale)} draft={draft} locale={locale} onDraft={edit} />
          </div>
        </div>
        <FerryLine ferry={ferry} locale={locale} name={name} view={view}>
          {routeNote()}
        </FerryLine>
        <div className="abroad-shell abroad-quay">
          <div className="abroad-work">
            {work()}
            {heldAt('form')}
            {late === null || place !== 'form' ? null : <p className="abroad-late">{late}</p>}
          </div>
          <WalletCard locale={locale} onWallet={setWallet} readAgain={balanceTurn} />
        </div>
      </form>

      <div className="abroad-shell abroad-parts">
        <CoinsPart changes={changes} desk={desk} held={heldAt('coins')} locale={locale} onStart={() => setPlace('coins')} purse={purse.state} wallet={wallet} />
        <PaymentsList connected={address !== null} locale={locale} payments={payments.state} />
        {pair === null ? null : (
          <div className="abroad-again">
            {payments.state.kind === 'read' && payments.state.missed !== null ? <NoticeLine kind="refused">{problemWords(payments.state.missed, locale)}</NoticeLine> : null}
            <Button className="abroad-button abroad-quiet" disabled={changes.busy} onClick={() => void readAll()} variant="outline">
              <RefreshCw aria-hidden="true" data-icon="inline-start" />
              {t('abroad.lookAgain', locale)}
            </Button>
          </div>
        )}
      </div>

      {props.isOwner || isDesk ? (
        <div className="abroad-shell">
          <DeskPart changes={changes} desk={desk} held={heldAt('desk')} locale={locale} onNamed={setDesk} onStart={() => setPlace('desk')} reading={offers.state} save={props.save ?? saveDesk} wallet={wallet} />
        </div>
      ) : null}
    </>
  );
}
