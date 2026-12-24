/** The connected wallet's last payments, each with what was paid and what arrived. */

import { formatDate, formatTime } from '../lib/format.js';
import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import type { Payment } from '../lib/stellar/exchange.ts';
import { explorerTxUrl } from '../lib/stellar/network.ts';

import { NoticeLine } from './notice-line.tsx';
import type { Reading } from './reading.ts';
import { amountWords } from './route-view.ts';
import { shortAddress } from './short-address.ts';
import { problemWords } from './stellar-problems.ts';

function PaymentLine({ payment, locale }: { readonly payment: Payment; readonly locale: Locale }) {
  const words = {
    other: shortAddress(payment.other),
    paid: amountWords(payment.paid.stroops, payment.paid.currency, locale),
    received: amountWords(payment.received.stroops, payment.received.currency, locale),
  };
  const at = payment.at === null ? null : new Date(payment.at * 1000);
  const link = explorerTxUrl(payment.hash);
  return (
    <li data-way={payment.way}>
      <p>{payment.way === 'sent' ? t('abroad.paymentSent', locale, words) : t('abroad.paymentReceived', locale, words)}</p>
      <p className="st-quiet">
        {at === null ? null : <span>{`${formatDate(at, locale)}, ${formatTime(at, locale)}`}</span>}
        {link === null ? null : (
          <a className="st-link" href={link} rel="noopener noreferrer" target="_blank">
            {t('wallet.seeOnExplorer', locale)}
          </a>
        )}
      </p>
    </li>
  );
}

export function PaymentsList({ payments, connected, locale }: { readonly payments: Reading<{ readonly payments: readonly Payment[] }>; readonly connected: boolean; readonly locale: Locale }) {
  const inside = () => {
    if (payments.kind === 'off') return <p>{connected ? t('abroad.paymentsNoDesk', locale) : t('abroad.paymentsConnect', locale)}</p>;
    if (payments.kind === 'reading') return <p role="status">{t('abroad.paymentsReading', locale)}</p>;
    if (payments.kind === 'problem') return <NoticeLine kind="refused">{problemWords(payments.reason, locale)}</NoticeLine>;
    if (payments.value.payments.length === 0) return <p>{t('abroad.paymentsNone', locale)}</p>;
    return (
      <ul className="abroad-payments">
        {payments.value.payments.map((payment) => (
          <PaymentLine key={payment.id} locale={locale} payment={payment} />
        ))}
      </ul>
    );
  };
  return (
    <section aria-labelledby="abroad-payments" className="abroad-part">
      <h2 id="abroad-payments">{t('abroad.paymentsTitle', locale)}</h2>
      {inside()}
    </section>
  );
}
