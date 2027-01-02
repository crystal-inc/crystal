/**
 * The host half of a provider sign-in in the packaged app: open the server's start URL in the
 * system browser, then wait for the server to hand the result back through the
 * `crystal-auth://callback?code=…` deep link.
 *
 * Any application can register a URL scheme, so a deep link is untrusted input. It is only ever
 * a one-time code, useless without the PKCE verifier the product holds, but the host still
 * accepts exactly one shape, and only while an attempt is waiting for it.
 *
 * Every build registers its own scheme (`crystal-auth` for the release, `crystal-auth-dev-<id>`
 * for a development or E2E build) and names it in the start URL (`scheme`), so the server returns
 * the code to this app rather than to whichever installed Crystal macOS picks for the scheme.
 */

const CALLBACK_SCHEME =
  import.meta.env.VITE_NATIVE_AUTH_SCHEME || 'crystal-auth';
const CALLBACK_PROTOCOL = `${CALLBACK_SCHEME}:`;
const CALLBACK_HOST = 'callback';
const MAX_CODE_LENGTH = 512;

export interface ProviderSignInPorts {
  /** Opens a URL in the user's default browser. */
  openUrl(url: string): Promise<void>;
  /** Delivers every URL the OS opens the app with, until the returned function is called. */
  onOpenUrl(handler: (urls: string[]) => void): Promise<() => void>;
}

/**
 * The code a well-formed callback carries, or `null` for anything else. A start that names its
 * attempt is answered only by a callback naming the same one.
 */
export function callbackCode(
  link: string,
  attempt: string | null = null,
): string | null {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return null;
  }
  if (url.protocol !== CALLBACK_PROTOCOL || url.host !== CALLBACK_HOST)
    return null;
  if (url.searchParams.get('attempt') !== attempt) return null;
  const code = url.searchParams.get('code');
  return code !== null && code.length > 0 && code.length <= MAX_CODE_LENGTH
    ? code
    : null;
}

/** The start URL naming this build's scheme, for the server's callback. */
function withCallbackScheme(startUrl: string): string {
  const url = new URL(startUrl);
  url.searchParams.set('scheme', CALLBACK_SCHEME);
  return url.toString();
}

export function createProviderSignIn(ports: ProviderSignInPorts) {
  // Only the newest attempt waits: starting another one means the user gave up on the first,
  // and a code arriving late for it must not be redeemed by the newer one's verifier either.
  let supersede: (() => void) | null = null;

  return async function openProviderSignIn(
    startUrl: string,
    signal: AbortSignal,
  ): Promise<Readonly<{ code: string }> | null> {
    supersede?.();
    if (signal.aborted) return null;

    let settle!: (result: Readonly<{ code: string }> | null) => void;
    const outcome = new Promise<Readonly<{ code: string }> | null>(
      (resolve) => {
        settle = resolve;
      },
    );
    let settled = false;
    const finish = (result: Readonly<{ code: string }> | null) => {
      if (settled) return;
      settled = true;
      settle(result);
    };
    const abandon = () => finish(null);
    supersede = abandon;
    signal.addEventListener('abort', abandon, { once: true });

    // Listening BEFORE the browser opens: a fast provider (an existing session there) can
    // redirect back before an `openUrl` call has even resolved.
    const asked = new URL(startUrl).searchParams.get('attempt');
    const stopListening = await ports.onOpenUrl((urls) => {
      for (const link of urls) {
        const code = callbackCode(link, asked);
        if (code !== null) {
          finish(Object.freeze({ code }));
          return;
        }
      }
    });
    try {
      if (!settled) await ports.openUrl(withCallbackScheme(startUrl));
      return await outcome;
    } catch {
      return null;
    } finally {
      stopListening();
      signal.removeEventListener('abort', abandon);
      if (supersede === abandon) supersede = null;
    }
  };
}
