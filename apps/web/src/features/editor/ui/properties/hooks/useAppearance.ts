import { useMemo } from 'react';
import { useSceneStore, useSceneNodes } from '@/features/editor/core/stores/scene';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { commonOrMixed, type WithMixed } from '@/features/editor/core/utils/mixed';
import type { BaseNode, NodeComponents } from '@repo/engine/nodes';
import type { BlendMode } from '@repo/paint';

/**
 * Reactive appearance bindings for a selection.
 *
 * Read fields return `WithMixed<T> | undefined`:
 * - `undefined` — empty selection (no node to read from).
 * - `MIXED` — values differ across the selection.
 * - `T` — the common value (also the only result for a single-id selection).
 *
 * Writes fan out to every id in `ids`:
 * - 0 ids → no-op.
 * - 1 id → direct `updateComponent` (matches single-selection convention on main).
 * - 2+ ids → wrapped in `doc.atomic(label, …)` so the whole multi-write lands as
 *   one undo entry.
 */
export function useAppearance(ids: readonly string[]) {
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
    partial: Partial<NonNullable<NodeComponents['appearance']>>,
  ) => {
    if (ids.length === 0) return;
    if (ids.length === 1) {
      updateComponent(ids[0], 'appearance', partial);
      return;
    }
    doc
      .atomic(label, () => {
        for (const id of ids) updateComponent(id, 'appearance', partial);
      })
      .catch((e: unknown) => console.error(`${label} failed:`, e));
  };

  return {
    exists: nodes.length > 0,
    opacity: read((n) => n.components.appearance.opacity),
    blendMode: read((n) => (n.components.appearance.blendMode ?? 'normal') as BlendMode),
    setOpacity: (v: number) => write('Edit selection: Opacity', { opacity: v }),
    setBlendMode: (v: BlendMode) => write('Edit selection: Blend mode', { blendMode: v }),
  };
}
