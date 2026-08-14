import type { BaseNode } from '@repo/engine/nodes';
import { MIXED, type WithMixed } from '@/features/editor/core/utils/mixed';

/**
 * Per-target reader that reduces resolved node values to a common value.
 *   - Returns the common value when every selected node yields the same.
 *   - Returns the `MIXED` sentinel when they differ.
 *   - Returns `undefined` for empty selections.
 */
export function useNodeReader(nodes: readonly BaseNode[]) {
  return <T>(
    reader: (n: BaseNode) => T,
    eq: (a: T, b: T) => boolean = Object.is,
  ): WithMixed<T> | undefined => {
    if (nodes.length === 0) return undefined;
    const first = reader(nodes[0]!);
    for (let index = 1; index < nodes.length; index++) {
      if (!eq(first, reader(nodes[index]!))) return MIXED;
    }
    return first;
  };
}
