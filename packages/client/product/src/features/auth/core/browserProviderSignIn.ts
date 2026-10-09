import { PROVIDER_SIGN_IN_WINDOW_MS } from '../api/passwordAuthApi';

type ProviderWindow = Pick<Window, 'closed' | 'close'> & {
  readonly location: Pick<Location, 'origin' | 'pathname'>;
};
export type BrowserProviderResult =
  | 'returned'
  | 'blocked'
  | 'closed'
  | 'canceled'
  | 'timeout';
/** The opener owns the attempt. No resource credential leaves its existing router state. */
export function openBrowserProviderSignIn({
  startUrl,
  returnOrigin,
  signal,
  verifySession,
  open = (url) => window.open(url, '_blank', 'popup,width=520,height=720'),
}: {
  startUrl: string;
  returnOrigin: string;
  signal: AbortSignal;
  open?: (url: string) => ProviderWindow | null;
  /** A wake-up from current server cookie proof. The caller still bootstraps identity. */
  verifySession?: (signal: AbortSignal) => Promise<boolean>;
}): Promise<BrowserProviderResult> {
  if (signal.aborted) return Promise.resolve('canceled');
  const destination = new URL(startUrl);
  destination.searchParams.set('returnTo', returnOrigin);
  let popup: ProviderWindow | null;
  try {
    popup = open(destination.href);
  } catch {
    return Promise.resolve('blocked');
  }
  if (!popup) return Promise.resolve('blocked');
  const opened = popup;
  if (signal.aborted) {
    opened.close();
    return Promise.resolve('canceled');
  }
  return new Promise((resolve) => {
    let settled = false;
    let probing = false;
    const probe = new AbortController();
    const finish = (result: BrowserProviderResult) => {
      if (settled) return;
      settled = true;
      probe.abort();
      clearInterval(poll);
      clearTimeout(timeout);
      signal.removeEventListener('abort', abort);
      try {
        opened.close();
      } catch {
        /* A closed browser may no longer be accessible. */
      }
      resolve(result);
    };
    const abort = () => finish('canceled');
    const poll = setInterval(() => {
      if (opened.closed && !verifySession) {
        finish('closed');
        return;
      }
      try {
        if (
          opened.location.origin === returnOrigin &&
          opened.location.pathname === '/'
        )
          finish('returned');
      } catch {
        /* Provider navigation is cross-origin until it returns to the app. */
      }
      if (!settled && verifySession && !probing) {
        probing = true;
        void verifySession(probe.signal)
          .then((verified) => {
            if (!settled && !signal.aborted && verified) finish('returned');
          })
          .catch(() => {
            /* A failed passive read supplies no authority. */
          })
          .finally(() => {
            probing = false;
          });
      }
    }, 250);
    const timeout = setTimeout(
      () => finish('timeout'),
      PROVIDER_SIGN_IN_WINDOW_MS,
    );
    signal.addEventListener('abort', abort, { once: true });
  });
}
