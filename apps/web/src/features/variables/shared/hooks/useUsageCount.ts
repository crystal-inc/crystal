import { useMemo } from 'react';
import { computeUsageIndex, type UsageInfo } from '@repo/engine/variables';
import { useWorkspaceStore } from '@/features/editor/core/stores/workspace';
import { useVariableVersion } from './useVariables';

// Module-level cache shared across all `useUsageCount` / `useUsageIndex`
// consumers. Reactivity is driven by wsVersion — when it changes, the cache
// is invalidated lazily on the next access. This avoids re-walking every
// page on every row render.
let cachedVersion = -1;
let cachedIndex: Map<string, UsageInfo> | null = null;

/**
 * Returns the full usage index, computed once per wsVersion change.
 * The cache is invalidated lazily — the next consumer after a mutation
 * rebuilds it. Safe in a single-threaded browser context.
 */
export function useUsageIndex(): Map<string, UsageInfo> {
  const v = useVariableVersion();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- cache keyed by wsVersion
  return useMemo(() => {
    if (cachedVersion === v && cachedIndex) return cachedIndex;
    const ws = useWorkspaceStore.getState().workspace;
    if (!ws) {
      cachedIndex = new Map();
      cachedVersion = v;
      return cachedIndex;
    }
    const pages = [...ws.getPages()].map((p) => ({ id: p.id, graph: p.graph }));
    cachedIndex = computeUsageIndex(ws.variableStore, null, pages);
    cachedVersion = v;
    return cachedIndex;
  }, [v]);
}

/** Returns usage info for a single variable path, or null if unused. */
export function useUsageCount(path: string): UsageInfo | null {
  const idx = useUsageIndex();
  return idx.get(path) ?? null;
}
