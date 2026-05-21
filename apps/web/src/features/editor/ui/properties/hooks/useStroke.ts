import { useMemo } from 'react';
import { useSceneStore, useSceneNodes } from '@/features/editor/core/stores/scene';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { BLACK, type Stroke } from '@repo/paint';

/**
 * Reactive stroke bindings for a selection. See `useFill` for the
 * single/multi-id branching semantics — every mutator (add / remove / update /
 * toggle visibility) fans out across `ids` via `doc.atomic` for multi-selection.
 */
export function useStroke(ids: readonly string[]) {
  const insertItem = useSceneStore((s) => s.insertCollectionItem);
  const removeItem = useSceneStore((s) => s.removeCollectionItem);
  const updateItem = useSceneStore((s) => s.updateCollectionItem);
  const doc = useWorkspaceDoc();
  const nodes = useSceneNodes(ids);

  const strokes = useMemo(
    () => nodes[0]?.components.strokes?.strokes ?? [],
    [nodes],
  );

  const writeUpdate = (label: string, index: number, patch: Partial<Stroke>) => {
    if (ids.length === 0) return;
    if (ids.length === 1) {
      updateItem(ids[0], 'strokes', index, patch);
      return;
    }
    doc
      .atomic(label, () => {
        for (const id of ids) updateItem(id, 'strokes', index, patch);
      })
      .catch((e: unknown) => console.error(`${label} failed:`, e));
  };

  const newStroke: Stroke = {
    paint: { type: 'solid', color: { ...BLACK } },
    width: 1,
    opacity: 1,
    position: 'center' as const,
    visible: true,
  };

  return {
    strokes,
    addStroke: () => {
      if (ids.length === 0) return;
      if (ids.length === 1) { insertItem(ids[0], 'strokes', newStroke); return; }
      doc
        .atomic('Add stroke', () => { for (const id of ids) insertItem(id, 'strokes', newStroke); })
        .catch((e: unknown) => console.error('Add stroke failed:', e));
    },
    removeStroke: (index: number) => {
      if (ids.length === 0) return;
      if (ids.length === 1) { removeItem(ids[0], 'strokes', index); return; }
      doc
        .atomic('Remove stroke', () => { for (const id of ids) removeItem(id, 'strokes', index); })
        .catch((e: unknown) => console.error('Remove stroke failed:', e));
    },
    updateStroke: (index: number, patch: Partial<Stroke>) => {
      writeUpdate('Edit selection: Stroke', index, patch);
    },
    toggleStrokeVisibility: (index: number) => {
      const current = strokes[index];
      if (!current) return;
      writeUpdate('Edit selection: Stroke visibility', index, { visible: !current.visible });
    },
  };
}
