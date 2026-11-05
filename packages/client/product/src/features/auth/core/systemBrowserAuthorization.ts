import { createPkcePair } from '../pkce';

export const SYSTEM_BROWSER_AUTHORIZATION_WINDOW_MS = 5 * 60_000;

/** Transport proof only: callers decide whether a returned code signs in or connects an account. */
export async function authorizeInSystemBrowser({
  start,
  open,
  signal,
}: {
  start(challenge: string, signal: AbortSignal): Promise<string>;
  open(
    url: string,
    signal: AbortSignal,
  ): Promise<Readonly<{ code: string }> | null>;
  signal?: AbortSignal;
}): Promise<Readonly<{ code: string; codeVerifier: string }> | null> {
  if (signal?.aborted) return null;
  const attempt = new AbortController();
  const abort = () => attempt.abort();
  signal?.addEventListener('abort', abort, { once: true });
  const timeout = setTimeout(abort, SYSTEM_BROWSER_AUTHORIZATION_WINDOW_MS);
  const abandoned = new Promise<null>((resolve) => {
    attempt.signal.addEventListener('abort', () => resolve(null), {
      once: true,
    });
  });
  try {
    const pkce = await createPkcePair();
    if (signal?.aborted || attempt.signal.aborted) return null;
    const url = await Promise.race([
      start(pkce.challenge, attempt.signal),
      abandoned,
    ]);
    if (url === null || attempt.signal.aborted) return null;
    let returned: Readonly<{ code: string }> | null;
    try {
      // A platform that misses cancellation still cannot retain this attempt's verifier.
      returned = await Promise.race([open(url, attempt.signal), abandoned]);
    } catch {
      returned = null;
    }
    if (!returned || attempt.signal.aborted) return null;
    return { code: returned.code, codeVerifier: pkce.verifier };
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', abort);
    attempt.abort();
  }
}
