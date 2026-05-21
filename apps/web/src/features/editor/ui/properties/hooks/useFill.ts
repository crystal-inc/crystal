import { useMemo } from 'react';
import { EDIT_LABEL } from '@/features/editor/core/constants';
import { useSceneStore, useSceneNodes } from '@/features/editor/core/stores/scene';
import { useEditSelection } from '@/features/editor/ui/properties/hooks/useEditSelection';
import type { Fill } from '@repo/paint';

/**
 * Reactive fill bindings for a selection.
 *
 * The `fills` list shown in the section is read from the first selected node
 * — fills are a collection (per-node array), so reducing across nodes via
 * `commonOrMixed` doesn't yield a meaningful result. Item-level updates
 * (`updateFill(index, …)`) fan out to every selected id; add and remove also
 * fan out via `useEditSelection` so multi-selection users can add a fill to
 * every selected node in one undo entry (matches Figma).
 */
export function useFill(ids: readonly string[]) {
  const insertItem = useSceneStore((s) => s.insertCollectionItem);
  const removeItem = useSceneStore((s) => s.removeCollectionItem);
  const updateItem = useSceneStore((s) => s.updateCollectionItem);
  const edit = useEditSelection(ids);
  const nodes = useSceneNodes(ids);

  const fills = useMemo(
    () => nodes[0]?.components.fills?.fills ?? [],
    [nodes],
  );

  const writeUpdate = (label: string, index: number, patch: Partial<Fill>) =>
    edit(label, (id) => updateItem(id, 'fills', index, patch));

  const newFill: Fill = {
    paint: { type: 'solid', color: { r: 0.851, g: 0.851, b: 0.851, a: 1 } },
    opacity: 1,
    visible: true,
  };

  return {
    fills,
    addFill: () => edit('Add fill', (id) => insertItem(id, 'fills', newFill)),
    removeFill: (index: number) =>
      edit('Remove fill', (id) => removeItem(id, 'fills', index)),
    updateFill: (index: number, patch: Partial<Fill>) => {
      writeUpdate(EDIT_LABEL.fill, index, patch);
    },
    toggleFillVisibility: (index: number) => {
      const current = fills[index];
      if (!current) return;
      writeUpdate(EDIT_LABEL.fillVisibility, index, { visible: !current.visible });
    },
  };
}
