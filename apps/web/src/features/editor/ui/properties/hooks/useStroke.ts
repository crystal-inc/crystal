import { useMemo } from 'react';
import { useSceneStore, useSceneNodes } from '@/features/editor/core/stores/scene';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { BLACK, type Stroke } from '@repo/paint';

/**
 * Reactive stroke bindings for a selection. See `useFill` for the
 * single/multi-id branching semantics — addStroke/removeStroke are
 * structural (single-id only); updateStroke fans out via `doc.atomic`.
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

  return {
    strokes,
    addStroke: () => {
      if (ids.length !== 1) return;
      insertItem(ids[0], 'strokes', {
        paint: { type: 'solid', color: { ...BLACK } },
        width: 1,
        opacity: 1,
        position: 'center' as const,
        visible: true,
      });
    },
    removeStroke: (index: number) => {
      if (ids.length !== 1) return;
      removeItem(ids[0], 'strokes', index);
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
