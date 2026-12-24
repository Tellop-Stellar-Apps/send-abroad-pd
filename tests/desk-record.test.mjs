/**
 * The one record this app keeps: which wallet is the exchange desk
 * (`lib/data/index.js`), and the address that saves it (`app/api/desk/route.js`).
 *
 * Held here: the app starts with no desk, and reading never makes one; a save
 * names the desk and a second save changes that same desk; only the app's owner
 * may, as the host names them and never as the request does; a body sent as
 * anything but JSON is refused before it is read; and a wallet that is not a
 * Stellar address is refused with words in both languages.
 *
 * The store is a throwaway one in the system's temporary folder
 * (`APP_DATA_FILE`), removed afterwards. Nothing here reaches the network.
 */

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { after, afterEach, test } from 'node:test';

import { MESSAGES } from '../lib/i18n/index.js';
import { CONTRACT_ID, FRIEND, WALLET } from './fixtures/stellar/fake-network.mjs';

const scratch = mkdtempSync(path.join(os.tmpdir(), 'desk-record-checks-'));
const startedIn = process.cwd();
process.chdir(path.join(import.meta.dirname, '..'));
process.env.APP_DATA_FILE = path.join(scratch, 'app.db');

const { DESK_OWNER_ID, DataError, closeStorage, findDeskFor, saveDeskFor } = await import('../lib/data/index.js');
const deskRoute = await import('../app/api/desk/route.js');

/** Where the host says who is using the app; with none, the app is on its owner's own computer. */
const PERSON = Symbol.for('tellop.person');

afterEach(() => {
  delete globalThis[PERSON];
});

after(async () => {
  await closeStorage();
  process.chdir(startedIn);
  rmSync(scratch, { recursive: true, force: true });
});

const ADDRESS = WALLET.publicKey();
const OTHER = FRIEND.publicKey();
const VISITOR_ID = `p_${'v'.repeat(22)}`;

const send = (body, headers = { 'content-type': 'application/json' }) =>
  deskRoute.POST(new Request('http://app.invalid/api/desk', { method: 'POST', headers, body }));
const save = (body) => send(JSON.stringify(body));

function assertHasWords(messageKey) {
  for (const locale of ['en', 'tr']) assert.equal(typeof MESSAGES[locale][messageKey], 'string', `${locale} has no words for ${messageKey}`);
}

async function assertRefused(answer, status, messageKey) {
  assert.equal(answer.status, status);
  assert.deepEqual(await answer.json(), { problem: messageKey });
  assert.equal(answer.headers.get('access-control-allow-origin'), null);
  assertHasWords(messageKey);
}

// These run in the order they are written: the store starts empty.

test('the app starts with no desk, and looking for one does not make one', async () => {
  assert.equal(DESK_OWNER_ID, 'owner');
  assert.equal(await findDeskFor(DESK_OWNER_ID), undefined);
  assert.equal(await findDeskFor(DESK_OWNER_ID), undefined);
});

test('anyone but the owner is refused, and no desk is named', async () => {
  const others = [
    { id: VISITOR_ID, name: null, role: 'member' },
    { id: VISITOR_ID, name: 'Deniz', role: 'viewer' },
    { id: VISITOR_ID, name: 'Deniz', role: 'helper' },
    // The owner while they look at the app as a member or a viewer.
    { id: 'owner', name: 'Ayşe', role: 'member', preview: true },
    { id: 'owner', name: 'Ayşe', role: 'viewer', preview: true },
  ];
  for (const person of others) {
    globalThis[PERSON] = async () => person;
    await assertRefused(await save({ walletAddress: ADDRESS }), 403, 'error.cannotChange');
    // Saying in the request that one is the owner changes nothing.
    await assertRefused(await save({ walletAddress: ADDRESS, ownerId: 'owner', role: 'owner' }), 403, 'error.cannotChange');
    assert.equal(await findDeskFor(DESK_OWNER_ID), undefined, person.role);
    assert.equal(await findDeskFor(person.id), undefined, person.role);
  }
});

test('a body sent as anything but JSON is refused before it is read, and nothing is saved', async () => {
  // A page on another website can send plain text or a form here without asking first; never JSON.
  const body = JSON.stringify({ walletAddress: ADDRESS });
  for (const type of ['text/plain', 'text/plain;charset=UTF-8', 'application/x-www-form-urlencoded', 'multipart/form-data; boundary=x', 'application/jsonx']) {
    await assertRefused(await send(body, { 'content-type': type }), 415, 'error.saveRefused');
  }
  await assertRefused(await send(new TextEncoder().encode(body), {}), 415, 'error.saveRefused');
  await assertRefused(await send('{"walletAddress":'), 400, 'error.saveRefused');
  assert.equal(await findDeskFor(DESK_OWNER_ID), undefined);
});

test('the owner names the desk, on their own computer and online, and a second save changes that same desk', async () => {
  // On the owner's own computer no host answers: the one person is the owner.
  const first = await save({ walletAddress: ` ${ADDRESS} ` });
  assert.equal(first.status, 200);
  assert.deepEqual(await first.json(), { desk: { walletAddress: ADDRESS } });
  assert.equal(first.headers.get('access-control-allow-origin'), null);
  assert.equal(first.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await findDeskFor(DESK_OWNER_ID), { ownerId: 'owner', walletAddress: ADDRESS });

  // Online the host names the owner; whoever the request names is not looked at.
  globalThis[PERSON] = async () => ({ id: 'owner', name: 'Ayşe Yılmaz', role: 'owner' });
  assert.equal((await save({ walletAddress: OTHER, ownerId: VISITOR_ID })).status, 200);
  assert.deepEqual(await findDeskFor(DESK_OWNER_ID), { ownerId: 'owner', walletAddress: OTHER });
  assert.equal(await findDeskFor(VISITOR_ID), undefined);
});

test('a wallet that is not a Stellar address is refused, and the desk stays as it was', async () => {
  const before = await findDeskFor(DESK_OWNER_ID);
  const wrong = [
    '',
    'my wallet',
    ADDRESS.toLowerCase(),
    ADDRESS.slice(0, 55),
    `${ADDRESS}A`,
    // One character changed: its own check digits no longer match.
    `${ADDRESS.slice(0, 55)}${ADDRESS.endsWith('A') ? 'B' : 'A'}`,
    // A contract's address is not a wallet.
    CONTRACT_ID,
    undefined,
    42,
  ];
  for (const walletAddress of wrong) await assertRefused(await save({ walletAddress }), 400, 'error.stellarInvalidAddress');
  for (const body of [null, 'a desk', 7, []]) await assertRefused(await save(body), 400, 'error.stellarInvalidAddress');
  assert.deepEqual(await findDeskFor(DESK_OWNER_ID), before);
});

test('a desk always belongs to somebody', async () => {
  for (const nobody of ['', '   ', undefined, null, 7]) {
    for (const work of [() => findDeskFor(nobody), () => saveDeskFor(nobody, { walletAddress: ADDRESS })]) {
      await assert.rejects(work, (error) => error instanceof DataError && error.messageKey === 'error.ownerMissing');
    }
  }
  assertHasWords('error.ownerMissing');
});

test('the address answers a save only: no reading, and no question from another website', () => {
  assert.deepEqual(Object.keys(deskRoute).sort(), ['OPTIONS', 'POST', 'dynamic']);
  const asked = deskRoute.OPTIONS();
  assert.equal(asked.status, 405);
  assert.equal(asked.headers.get('access-control-allow-origin'), null);
  assert.equal(asked.headers.get('allow'), 'POST');
});
