import { useMemo } from 'react';
import { computeUsageIndex, type UsageInfo } from '@repo/engine/variables';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useVariableVersion } from './useVariables';

// Module-level cache shared across all `useUsageCount` / `useUsageIndex`
// consumers. Invalidated by the doc's variable-store version — the next
// consumer after a mutation rebuilds it.
let cachedKey = '';
let cachedIndex: Map<string, UsageInfo> | null = null;

/**
 * Returns the full usage index, computed once per variable-version change.
 */
export function useUsageIndex(): Map<string, UsageInfo> {
  const doc = useWorkspaceDoc();
  const v = useVariableVersion();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- cache keyed by version
  return useMemo(() => {
    const key = `${doc.variableStore === undefined ? '' : 'ok'}:${v}`;
    if (cachedKey === key && cachedIndex) return cachedIndex;
    const pages = doc.getPages().map((p) => ({ id: p.id, graph: p.sceneGraph }));
    cachedIndex = computeUsageIndex(doc.variableStore, null, pages);
    cachedKey = key;
    return cachedIndex;
  }, [doc, v]);
}

/** Returns usage info for a single variable path, or null if unused. */
export function useUsageCount(path: string): UsageInfo | null {
  const idx = useUsageIndex();
  return idx.get(path) ?? null;
}
