import type {
  RemoteAwarenessEvent,
  SubscriptionOptions,
} from '@repo/workspace/surface';
import type { UserId } from '@repo/workspace';
import type { PresenceProvider } from '@repo/renderer';
import { makeStream } from '../internal/asyncStream';

export function createAwarenessEvents(presence: PresenceProvider) {
  return {
    awareness(
      keyPattern: string,
      opts: SubscriptionOptions = {},
    ): AsyncIterable<RemoteAwarenessEvent> {
      return makeStream<RemoteAwarenessEvent>(opts.signal, (push) => {
        return presence.subscribeKeyed(keyPattern, (userId, key, value) => {
          // PresenceProvider is a raw host boundary; workspace identity is canonical.
          push({ kind: 'awareness', userId: userId as UserId, key, value });
        });
      });
    },
  };
}
