import type { PanelContextValue } from '@/shared/panel';

/** Keep the saved per-column width while the shared card expands or contracts. */
export function sharedLayersPanelWidth(panel: PanelContextValue, columns: number): PanelContextValue {
  return {
    ...panel,
    state: { ...panel.state, size: panel.state.size * columns },
    actions: {
      ...panel.actions,
      resize: (size) => panel.actions.resize(size / columns),
    },
    meta: {
      minSize: panel.meta.minSize * columns,
      maxSize: panel.meta.maxSize * columns,
    },
  };
}
