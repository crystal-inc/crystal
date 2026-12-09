import type {
  ViewportChangedEvent,
  SubscriptionOptions,
} from '@repo/workspace/surface';
import { useViewportStore } from '@/features/editor/core/stores/viewport';
import { makeStream } from '../internal/asyncStream';

export function createViewportEvents() {
  return {
    viewportChanged(
      opts: SubscriptionOptions = {},
    ): AsyncIterable<ViewportChangedEvent> {
      return makeStream<ViewportChangedEvent>(opts.signal, (push) => {
        return useViewportStore.subscribe((state) => {
          push({
            kind: 'viewportChanged',
            viewport: { x: state.x, y: state.y, scale: state.scale },
          });
        });
      });
    },
  };
}
