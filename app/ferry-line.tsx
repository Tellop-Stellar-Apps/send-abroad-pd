/**
 * The payment's way, drawn as a ferry line: a stop for each currency, what is
 * swapped where, the price of one, and the most that may leave the wallet. The
 * ferry waits at the first stop, sails while a payment is under way and lies at
 * the last one when it arrived. It only draws what `route-view.ts` worked out.
 */

import { Anchor, Snowflake, Sun } from 'lucide-react';
import type { ReactNode } from 'react';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import type { Currency } from '../lib/send-abroad/prices.ts';
import { STROOPS_PER_UNIT } from '../lib/stellar/network.ts';

import { currencyWords } from './exchange-words.ts';
import { amountWords, exactly, readable, readablePrice } from './route-view.ts';
import type { RouteStop, RouteView } from './route-view.ts';

export type FerryPlace = 'waiting' | 'sailing' | 'arrived';

export function CurrencyMark({ currency }: { readonly currency: Currency }) {
  if (currency === 'sunny') return <Sun aria-hidden="true" />;
  return currency === 'snowy' ? <Snowflake aria-hidden="true" /> : <Anchor aria-hidden="true" />;
}

function Ferry() {
  return (
    <svg aria-hidden="true" className="abroad-ferry" viewBox="0 0 96 52">
      <path className="abroad-ferry-smoke" d="M66 9c4-6 10 0 14-5" />
      <path className="abroad-ferry-funnel" d="M56 10h9v13h-9z" />
      <path className="abroad-ferry-cabin" d="M24 21h46l5 12H20z" />
      <path className="abroad-ferry-windows" d="M31 27h5m6 0h5m6 0h5" />
      <path className="abroad-ferry-hull" d="M5 33h86l-9 15H15z" />
    </svg>
  );
}

function tagWords(kind: RouteView['kind'], locale: Locale): string {
  if (kind === 'example') return t('abroad.tagExample', locale);
  if (kind === 'now') return t('abroad.tagNow', locale);
  return kind === 'asking' ? t('abroad.tagAsking', locale) : t('abroad.tagNone', locale);
}

function howWords(stops: readonly RouteStop[], locale: Locale): string {
  const pays = stops[0].currency;
  const gets = stops[stops.length - 1].currency;
  if (pays === gets) return t('abroad.howSame', locale);
  const names = { pays: currencyWords(pays, locale), gets: currencyWords(gets, locale) };
  return stops.length > 2 ? t('abroad.howTwo', locale, names) : t('abroad.howOne', locale, names);
}

function StopLabel(props: { readonly at: number; readonly last: number; readonly stop: RouteStop; readonly name: string; readonly locale: Locale }) {
  const { at, stop, locale } = props;
  if (at === props.last) return t('abroad.stopGets', locale, { name: props.name });
  const rounded = stop.stroops !== null && readable(stop.stroops) !== stop.stroops;
  if (at > 0) return rounded ? t('abroad.stopBetweenAbout', locale) : t('abroad.stopBetween', locale);
  return rounded ? t('abroad.stopPayAbout', locale) : t('abroad.stopPay', locale);
}

/** An amount in large digits. A long one is set smaller, and breaks only before its decimals. */
function Amount({ words }: { readonly words: string }) {
  const long = words.length > 9;
  const [, whole, decimals] = /^(.*\D)(\d+)$/u.exec(long ? words : '') ?? [];
  return (
    <strong className="abroad-stop-amount" data-long={long ? '' : undefined}>
      {whole === undefined ? (
        words
      ) : (
        <>
          {whole}
          <wbr />
          {decimals}
        </>
      )}
    </strong>
  );
}

export function FerryLine(props: { readonly view: RouteView; readonly name: string; readonly ferry: FerryPlace; readonly locale: Locale; /** Why there is no price. */ readonly children?: ReactNode }) {
  const { view, locale } = props;
  const { stops, price } = view;
  const last = stops.length - 1;
  const pays = stops[0].currency;
  const gets = stops[last].currency;
  const one = price === null ? null : readablePrice(price.one);
  return (
    <section aria-label={t('abroad.routeLabel', locale)} className="abroad-sea" data-ferry={props.ferry} data-route={view.kind}>
      <div className="abroad-shell">
        <p className="abroad-tag" role={view.kind === 'example' ? undefined : 'status'}>
          {tagWords(view.kind, locale)}
        </p>
        <div className="abroad-crossing" data-stops={stops.length}>
          <Ferry />
          <ol className="abroad-stops">
            {stops.map((stop, at) => (
              <li key={at === 0 ? 'first' : at === last ? 'last' : 'between'}>
                <span className="abroad-buoy" data-currency={stop.currency}>
                  <CurrencyMark currency={stop.currency} />
                </span>
                <span className="abroad-stop-label">
                  <StopLabel at={at} last={last} locale={locale} name={props.name} stop={stop} />
                </span>
                {stop.stroops === null ? (
                  <span aria-hidden="true" className="abroad-stop-amount">
                    {view.kind === 'asking' ? '…' : view.cheaper ? '?' : '–'}
                  </span>
                ) : (
                  <Amount words={exactly(at === last ? stop.stroops : readable(stop.stroops), locale)} />
                )}
                <span className="abroad-stop-coin">{currencyWords(stop.currency, locale, stop.stroops ?? undefined)}</span>
                {stop.stroops === null && view.cheaper ? <span className="abroad-stop-quiet">{t('abroad.stopNoAmount', locale)}</span> : null}
              </li>
            ))}
          </ol>
        </div>

        {props.children === undefined || props.children === null ? null : <div className="abroad-route-note">{props.children}</div>}

        {view.kind === 'none' ? null : (
          <div className="abroad-facts">
            {price === null || one === null || pays === gets ? null : (
              <dl>
                <div>
                  <dt>{t('abroad.priceOneLabel', locale)}</dt>
                  <dd>
                    {one === price.one
                      ? t('abroad.priceOne', locale, { one: amountWords(STROOPS_PER_UNIT, gets, locale), price: amountWords(one, pays, locale) })
                      : t('abroad.priceOneAbout', locale, { one: amountWords(STROOPS_PER_UNIT, gets, locale), price: amountWords(one, pays, locale) })}
                  </dd>
                </div>
                <div>
                  <dt>{t('abroad.mostLabel', locale)}</dt>
                  <dd>{amountWords(price.most, pays, locale)}</dd>
                  <dd className="abroad-most-why">{t('abroad.mostWhy', locale)}</dd>
                </div>
              </dl>
            )}
            <div className="abroad-how">
              {view.cheaper ? <p>{t('abroad.cheaper', locale)}</p> : null}
              <p>{howWords(stops, locale)}</p>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
