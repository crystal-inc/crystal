import { useMemo } from 'react';
import { useSceneStore, useSceneNodes } from '@/features/editor/core/stores/scene';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { commonOrMixed, type WithMixed } from '@/features/editor/core/utils/mixed';
import type { BaseNode, NodeComponents } from '@repo/engine/nodes';

/**
 * Reactive image bindings for a selection. Mirrors `useAppearance`'s
 * single/multi-id branching for writes.
 */
export function useImage(ids: readonly string[]) {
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
    partial: Partial<NonNullable<NodeComponents['image']>>,
  ) => {
    if (ids.length === 0) return;
    if (ids.length === 1) {
      updateComponent(ids[0], 'image', partial);
      return;
    }
    doc
      .atomic(label, () => {
        for (const id of ids) updateComponent(id, 'image', partial);
      })
      .catch((e: unknown) => console.error(`${label} failed:`, e));
  };

  const exists = nodes.length > 0 && nodes.every((n) => n.type === 'image');

  return {
    exists,
    src: read((n) => n.components.image?.src ?? ''),
    setImage: (src: string) => write('Edit selection: Image', { src }),
    removeImage: () => write('Edit selection: Remove image', { src: '' }),
  };
}
