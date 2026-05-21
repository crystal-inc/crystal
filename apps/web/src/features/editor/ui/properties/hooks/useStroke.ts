import { useMemo } from 'react';
import { EDIT_LABEL } from '@/features/editor/core/constants';
import { useSceneStore, useSceneNodes } from '@/features/editor/core/stores/scene';
import { useEditSelection } from '@/features/editor/ui/properties/hooks/useEditSelection';
import { BLACK, type Stroke } from '@repo/paint';

/**
 * Reactive stroke bindings for a selection. See `useFill` for the
 * single/multi-id branching semantics — every mutator (add / remove / update /
 * toggle visibility) fans out across `ids` via `useEditSelection`.
 */
export function useStroke(ids: readonly string[]) {
  const insertItem = useSceneStore((s) => s.insertCollectionItem);
  const removeItem = useSceneStore((s) => s.removeCollectionItem);
  const updateItem = useSceneStore((s) => s.updateCollectionItem);
  const edit = useEditSelection(ids);
  const nodes = useSceneNodes(ids);

  const strokes = useMemo(
    () => nodes[0]?.components.strokes?.strokes ?? [],
    [nodes],
  );

  const writeUpdate = (label: string, index: number, patch: Partial<Stroke>) =>
    edit(label, (id) => updateItem(id, 'strokes', index, patch));

  const newStroke: Stroke = {
    paint: { type: 'solid', color: { ...BLACK } },
    width: 1,
    opacity: 1,
    position: 'center' as const,
    visible: true,
  };

  return {
    strokes,
    addStroke: () => edit('Add stroke', (id) => insertItem(id, 'strokes', newStroke)),
    removeStroke: (index: number) =>
      edit('Remove stroke', (id) => removeItem(id, 'strokes', index)),
    updateStroke: (index: number, patch: Partial<Stroke>) => {
      writeUpdate(EDIT_LABEL.stroke, index, patch);
    },
    toggleStrokeVisibility: (index: number) => {
      const current = strokes[index];
      if (!current) return;
      writeUpdate(EDIT_LABEL.strokeVisibility, index, { visible: !current.visible });
    },
  };
}
