import type {
  PageChangedEvent,
  SubscriptionOptions,
} from '@repo/workspace/surface';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { makeStream } from '../internal/asyncStream';

export function createPageEvents() {
  return {
    pageChanged(
      opts: SubscriptionOptions = {},
    ): AsyncIterable<PageChangedEvent> {
      return makeStream<PageChangedEvent>(opts.signal, (push) => {
        return useActivePageStore.subscribe((state) => {
          if (state.activePageId !== null) {
            push({ kind: 'pageChanged', activePageId: state.activePageId });
          }
        });
      });
    },
  };
}
