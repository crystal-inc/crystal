import { useMemo } from 'react';
import { EDIT_LABEL } from '@/features/editor/core/constants';
import { useEditSelection } from '@/features/editor/ui/properties/hooks/useEditSelection';
import { useInstanceCollections } from '@/features/editor/ui/properties/hooks/useInstanceCollections';
import { BLACK, rgbaToHex8, type Effect } from '@repo/paint';
import { getNodeAwareResolutionSnapshot } from '@repo/workspace';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useScenePageId } from '@/features/editor/core/hooks';
import { planEffectOpacity } from '@/features/editor/core/operations/values/planEffectOpacity';
import { getBindingForTarget } from '@/features/editor/core/values/sources/valueSources';
import { notify } from '@repo/ui-kit/feedback/notify';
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
  const doc = useWorkspaceDoc();
  const pageId = useScenePageId();
  const {
    itemsByTarget,
    sourceNodesByTarget,
    itemId: getItemId,
  } = useInstanceCollections(targets, 'effects');

  const effects = useMemo(
    () =>
      targets[0]
        ? (itemsByTarget.get(sceneTargetKey(targets[0].target)) ?? [])
        : [],
    [itemsByTarget, targets],
  );

  return {
    effects,
    opacitySource: (index: number) => {
      const effect = effects[index];
      const first = targets[0];
      const node = first
        ? sourceNodesByTarget.get(sceneTargetKey(first.target))
        : undefined;
      if (!effect?.referenceId || !node) return undefined;
      const entry = getBindingForTarget(
        node.components.valueSources?.sources ?? {},
        {
          kind: 'effect',
          effectKey: effect.referenceId,
          itemIndex: index,
          field: 'color',
        },
      );
      return entry?.modifier?.type === 'alpha'
        ? entry.modifier.value
        : undefined;
    },
    updateOpacity: (index: number, source: string | undefined) => {
      if (!pageId) return;
      try {
        edit(EDIT_LABEL.effect, (resolved) => {
          const effect = itemsByTarget.get(sceneTargetKey(resolved.target))?.[
            index
          ];
          const itemId = getItemId(sceneTargetKey(resolved.target), index);
          if (!effect || !itemId || !isShadow(effect.type)) return undefined;
          const planned = planEffectOpacity({
            sceneTarget: resolved.target,
            node:
              sourceNodesByTarget.get(sceneTargetKey(resolved.target)) ??
              resolved.node,
            effectKey: itemId,
            itemIndex: index,
            source,
            baseSource: rgbaToHex8(effect.color ?? BLACK),
            context: getNodeAwareResolutionSnapshot(
              doc,
              pageId,
              resolved.target,
            ).flatContext,
            baseFontSize: doc.tokenStore.getBaseFontSize(),
          });
          if (!planned.ok) throw new Error(planned.error.message);
          return planned.intents;
        });
      } catch (error) {
        notify(
          error instanceof Error
            ? error.message
            : 'Could not change shadow opacity',
          { severity: 'error' },
        );
      }
    },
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
