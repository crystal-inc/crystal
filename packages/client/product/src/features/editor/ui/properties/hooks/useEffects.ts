import { useMemo } from 'react';
import { EDIT_LABEL } from '@/features/editor/core/constants';
import { useEditSelection } from '@/features/editor/ui/properties/hooks/useEditSelection';
import { useInstanceCollections } from '@/features/editor/ui/properties/hooks/useInstanceCollections';
import { BLACK, type Effect } from '@repo/paint';
import { generateId } from '@repo/shared';
import { sceneTargetKey, type ResolvedSceneTarget } from '@repo/engine/scene';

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

const isShadow = (type: Effect['type']) =>
  type === 'dropShadow' || type === 'innerShadow';

/**
 * Reactive effect bindings for a selection. See `useFill` for the
 * single/multi-id behavior. Every item and structural change uses a semantic
 * collection intent; scrubs preview and commit once on release.
 */
export function useEffects(targets: readonly ResolvedSceneTarget[]) {
  const edit = useEditSelection(targets);
  const { itemsByTarget, itemId: getItemId } = useInstanceCollections(
    targets,
    'effects',
  );

  const effects = useMemo(
    () =>
      targets[0]
        ? (itemsByTarget.get(sceneTargetKey(targets[0].target)) ?? [])
        : [],
    [itemsByTarget, targets],
  );

  return {
    effects,
    addEffect: (type: Effect['type']) => {
      const effect = makeDefaultEffect(type);
      edit('Add effect', ({ target }) => ({
        kind: 'insert-collection-item',
        target,
        collection: 'effects',
        itemId: generateId(),
        item: effect,
      }));
    },
    removeEffect: (index: number) =>
      edit('Remove effect', ({ target }) => {
        const itemId = getItemId(sceneTargetKey(target), index);
        return itemId === undefined
          ? undefined
          : {
              kind: 'remove-collection-item',
              target,
              collection: 'effects',
              itemId,
              itemIndex: index,
            };
      }),
    /** Switch an effect's kind. Within a family (shadow ↔ shadow, blur ↔
     *  blur) its parameters carry over; across families it takes the new
     *  kind's defaults, keeping whether it is shown. */
    changeEffectType: (index: number, type: Effect['type']) =>
      edit(EDIT_LABEL.effect, ({ target }) => {
        const itemId = getItemId(sceneTargetKey(target), index);
        const current = itemsByTarget.get(sceneTargetKey(target))?.[index];
        if (itemId === undefined || current === undefined) return undefined;
        const changes: Partial<Effect> =
          isShadow(current.type) === isShadow(type)
            ? { type }
            : { ...makeDefaultEffect(type), visible: current.visible };
        return {
          kind: 'update-collection-item',
          target,
          collection: 'effects',
          itemId,
          itemIndex: index,
          changes,
        };
      }),
    updateEffect: (index: number, patch: Partial<Effect>) =>
      edit(EDIT_LABEL.effect, ({ target }) => {
        const itemId = getItemId(sceneTargetKey(target), index);
        return itemId === undefined
          ? undefined
          : {
              kind: 'update-collection-item',
              target,
              collection: 'effects',
              itemId,
              itemIndex: index,
              changes: patch,
            };
      }),
  };
}
