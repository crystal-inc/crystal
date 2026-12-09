import type {
  ToolChangedEvent,
  SubscriptionOptions,
} from '@repo/workspace/surface';
import { useToolStore } from '@/features/editor/core/stores/tools';
import { makeStream } from '../internal/asyncStream';

export function createToolEvents() {
  return {
    toolChanged(
      opts: SubscriptionOptions = {},
    ): AsyncIterable<ToolChangedEvent> {
      return makeStream<ToolChangedEvent>(opts.signal, (push) => {
        return useToolStore.subscribe((state) => {
          push({
            kind: 'toolChanged',
            tool: {
              activeTool: state.activeTool,
              activeSubTool: state.activeSubTools[state.activeTool] ?? null,
            },
          });
        });
      });
    },
  };
}
