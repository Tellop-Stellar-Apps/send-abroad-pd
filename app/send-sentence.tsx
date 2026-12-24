/**
 * The form as one sentence: who receives how much of which currency, and what
 * is paid with. Each language puts the fields in its own order: the sentence in
 * its words file names them (`{name}`, `{amount}`, `{gets}`, `{pays}`).
 */

import { Fragment } from 'react';
import type { ReactNode } from 'react';

import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import { COINS } from '../lib/send-abroad/prices.ts';
import type { Currency } from '../lib/send-abroad/prices.ts';

import { currencyWords } from './exchange-words.ts';

export type Draft = {
  /** What the payer calls the receiver. It stays on the page. */
  readonly name: string;
  readonly amount: string;
  readonly receive: Currency;
  readonly payWith: Currency;
  /** The receiver's address, as typed. */
  readonly to: string;
};

export const NAME_MOST = 24;

const CURRENCIES: readonly Currency[] = ['xlm', ...COINS];

function Sentence({ words, fields }: { readonly words: string; readonly fields: Readonly<Record<string, ReactNode>> }) {
  // Every second piece is a field's name.
  return words.split(/\{(\w+)\}/u).map((piece, at) => <Fragment key={`${at}`}>{at % 2 === 1 ? fields[piece] : piece}</Fragment>);
}

function CurrencyChoice(props: { readonly label: string; readonly value: Currency; readonly onChoose: (currency: Currency) => void; readonly locale: Locale }) {
  return (
    <NativeSelect
      aria-label={props.label}
      className="abroad-choice"
      onChange={(event: { readonly target: { readonly value: string } }) => {
        const chosen = CURRENCIES.find((currency) => currency === event.target.value);
        if (chosen !== undefined) props.onChoose(chosen);
      }}
      value={props.value}
    >
      {CURRENCIES.map((currency) => (
        <NativeSelectOption className="abroad-option" key={currency} value={currency}>
          {currencyWords(currency, props.locale)}
        </NativeSelectOption>
      ))}
    </NativeSelect>
  );
}

export function SendSentence(props: { readonly draft: Draft; readonly onDraft: (change: Partial<Draft>) => void; readonly amountProblem: string | null; readonly locale: Locale }) {
  const { draft, onDraft, locale } = props;
  return (
    <div className="abroad-sentence">
      <div className="abroad-line">
        <Sentence
          fields={{
            name: (
              <Input
                aria-label={t('abroad.nameLabel', locale)}
                autoComplete="off"
                className="abroad-word"
                maxLength={NAME_MOST}
                onChange={(event) => onDraft({ name: event.target.value })}
                value={draft.name}
              />
            ),
            amount: (
              <Input
                aria-describedby={props.amountProblem === null ? undefined : 'abroad-amount-problem'}
                aria-invalid={props.amountProblem !== null}
                aria-label={t('abroad.amountLabel', locale)}
                autoComplete="off"
                className="abroad-word abroad-word-amount"
                inputMode="decimal"
                maxLength={20}
                onChange={(event) => onDraft({ amount: event.target.value })}
                value={draft.amount}
              />
            ),
            gets: <CurrencyChoice label={t('abroad.getsLabel', locale)} locale={locale} onChoose={(receive) => onDraft({ receive })} value={draft.receive} />,
          }}
          words={t('abroad.sentenceGets', locale)}
        />
      </div>
      <div className="abroad-line">
        <Sentence
          fields={{ pays: <CurrencyChoice label={t('abroad.paysLabel', locale)} locale={locale} onChoose={(payWith) => onDraft({ payWith })} value={draft.payWith} /> }}
          words={t('abroad.sentencePays', locale)}
        />
      </div>
      {props.amountProblem === null ? null : (
        <p className="abroad-problem" id="abroad-amount-problem" role="alert">
          {props.amountProblem}
        </p>
      )}
    </div>
  );
}
