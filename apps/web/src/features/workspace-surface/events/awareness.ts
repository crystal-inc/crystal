import type { RemoteAwarenessEvent, SubscriptionOptions } from '@repo/workspace/surface';
import { presenceProvider } from '@/features/editor/core/engine/presenceProvider';
import { makeStream } from './scene';

export function createAwarenessEvents() {
  return {
    awareness(keyPattern: string, opts: SubscriptionOptions = {}): AsyncIterable<RemoteAwarenessEvent> {
      return makeStream<RemoteAwarenessEvent>(opts.signal, (push) => {
        return presenceProvider.subscribeKeyed(keyPattern, (userId, key, value) => {
          push({ kind: 'awareness', userId, key, value });
        });
      });
    },
  };
}
