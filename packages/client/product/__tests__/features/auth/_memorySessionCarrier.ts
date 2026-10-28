import type { SessionCarrier } from '@/platform';

type SystemBrowser = (
  startUrl: string,
  signal: AbortSignal,
) => Promise<Readonly<{ code: string }> | null>;

/**
 * A bearer carrier whose "Keychain" is one variable. It outlives the session built over it, so a
 * test can construct a second session over the same carrier — which is exactly what an app
 * restart is: fresh memory, the same host-kept refresh token.
 *
 * Its "system browser" is whatever the test installs with `useBrowser`; by default the user
 * closes it without finishing.
 */
export function createMemorySessionCarrier(initial: string | null = null) {
  let stored = initial;
  const saved: string[] = [];
  const opened: string[] = [];
  let browser: SystemBrowser = async () => null;
  const carrier: Extract<SessionCarrier, { kind: 'bearer' }> = Object.freeze({
    kind: 'bearer',
    loadRefreshToken: async () => stored,
    async saveRefreshToken(token: string) {
      saved.push(token);
      stored = token;
    },
    async compareExchangeRefreshToken(expected, replacement) {
      if (stored !== expected) return false;
      stored = replacement;
      if (replacement !== null) saved.push(replacement);
      return true;
    },
    async clearRefreshToken() {
      stored = null;
    },
    openProviderSignIn(startUrl: string, signal: AbortSignal) {
      opened.push(startUrl);
      return browser(startUrl, signal);
    },
  });
  return {
    carrier,
    stored: () => stored,
    /** Every token ever written, in order — the rotation history. */
    saved,
    /** Every start URL handed to the system browser. */
    opened,
    useBrowser(next: SystemBrowser) {
      browser = next;
    },
  };
}
