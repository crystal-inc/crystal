import type { WorkspaceAwareness } from '@repo/workspace/surface';
import type { UserId } from '@repo/workspace';
import type { PresenceProvider } from '@repo/renderer';

export function createWorkspaceAwareness(
  presence: PresenceProvider,
): WorkspaceAwareness {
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
        // PresenceProvider is a raw host boundary; workspace identity is canonical.
        out.set(userId as UserId, { ...keyed });
      }
      return out;
    },
  };
}
