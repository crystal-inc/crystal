import type { SelectionChangedEvent, SubscriptionOptions } from '@repo/workspace/surface';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { makeStream } from '../internal/asyncStream';

export function createSelectionEvents() {
  return {
    selectionChanged(opts: SubscriptionOptions = {}): AsyncIterable<SelectionChangedEvent> {
      return makeStream<SelectionChangedEvent>(opts.signal, (push) => {
        // Zustand subscribe fires with (state, prevState) on every store change.
        return useSelectionStore.subscribe((state) => {
          push({
            kind: 'selectionChanged',
            selectedIds: [...state.selectedIds],
            hoveredId: state.hoveredId,
          });
        });
      });
    },
  };
}
