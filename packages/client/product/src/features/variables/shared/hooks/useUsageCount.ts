import { useMemo } from 'react';
import { computeUsageIndex, type UsageInfo } from '@repo/engine/variables';
import type { WorkspaceDoc } from '@repo/workspace';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useVariableVersion } from '@/features/editor/core/variables';

/**
 * Per-doc cache keyed by reference identity. Switching workspaces in the
 * same session opens a fresh `WorkspaceDoc` instance — its entry stays
 * isolated from any previously-cached doc, so a coincidentally-matching
 * variable version on the new doc can't return stale data from the old
 * one. Cache entries GC alongside their doc.
 */
interface CacheEntry {
  version: number;
  index: Map<string, UsageInfo>;
}
const cache = new WeakMap<WorkspaceDoc, CacheEntry>();

/**
 * Returns the full usage index, computed once per variable-version change.
 */
export function useUsageIndex(): Map<string, UsageInfo> {
  const doc = useWorkspaceDoc();
  const v = useVariableVersion();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- cache keyed by (doc, version)
  return useMemo(() => {
    const cached = cache.get(doc);
    if (cached && cached.version === v) return cached.index;
    const pages = doc.getPages().map((p) => ({ id: p.id, graph: p.sceneGraph }));
    const index = computeUsageIndex(doc.variableStore, null, pages);
    cache.set(doc, { version: v, index });
    return index;
  }, [doc, v]);
}

/** Returns usage info for a single variable path, or null if unused. */
export function useUsageCount(path: string): UsageInfo | null {
  const idx = useUsageIndex();
  return idx.get(path) ?? null;
}
