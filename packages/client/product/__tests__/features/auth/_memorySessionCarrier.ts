import type { SessionCarrier } from '@/platform';

/**
 * A bearer carrier whose "Keychain" is one variable. It outlives the session built over it, so a
 * test can construct a second session over the same carrier — which is exactly what an app
 * restart is: fresh memory, the same host-kept refresh token.
 */
export function createMemorySessionCarrier(initial: string | null = null) {
  let stored = initial;
  const saved: string[] = [];
  const carrier: Extract<SessionCarrier, { kind: 'bearer' }> = Object.freeze({
    kind: 'bearer',
    loadRefreshToken: async () => stored,
    async saveRefreshToken(token: string) {
      saved.push(token);
      stored = token;
    },
    async clearRefreshToken() {
      stored = null;
    },
  });
  return {
    carrier,
    stored: () => stored,
    /** Every token ever written, in order — the rotation history. */
    saved,
  };
}
