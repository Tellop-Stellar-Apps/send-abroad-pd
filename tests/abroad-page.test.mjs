/**
 * What Send Abroad's page is made of, without a press: what the server hands to
 * it, how amounts are written for a reader, the route at fixed prices, the
 * sentence in each language, and the answer of the app's own address for the desk.
 */

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { after, afterEach, test } from 'node:test';

import { DESK, stroops } from './fixtures/exchange/world.mjs';
// First: it teaches Node to read the app's components.
import './fixtures/press/page.mjs';

const scratch = mkdtempSync(path.join(os.tmpdir(), 'abroad-page-checks-'));
process.env.APP_DATA_FILE = path.join(scratch, 'app.db');

const { closeStorage, saveDeskFor, DESK_OWNER_ID } = await import('../lib/data/index.js');
const { default: Page } = await import('../app/page.tsx');
const { ExchangeArea } = await import('../app/exchange-area.tsx');
const { exampleRoute, exactly, quotedRoute, readable, readablePrice, unpricedRoute } = await import('../app/route-view.ts');
const { saveDesk } = await import('../app/save-desk.ts');
const { MESSAGES } = await import('../lib/i18n/index.js');

const PERSON = Symbol.for('tellop.person');
const realFetch = globalThis.fetch;

afterEach(() => {
  delete globalThis[PERSON];
  globalThis.fetch = realFetch;
});
after(async () => {
  await closeStorage();
  rmSync(scratch, { recursive: true, force: true });
});

test('the server hands over the desk it keeps and who is looking, and asks no network', async () => {
  globalThis.fetch = () => assert.fail('the server asked the network');
  const handed = async () => (await Page()).props.children.find(({ type }) => type === ExchangeArea).props;
  assert.deepEqual([(await handed()).desk, (await handed()).isOwner], [null, true]);
  await saveDeskFor(DESK_OWNER_ID, { walletAddress: DESK });
  assert.equal((await handed()).desk, DESK);
  globalThis[PERSON] = () => ({ id: `p_${'v'.repeat(22)}`, name: null, role: 'member' });
  assert.deepEqual([(await handed()).desk, (await handed()).isOwner], [DESK, false]);
});

test('what a payment costs is never written smaller than it is', () => {
  for (const [paid, shown] of [
    ['25.5050506', '25.51'],
    ['25.51', '25.51'],
    ['25.5100001', '25.52'],
    ['1', '1'],
    ['0.9999999', '0.9999999'],
    ['0.0000001', '0.0000001'],
    ['1234.991', '1,235'],
  ]) {
    assert.equal(exactly(readable(stroops(paid)), 'en'), shown, paid);
    assert.ok(readable(stroops(paid)) >= stroops(paid));
  }
  assert.equal(exactly(readablePrice(stroops('2.5505051')), 'tr'), '2,5505');
  assert.equal(exactly(readablePrice(stroops('2.02')), 'en'), '2.02');
});

test('the route at fixed prices has the stops, the limit and the price of one', () => {
  const written = ({ stops, price }) => [stops.map(({ currency, stroops: of }) => [currency, exactly(of, 'en')]), exactly(price.one, 'en'), exactly(price.most, 'en')];
  assert.deepEqual(written(exampleRoute('sunny', 'snowy', stroops('10'))), [
    [['sunny', '25.5050506'], ['xlm', '50.5'], ['snowy', '10']],
    '2.5505051',
    '25.7601012',
  ]);
  assert.deepEqual(written(exampleRoute('snowy', 'xlm', stroops('99'))), [[['snowy', '20'], ['xlm', '99']], '0.2020203', '20.2']);
  // Nothing is exchanged: what leaves is what arrives, with nothing on top.
  assert.deepEqual(written(exampleRoute('xlm', 'xlm', stroops('7'))), [[['xlm', '7'], ['xlm', '7']], '1', '7']);
  assert.deepEqual(unpricedRoute('none', 'sunny', 'snowy', stroops('10')).stops.map((stop) => stop.stroops), [null, null, stroops('10')]);
  assert.equal(unpricedRoute('asking', 'sunny', 'sunny', null).stops.length, 2);
});

test('a cheaper price has its own price of one, and keeps the unknown amount unknown', () => {
  const quote = { payWith: 'sunny', receive: 'snowy', receives: stroops('10'), pays: stroops('20.2020203'), most: stroops('20.4040406'), cheaper: true, stops: [{ currency: 'sunny', stroops: stroops('20.2020203') }, { currency: 'xlm', stroops: null }, { currency: 'snowy', stroops: stroops('10') }] };
  const { price, stops, cheaper } = quotedRoute(quote);
  assert.deepEqual([exactly(price.one, 'en'), price.most, stops[1].stroops, cheaper], ['2.020202', quote.most, null, true]);
});

test('in every language the sentence has a place for each of its fields', () => {
  for (const [locale, words] of Object.entries(MESSAGES)) {
    const has = (key) => [...(words[key] ?? MESSAGES.en[key]).matchAll(/\{(\w+)\}/gu)].map(([, name]) => name).sort();
    assert.deepEqual(has('abroad.sentenceGets'), ['amount', 'gets', 'name'], locale);
    assert.deepEqual(has('abroad.sentencePays'), ['pays'], locale);
  }
});

test('naming the desk says what the app answered, and a silent app is not a success', async () => {
  const answers = async (respond) => {
    globalThis.fetch = respond;
    return saveDesk(DESK);
  };
  let sent;
  assert.deepEqual(await answers(async (url, init) => { sent = [url, init.method, init.headers['content-type'], init.body]; return Response.json({ desk: { walletAddress: DESK } }); }), { ok: true, walletAddress: DESK });
  assert.deepEqual(sent, ['/api/desk', 'POST', 'application/json', JSON.stringify({ walletAddress: DESK })]);
  assert.deepEqual(await answers(async () => Response.json({ problem: 'error.cannotChange' }, { status: 403 })), { ok: false, problem: 'error.cannotChange' });
  assert.deepEqual(await answers(async () => new Response('gone', { status: 502 })), { ok: false, problem: 'error.saveFailed' });
  assert.deepEqual(await answers(async () => { throw new TypeError('no answer'); }), { ok: false, problem: 'error.saveFailed' });
});

test('only “Send” sends the form: the wallet card stands inside it, and its buttons do not', async () => {
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { WaitButton } = await import('../app/wallet-card.tsx');
  const drawn = (props) => renderToStaticMarkup(createElement(WaitButton, { wait: null, locale: 'en', busy: false, ...props }, 'Press'));
  assert.match(drawn({ onClick() {} }), /<button[^>]* type="button"/u);
  assert.match(drawn({ type: 'submit' }), /<button[^>]* type="submit"/u);
});
