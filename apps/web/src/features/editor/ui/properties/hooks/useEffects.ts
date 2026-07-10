import { useMemo } from 'react';
import { EDIT_LABEL } from '@/features/editor/core/constants';
import { useSceneStore, useSceneNodes } from '@/features/editor/core/stores/scene';
import { useImperativeEdit } from '@/features/editor/ui/properties/hooks/useImperativeEdit';
import { BLACK, type Effect } from '@repo/paint';

function makeDefaultEffect(type: Effect['type']): Effect {
  switch (type) {
    case 'dropShadow':
      return { type, visible: true, color: { ...BLACK }, offset: { x: 0, y: 4 }, radius: 4, spread: 0 };
    case 'innerShadow':
      return { type, visible: true, color: { ...BLACK }, offset: { x: 0, y: 2 }, radius: 4, spread: 0 };
    case 'blur':
      return { type, visible: true, radius: 4 };
    case 'backgroundBlur':
      return { type, visible: true, radius: 10 };
  }
}

/**
 * Reactive effect bindings for a selection. See `useFill` for the
 * single/multi-id branching semantics — every mutator (add / remove / update)
 * fans out across `ids` via `useImperativeEdit`.
 */
export function useEffects(ids: readonly string[]) {
  const insertItem = useSceneStore((s) => s.insertCollectionItem);
  const removeItem = useSceneStore((s) => s.removeCollectionItem);
  const updateItem = useSceneStore((s) => s.updateCollectionItem);
  const edit = useImperativeEdit(ids);
  const nodes = useSceneNodes(ids);

  const effects = useMemo(
    () => nodes[0]?.components.effects?.effects ?? [],
    [nodes],
  );

  return {
    effects,
    addEffect: (type: Effect['type']) => {
      const effect = makeDefaultEffect(type);
      edit('Add effect', (id) => insertItem(id, 'effects', effect));
    },
    removeEffect: (index: number) =>
      edit('Remove effect', (id) => removeItem(id, 'effects', index)),
    updateEffect: (index: number, patch: Partial<Effect>) =>
      edit(EDIT_LABEL.effect, (id) => updateItem(id, 'effects', index, patch)),
  };
}
