import type { AwarenessAPI, UserId } from '@repo/ai/bridge';
import type { PresenceProvider } from '@repo/renderer';

export function createAwarenessAPI(presence: PresenceProvider): AwarenessAPI {
  return {
    set<T>(key: string, value: T | null): void {
      presence.setSharedKey(key, value);
    },
    setLocal<T>(key: string, value: T | null): void {
      presence.setLocalKey(key, value);
    },
    read(): Map<UserId, Record<string, unknown>> {
      const out = new Map<UserId, Record<string, unknown>>();
      for (const [userId, keyed] of presence.getKeyedPresences()) {
        out.set(userId, { ...keyed });
      }
      return out;
    },
  };
}
