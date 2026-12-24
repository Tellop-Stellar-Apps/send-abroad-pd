import { Badge } from '@/components/ui/badge';

import { DESK_OWNER_ID, findDeskFor } from '../lib/data/index.js';
import { BACK_TO_OWNER, currentPerson } from '../lib/data/person.js';
import { getLocale, t } from '../lib/i18n/index.js';

import { ExchangeArea } from './exchange-area.tsx';

/**
 * Send Abroad's only page. The app has no contract: `lib/stellar/exchange.ts`
 * uses the exchange that is built into Stellar. This server code reads the one
 * thing the app keeps, which wallet is its exchange desk, and who is looking:
 * only the app's owner names the desk. It reaches no network and saves nothing.
 *
 * `data-tellop-app-marker` is what Tellop looks for to know that the page has
 * really drawn. Keep it on the outermost element.
 */
export const dynamic = 'force-dynamic';

export default async function Page() {
  const locale = getLocale();
  const person = await currentPerson();
  const desk = await findDeskFor(DESK_OWNER_ID);
  return (
    <main className="abroad-page" data-tellop-app-marker="ok">
      <ExchangeArea desk={desk?.walletAddress ?? null} isOwner={person.role === 'owner'} locale={locale}>
        <header className="abroad-masthead">
          <div>
            <h1>{t('app.title', locale)}</h1>
            <p>{t('app.tagline', locale)}</p>
          </div>
          <Badge className="abroad-network" variant="outline">
            {t('stellar.testNetwork', locale)}
          </Badge>
        </header>
      </ExchangeArea>

      <footer className="abroad-shell abroad-know">
        <section aria-labelledby="abroad-try">
          <h2 id="abroad-try">{t('abroad.tryTitle', locale)}</h2>
          <ol>
            <li>{t('abroad.try1', locale)}</li>
            <li>{t('abroad.try2', locale)}</li>
            <li>{t('abroad.try3', locale)}</li>
          </ol>
          <p>{t('abroad.tryChange', locale)}</p>
        </section>
        <section aria-labelledby="abroad-know">
          <h2 id="abroad-know">{t('abroad.knowTitle', locale)}</h2>
          <ul>
            <li>{t('abroad.knowCoins', locale)}</li>
            <li>{t('abroad.knowPrice', locale)}</li>
            <li>{t('abroad.knowClosed', locale)}</li>
            <li>{t('abroad.knowPublic', locale)}</li>
            <li>{t('abroad.knowFee', locale)}</li>
          </ul>
          <p>{t('stellar.testMoneyApp', locale)}</p>
        </section>
        {person.preview ? (
          <a className="st-link" href={BACK_TO_OWNER}>
            {t('abroad.backToOwner', locale)}
          </a>
        ) : null}
      </footer>
    </main>
  );
}
