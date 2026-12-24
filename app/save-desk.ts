/** Names a wallet as the app's exchange desk, through `app/api/desk/route.js`. Only the app's owner may. */

export type DeskSaved = { readonly ok: true; readonly walletAddress: string } | { readonly ok: false; /** A message key. */ readonly problem: string };

export async function saveDesk(walletAddress: string): Promise<DeskSaved> {
  try {
    const response = await fetch('/api/desk', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ walletAddress }) });
    const answer = (await response.json()) as { readonly desk?: { readonly walletAddress?: unknown }; readonly problem?: unknown };
    const saved = answer.desk?.walletAddress;
    if (response.ok && typeof saved === 'string') return { ok: true, walletAddress: saved };
    return { ok: false, problem: typeof answer.problem === 'string' ? answer.problem : 'error.saveFailed' };
  } catch {
    // The app gave no answer: it may have been stopped.
    return { ok: false, problem: 'error.saveFailed' };
  }
}
