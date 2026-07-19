import type { RemoteAwarenessEvent, SubscriptionOptions } from '@repo/workspace/surface';
import type { PresenceProvider } from '@repo/renderer';
import { makeStream } from '../internal/asyncStream';

export function createAwarenessEvents(presence: PresenceProvider) {
  return {
    awareness(keyPattern: string, opts: SubscriptionOptions = {}): AsyncIterable<RemoteAwarenessEvent> {
      return makeStream<RemoteAwarenessEvent>(opts.signal, (push) => {
        return presence.subscribeKeyed(keyPattern, (userId, key, value) => {
          push({ kind: 'awareness', userId, key, value });
        });
      });
    },
  };
}
