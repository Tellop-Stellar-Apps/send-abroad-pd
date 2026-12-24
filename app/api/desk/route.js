import { DataError, saveDeskFor } from '../../../lib/data/index.js';
import { currentPerson } from '../../../lib/data/person.js';

/**
 * The exchange desk, saved: the address of the wallet that is the desk.
 *
 * Only the app's owner names the desk or changes it. Who is asking is what
 * the host says (`currentPerson()`), never anything the request carries, and
 * anyone whose role is not `owner` is refused with `error.cannotChange`: a
 * member, a viewer, a helper, and the owner while they look at the app in a
 * lower role. The first page reads the desk on the server (`findDeskFor`), so
 * this address answers no reading.
 *
 * A change is read only from a body sent as `application/json` (AGENTS.md
 * rule 3): a page on another website can send plain text or a form here
 * without asking first, but never JSON, so anything else is refused with 415
 * before it is read. No answer carries a sharing header for other websites.
 *
 * Refusals travel as message keys, never as sentences: the words are chosen in
 * the reader's language where they are shown.
 */
export const dynamic = 'force-dynamic';

/**
 * @param {unknown} body
 * @param {number} status
 */
function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}

/** @param {unknown} error */
function refusal(error) {
  if (error instanceof DataError) return json({ problem: error.messageKey }, error.messageKey === 'error.saveUnconfirmed' ? 503 : 400);
  return json({ problem: 'error.saveFailed' }, 500);
}

/** @param {Request} request */
function sentAsJson(request) {
  return request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() === 'application/json';
}

/** @param {Request} request */
export async function POST(request) {
  if (!sentAsJson(request)) return json({ problem: 'error.saveRefused' }, 415);
  /** @type {unknown} */
  let payload;
  try {
    payload = await request.json();
  } catch {
    return json({ problem: 'error.saveRefused' }, 400);
  }
  const body = /** @type {{ walletAddress?: unknown }} */ (payload ?? {});
  try {
    const person = await currentPerson();
    if (person.role !== 'owner') return json({ problem: 'error.cannotChange' }, 403);
    const desk = await saveDeskFor(person.id, { walletAddress: body.walletAddress });
    return json({ desk: { walletAddress: desk.walletAddress } });
  } catch (error) {
    return refusal(error);
  }
}

/**
 * No cross-origin preflight is answered. Same-origin requests never send one,
 * so this costs the app nothing and closes the door explicitly.
 */
export function OPTIONS() {
  return new Response(null, { status: 405, headers: { allow: 'POST' } });
}
