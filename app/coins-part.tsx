'use client';

/** The receiving side: the connected wallet's coins, "let my wallet hold these coins", and the address to give away. */

import type { ReactNode } from 'react';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import { COINS } from '../lib/send-abroad/prices.ts';
import { acceptCurrencies, refusalOf } from '../lib/stellar/exchange.ts';
import type { Purse } from '../lib/stellar/exchange.ts';

import { CopyLine } from './copy-line.tsx';
import { changeWords, currencyWords, refusalWords } from './exchange-words.ts';
import { CurrencyMark } from './ferry-line.tsx';
import { NoticeLine } from './notice-line.tsx';
import type { Reading } from './reading.ts';
import { exactly } from './route-view.ts';
import { problemWords } from './stellar-problems.ts';
import { useChange } from './use-change.ts';
import type { ChangeDesk } from './use-change.ts';
import { OutcomeLine, WaitButton } from './wallet-card.tsx';
import { walletFirst } from './wallet-first.ts';
import type { WalletSeen } from './wallet-seen.ts';

const ABOUT = { payWith: 'xlm', receive: 'sunny' } as const;

export function CoinsPart(props: {
  readonly wallet: WalletSeen;
  /** The exchange desk's wallet, which makes both coins. */
  readonly desk: string | null;
  readonly purse: Reading<Purse | { readonly state: 'not-funded' }>;
  readonly changes: ChangeDesk;
  readonly held: ReactNode;
  readonly onStart: () => void;
  readonly locale: Locale;
}) {
  const { wallet, desk, purse, locale } = props;
  const change = useChange(props.changes, (end) => changeWords(end, ABOUT, locale) ?? (end.reason === 'invalid-value' ? t('abroad.notDone', locale) : undefined));
  const address = wallet.kind === 'connected' ? wallet.address : null;

  const agree = async () => {
    if (address === null || desk === null) return;
    props.onStart();
    await change.start(async (onStage) => {
      const end = await acceptCurrencies(address, desk, onStage);
      // Found before the wallet was asked: what the page shows is old.
      if (!end.ok && refusalOf(end) !== null) await props.changes.onChanged();
      return end;
    }, t('abroad.agreed', locale));
  };

  const inside = () => {
    if (address === null) return <p>{walletFirst(wallet, t('abroad.connectToReceive', locale), locale)}</p>;
    if (desk === null) return <p>{t('abroad.coinsNoDesk', locale)}</p>;
    if (purse.kind === 'off' || purse.kind === 'reading') return <p role="status">{t('abroad.coinsReading', locale)}</p>;
    if (purse.kind === 'problem') return <NoticeLine kind="refused">{problemWords(purse.reason, locale)}</NoticeLine>;
    const { value } = purse;
    if (value.state === 'not-funded') return <p>{problemWords('not-funded', locale)}</p>;
    if (value.isDesk) return <p>{refusalWords('desk-makes-them', ABOUT, locale)}</p>;
    const both = value.sunny !== null && value.snowy !== null;
    return (
      <>
        <ul className="abroad-purse">
          {COINS.map((coin) => {
            const held = value[coin];
            return (
              <li data-agreed={held !== null} key={coin}>
                <span className="abroad-buoy" data-currency={coin}>
                  <CurrencyMark currency={coin} />
                </span>
                {held === null ? null : <strong>{exactly(held.stroops, locale)}</strong>}
                <span>{currencyWords(coin, locale, held?.stroops)}</span>
                {held === null ? <span className="st-quiet">{t('abroad.notAgreed', locale)}</span> : null}
              </li>
            );
          })}
        </ul>
        {both ? (
          <>
            {change.outcome?.ok ? null : <p>{t('abroad.holdsBoth', locale)}</p>}
            <CopyLine label={t('abroad.yourAddress', locale)} locale={locale} value={address} />
          </>
        ) : (
          <>
            <WaitButton busy={props.changes.busy} className="abroad-button abroad-quiet" locale={locale} onClick={() => void agree()} variant="outline" wait={change.wait}>
              {t('abroad.agreeAction', locale)}
            </WaitButton>
            <p className="st-quiet">{t('abroad.agreeCost', locale)}</p>
          </>
        )}
      </>
    );
  };

  return (
    <section aria-labelledby="abroad-coins" className="abroad-part">
      <h2 id="abroad-coins">{t('abroad.coinsTitle', locale)}</h2>
      <p>{t('abroad.coinsIntro', locale)}</p>
      {inside()}
      <OutcomeLine locale={locale} outcome={change.outcome} />
      {props.held}
    </section>
  );
}
