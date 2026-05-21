import { useMemo } from 'react';
import { useSceneStore, useSceneNodes } from '@/features/editor/core/stores/scene';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import type { Fill } from '@repo/paint';

/**
 * Reactive fill bindings for a selection.
 *
 * The `fills` list shown in the section is read from the first selected node
 * — fills are a collection (per-node array), so reducing across nodes via
 * `commonOrMixed` doesn't yield a meaningful result. Item-level updates
 * (`updateFill(index, …)`) fan out to every selected id; add and remove also
 * fan out via `doc.atomic` so multi-selection users can add a fill to every
 * selected node in one undo entry (matches Figma).
 */
export function useFill(ids: readonly string[]) {
  const insertItem = useSceneStore((s) => s.insertCollectionItem);
  const removeItem = useSceneStore((s) => s.removeCollectionItem);
  const updateItem = useSceneStore((s) => s.updateCollectionItem);
  const doc = useWorkspaceDoc();
  const nodes = useSceneNodes(ids);

  const fills = useMemo(
    () => nodes[0]?.components.fills?.fills ?? [],
    [nodes],
  );

  const writeUpdate = (label: string, index: number, patch: Partial<Fill>) => {
    if (ids.length === 0) return;
    if (ids.length === 1) {
      updateItem(ids[0], 'fills', index, patch);
      return;
    }
    doc
      .atomic(label, () => {
        for (const id of ids) updateItem(id, 'fills', index, patch);
      })
      .catch((e: unknown) => console.error(`${label} failed:`, e));
  };

  const newFill: Fill = {
    paint: { type: 'solid', color: { r: 0.851, g: 0.851, b: 0.851, a: 1 } },
    opacity: 1,
    visible: true,
  };

  return {
    fills,
    addFill: () => {
      if (ids.length === 0) return;
      if (ids.length === 1) { insertItem(ids[0], 'fills', newFill); return; }
      doc
        .atomic('Add fill', () => { for (const id of ids) insertItem(id, 'fills', newFill); })
        .catch((e: unknown) => console.error('Add fill failed:', e));
    },
    removeFill: (index: number) => {
      if (ids.length === 0) return;
      if (ids.length === 1) { removeItem(ids[0], 'fills', index); return; }
      doc
        .atomic('Remove fill', () => { for (const id of ids) removeItem(id, 'fills', index); })
        .catch((e: unknown) => console.error('Remove fill failed:', e));
    },
    updateFill: (index: number, patch: Partial<Fill>) => {
      writeUpdate('Edit selection: Fill', index, patch);
    },
    toggleFillVisibility: (index: number) => {
      const current = fills[index];
      if (!current) return;
      writeUpdate('Edit selection: Fill visibility', index, { visible: !current.visible });
    },
  };
}
