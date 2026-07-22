import { useMemo } from 'react';
import type { BaseNode } from '@repo/engine/nodes';
import { commonOrMixed, type WithMixed } from '@/features/editor/core/utils/mixed';

/**
 * Per-id reader that reduces values via `commonOrMixed`.
 *   - Returns the common value when every selected node yields the same.
 *   - Returns the `MIXED` sentinel when they differ.
 *   - Returns `undefined` for empty selections.
 *
 * Builds a `nodeById` Map for O(1) lookups inside the reduction.
 */
export function useNodeReader(ids: readonly string[], nodes: readonly BaseNode[]) {
  const nodeById = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  return <T,>(
    reader: (n: BaseNode) => T,
    eq: (a: T, b: T) => boolean = Object.is,
  ): WithMixed<T> | undefined =>
    commonOrMixed(
      ids,
      (id) => {
        const n = nodeById.get(id);
        return n ? reader(n) : (undefined as unknown as T);
      },
      eq,
    );
}
