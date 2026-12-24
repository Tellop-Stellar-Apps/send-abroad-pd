'use client';

/**
 * The exchange desk, for the app's owner and for the wallet that is the desk:
 * what a desk is, its prices, what opening it takes, and the one change that
 * the connected wallet can make now (open it, or close it).
 *
 * The owner first names the wallet as the desk (the app keeps that), then the
 * wallet opens it. When opening fails, the desk is named and closed.
 */

import { useId, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';

import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import { COINS, DESK_PRICES, LEAST_XLM_FOR_SALE, costOf, deskCost } from '../lib/send-abroad/prices.ts';
import type { Coin } from '../lib/send-abroad/prices.ts';
import { closeDesk, openDesk, refusalOf } from '../lib/stellar/exchange.ts';
import type { DeskLeft, DeskReading, ExchangeEnd } from '../lib/stellar/exchange.ts';
import { STROOPS_PER_UNIT } from '../lib/stellar/network.ts';

import { amountProblemWords, readAmount } from './amount-text.ts';
import { changeWords, currencyWords, refusalWords } from './exchange-words.ts';
import { CurrencyMark } from './ferry-line.tsx';
import { NoticeLine } from './notice-line.tsx';
import type { Reading } from './reading.ts';
import { amountWords } from './route-view.ts';
import type { saveDesk } from './save-desk.ts';
import { shortAddress } from './short-address.ts';
import { problemWords } from './stellar-problems.ts';
import { useChange } from './use-change.ts';
import type { ChangeDesk } from './use-change.ts';
import { OutcomeLine, WaitButton } from './wallet-card.tsx';
import type { ChangeWait } from './wallet-wait.ts';
import { walletFirst } from './wallet-first.ts';
import type { WalletSeen } from './wallet-seen.ts';

const ABOUT = { payWith: 'xlm', receive: 'sunny' } as const;

function DeskPrices({ locale }: { readonly locale: Locale }) {
  const line = (coin: Coin, way: 'sells' | 'buys') => ({
    one: amountWords(STROOPS_PER_UNIT, coin, locale),
    price: amountWords(costOf(STROOPS_PER_UNIT, DESK_PRICES[coin][way]), 'xlm', locale),
  });
  return (
    <ul className="abroad-desk-prices">
      {COINS.map((coin) => (
        <li key={coin}>
          <span className="abroad-buoy" data-currency={coin}>
            <CurrencyMark currency={coin} />
          </span>
          <span>{t('abroad.deskSells', locale, line(coin, 'sells'))}</span>
          <span>{t('abroad.deskBuys', locale, line(coin, 'buys'))}</span>
        </li>
      ))}
    </ul>
  );
}

function Left({ left, locale }: { readonly left: DeskLeft; readonly locale: Locale }) {
  return (
    <dl className="abroad-sums">
      {COINS.map((coin) => (
        <div key={coin}>
          <dt>{t('abroad.deskLeft', locale, { coins: currencyWords(coin, locale) })}</dt>
          <dd>{amountWords(left[coin].toBuyBack, 'xlm', locale)}</dd>
        </div>
      ))}
    </dl>
  );
}

/** How much to set aside, everything it takes, and the button. */
function OpenForm(props: {
  readonly testMoney: bigint | 'reading' | 'unread';
  readonly busy: boolean;
  readonly wait: ChangeWait | null;
  readonly onOpen: (xlmForSale: bigint) => void;
  readonly children: ReactNode;
  readonly locale: Locale;
}) {
  const { testMoney, locale } = props;
  const id = useId();
  const [typed, setTyped] = useState('1000');
  const amount = readAmount(typed, locale);
  const cost = amount.ok && amount.stroops >= LEAST_XLM_FOR_SALE ? deskCost(amount.stroops) : null;
  const wrong = !amount.ok ? amountProblemWords(amount.problem, locale) : cost === null ? refusalWords('too-little-for-sale', ABOUT, locale) : null;
  const stands = testMoney === BigInt(0) ? problemWords('not-funded', locale) : typeof testMoney === 'bigint' && cost !== null && testMoney < cost.total ? refusalWords('not-enough-to-open', ABOUT, locale) : null;
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (cost !== null) props.onOpen(cost.forSale);
  };
  const sum = (stroops: bigint) => amountWords(stroops, 'xlm', locale);
  return (
    <form className="abroad-open" noValidate onSubmit={submit}>
      <Field data-invalid={wrong !== null}>
        <FieldLabel htmlFor={id}>{t('abroad.deskAside', locale)}</FieldLabel>
        <Input aria-invalid={wrong !== null} autoComplete="off" className="abroad-field" id={id} inputMode="decimal" maxLength={20} onChange={(event) => setTyped(event.target.value)} value={typed} />
        {wrong === null ? <FieldDescription>{t('abroad.deskAsideHint', locale)}</FieldDescription> : <FieldError>{wrong}</FieldError>}
      </Field>
      {cost === null ? null : (
        <dl className="abroad-sums">
          <div>
            <dt>{t('abroad.deskCostAside', locale)}</dt>
            <dd>{sum(cost.forSale)}</dd>
          </div>
          <div>
            <dt>{t('abroad.deskCostHeld', locale)}</dt>
            <dd>{sum(cost.held)}</dd>
          </div>
          <div>
            <dt>{t('abroad.deskCostFees', locale)}</dt>
            <dd>{sum(cost.fees)}</dd>
          </div>
          <div data-total="">
            <dt>{t('abroad.deskCostAll', locale)}</dt>
            <dd>{sum(cost.total)}</dd>
          </div>
        </dl>
      )}
      <p className="st-quiet">{t('abroad.deskCostNote', locale)}</p>
      {stands === null ? null : <NoticeLine kind="flag">{stands}</NoticeLine>}
      <WaitButton busy={props.busy || cost === null || stands !== null} className="abroad-button" locale={locale} type="submit" wait={props.wait}>
        {props.children}
      </WaitButton>
    </form>
  );
}

export function DeskPart(props: {
  readonly wallet: WalletSeen;
  readonly desk: string | null;
  readonly reading: Reading<DeskReading>;
  readonly changes: ChangeDesk;
  readonly held: ReactNode;
  readonly onStart: () => void;
  readonly save: typeof saveDesk;
  readonly onNamed: (desk: string) => void;
  readonly locale: Locale;
}) {
  const { wallet, desk, reading, locale } = props;
  /** Why the app could not keep the wallet as the desk: a message key. */
  const unsaved = useRef<string | null>(null);
  /** Whether this press made the connected wallet the desk: then a refusal may not say that nothing changed. */
  const named = useRef(false);
  const change = useChange(props.changes, (end) => {
    if (unsaved.current !== null) return t(unsaved.current, locale);
    if (named.current) return [changeWords(end, ABOUT, locale), t('abroad.deskNamedOnly', locale)].filter(Boolean).join(' ');
    return changeWords(end, ABOUT, locale) ?? (end.reason === 'invalid-value' ? t('abroad.notDone', locale) : undefined);
  });
  const address = wallet.kind === 'connected' ? wallet.address : null;

  const run = async (work: Parameters<typeof change.start>[0], done: string) => {
    unsaved.current = null;
    named.current = false;
    props.onStart();
    let stands = false;
    await change.start(async (onStage) => {
      const end = await work(onStage);
      const refusal = end.ok ? null : refusalOf(end);
      // Found before the wallet was asked: what the page shows is old.
      if (refusal !== null) await props.changes.onChanged();
      stands = named.current && refusal === 'desk-already-open';
      return end;
    }, done);
    // The offers of the wallet that was just named still stood: the page shows how its desk is, and nothing was refused.
    if (stands) change.clear();
  };
  const open = (xlmForSale: bigint) => {
    if (address === null) return;
    void run(async (onStage): Promise<ExchangeEnd> => {
      if (address !== desk) {
        onStage('preparing');
        const saved = await props.save(address);
        if (!saved.ok) {
          unsaved.current = saved.problem;
          return { ok: false, reason: 'invalid-value', refusal: null, hash: null };
        }
        named.current = true;
        props.onNamed(saved.walletAddress);
      }
      return openDesk(address, xlmForSale, onStage);
    }, t('abroad.deskOpened', locale));
  };
  const close = () => {
    if (address !== null) void run((onStage) => closeDesk(address, onStage), t('abroad.deskClosedNow', locale));
  };

  const openForm = (words: string) => (
    <OpenForm busy={props.changes.busy} locale={locale} onOpen={open} testMoney={wallet.kind === 'connected' ? wallet.testMoney : 'unread'} wait={change.wait}>
      {words}
    </OpenForm>
  );

  const mine = () => {
    if (reading.kind === 'off' || reading.kind === 'reading') return <p role="status">{t('abroad.deskReading', locale)}</p>;
    if (reading.kind === 'problem') return <NoticeLine kind="refused">{problemWords(reading.reason, locale)}</NoticeLine>;
    const { state, left } = reading.value;
    if (state === 'closed') {
      return (
        <>
          <p>{t('abroad.deskIsClosed', locale)}</p>
          {openForm(t('abroad.deskOpen', locale))}
        </>
      );
    }
    return (
      <>
        <p>{state === 'open' ? t('abroad.deskIsOpen', locale) : state === 'short' ? t('abroad.deskIsShort', locale) : refusalWords('desk-changed', ABOUT, locale)}</p>
        {state === 'changed' ? null : <Left left={left} locale={locale} />}
        <WaitButton busy={props.changes.busy} className="abroad-button abroad-quiet" locale={locale} onClick={close} variant="outline" wait={change.wait}>
          {t('abroad.deskClose', locale)}
        </WaitButton>
      </>
    );
  };

  const inside = () => {
    const elsewhere = desk === null ? null : t('abroad.deskElsewhere', locale, { wallet: shortAddress(desk) });
    if (address === null) return <p>{walletFirst(wallet, elsewhere ?? t('abroad.deskConnect', locale), locale)}</p>;
    if (desk === null) return openForm(t('abroad.deskMake', locale));
    if (address === desk) return mine();
    return (
      <>
        <p>{elsewhere}</p>
        <details className="abroad-fold">
          <summary>{t('abroad.deskInstead', locale)}</summary>
          <p>{t('abroad.deskInsteadNote', locale)}</p>
          {openForm(t('abroad.deskMake', locale))}
        </details>
      </>
    );
  };

  return (
    <section aria-labelledby="abroad-desk" className="abroad-desk">
      <div>
        <h2 id="abroad-desk">{t('abroad.deskTitle', locale)}</h2>
        <p>{t('abroad.deskWhat', locale)}</p>
        <DeskPrices locale={locale} />
      </div>
      <div className="abroad-desk-work">
        {inside()}
        <OutcomeLine locale={locale} outcome={change.outcome} />
        {props.held}
      </div>
    </section>
  );
}
