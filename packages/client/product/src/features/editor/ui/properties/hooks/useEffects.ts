import { useMemo } from 'react';
import { EDIT_LABEL } from '@/features/editor/core/constants';
import { useEditSelection } from '@/features/editor/ui/properties/hooks/useEditSelection';
import { useInstanceCollections } from '@/features/editor/ui/properties/hooks/useInstanceCollections';
import { BLACK, type Effect } from '@repo/paint';
import { generateId } from '@repo/shared';

function makeDefaultEffect(type: Effect['type']): Effect {
  switch (type) {
    case 'dropShadow':
      return {
        type,
        visible: true,
        color: { ...BLACK },
        offset: { x: 0, y: 4 },
        radius: 4,
        spread: 0,
      };
    case 'innerShadow':
      return {
        type,
        visible: true,
        color: { ...BLACK },
        offset: { x: 0, y: 2 },
        radius: 4,
        spread: 0,
      };
    case 'blur':
      return { type, visible: true, radius: 4 };
    case 'backgroundBlur':
      return { type, visible: true, radius: 10 };
  }
}

/**
 * Reactive effect bindings for a selection. See `useFill` for the
 * single/multi-id behavior. Every item and structural change uses a semantic
 * collection intent; scrubs preview and commit once on release.
 */
export function useEffects(ids: readonly string[]) {
  const edit = useEditSelection(ids);
  const { itemsById, itemIdsById } = useInstanceCollections(ids, 'effects');

  const effects = useMemo(
    () => (ids[0] ? (itemsById.get(ids[0]) ?? []) : []),
    [itemsById, ids],
  );

  return {
    effects,
    addEffect: (type: Effect['type']) => {
      const effect = makeDefaultEffect(type);
      edit('Add effect', (id) => ({
        kind: 'insert-collection-item',
        target: { kind: 'node', nodeId: id },
        collection: 'effects',
        itemId: generateId(),
        item: effect,
      }));
    },
    removeEffect: (index: number) =>
      edit('Remove effect', (id) => {
        const itemId = itemIdsById.get(id)?.[index];
        return itemId === undefined
          ? undefined
          : {
              kind: 'remove-collection-item',
              target: { kind: 'node', nodeId: id },
              collection: 'effects',
              itemId,
              itemIndex: index,
            };
      }),
    updateEffect: (index: number, patch: Partial<Effect>) =>
      edit(EDIT_LABEL.effect, (id) => {
        const itemId = itemIdsById.get(id)?.[index];
        return itemId === undefined
          ? undefined
          : {
              kind: 'update-collection-item',
              target: { kind: 'node', nodeId: id },
              collection: 'effects',
              itemId,
              itemIndex: index,
              changes: patch,
            };
      }),
  };
}
