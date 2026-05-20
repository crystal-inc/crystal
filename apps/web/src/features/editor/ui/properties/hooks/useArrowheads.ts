import { useMemo } from 'react';
import { useSceneStore, useSceneNodes } from '@/features/editor/core/stores/scene';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { commonOrMixed, type WithMixed } from '@/features/editor/core/utils/mixed';
import type { ArrowheadComponent, BaseNode, NodeComponents } from '@repo/engine/nodes';

/**
 * Reactive arrowhead bindings for a selection. See `useAppearance` for the
 * `ids: readonly string[]` + `WithMixed` + atomic-fanout pattern.
 */
export function useArrowheads(ids: readonly string[]) {
  const updateComponent = useSceneStore((s) => s.updateComponent);
  const doc = useWorkspaceDoc();
  const nodes = useSceneNodes(ids);

  const nodeById = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const read = <T,>(reader: (n: BaseNode) => T): WithMixed<T> | undefined =>
    commonOrMixed(ids, (id) => {
      const n = nodeById.get(id);
      return n ? reader(n) : (undefined as unknown as T);
    });

  const write = (
    label: string,
    partial: Partial<NonNullable<NodeComponents['arrowheads']>>,
  ) => {
    if (ids.length === 0) return;
    if (ids.length === 1) {
      updateComponent(ids[0], 'arrowheads', partial);
      return;
    }
    doc
      .atomic(label, () => {
        for (const id of ids) updateComponent(id, 'arrowheads', partial);
      })
      .catch((e: unknown) => console.error(`${label} failed:`, e));
  };

  const exists = nodes.length > 0 && nodes.every((n) => !!n.components.arrowheads);

  return {
    exists,
    startArrowhead: read((n) => n.components.arrowheads?.startArrowhead ?? 'none'),
    endArrowhead: read((n) => n.components.arrowheads?.endArrowhead ?? 'none'),
    setStartArrowhead: (v: ArrowheadComponent['startArrowhead']) =>
      write('Edit selection: Start arrowhead', { startArrowhead: v }),
    setEndArrowhead: (v: ArrowheadComponent['endArrowhead']) =>
      write('Edit selection: End arrowhead', { endArrowhead: v }),
  };
}
