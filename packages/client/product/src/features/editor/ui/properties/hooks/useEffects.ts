import { useMemo } from 'react';
import {
  withProgramKnobEdit,
  type ProgramKnobEdit,
} from '@/features/editor/core/utils/programInputsAcross';
import { EDIT_LABEL } from '@/features/editor/core/constants';
import { useEditSelection } from '@/features/editor/ui/properties/hooks/useEditSelection';
import { useInstanceCollections } from '@/features/editor/ui/properties/hooks/useInstanceCollections';
import {
  BLACK,
  isProgramEffect,
  type BuiltinEffect,
  type EffectType,
  type ProgramEffect,
  type ProgramInputSpec,
} from '@repo/paint';
import { getNodeAwareResolutionSnapshot } from '@repo/workspace';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useScenePageId } from '@/features/editor/core/hooks';
import {
  planEffectColor,
  type EffectColorEdit,
} from '@/features/editor/core/operations/values/planEffectColor';
import { resolveBindingSourceLiteral } from '@repo/engine/tokens';
import type { PaintEditBinding } from '../inputs/PaintEditBinding';
import { getBindingForTarget } from '@/features/editor/core/values/sources/valueSources';
import { notify } from '@repo/ui-kit/feedback/notify';
import { generateId } from '@repo/shared';
import { sceneTargetKey, type ResolvedSceneTarget } from '@repo/engine/scene';

function makeDefaultEffect(type: EffectType): BuiltinEffect {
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

const isShadow = (type: EffectType) =>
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
  const first = targets[0];
  const sourceNode = first
    ? sourceNodesByTarget.get(sceneTargetKey(first.target))
    : undefined;
  const programEffectOf = (resolved: ResolvedSceneTarget, index: number) => {
    const effect = itemsByTarget.get(sceneTargetKey(resolved.target))?.[index];
    return effect && isProgramEffect(effect) ? effect : undefined;
  };

  function writeColor(index: number, colorEdit: EffectColorEdit) {
    if (!pageId) return;
    try {
      edit(EDIT_LABEL.effect, (resolved) => {
        const key = sceneTargetKey(resolved.target);
        const effect = itemsByTarget.get(key)?.[index];
        const itemId = getItemId(key, index);
        if (
          !effect ||
          !itemId ||
          isProgramEffect(effect) ||
          !isShadow(effect.type)
        )
          return undefined;
        const planned = planEffectColor({
          sceneTarget: resolved.target,
          node: sourceNodesByTarget.get(key) ?? resolved.node,
          effectKey: itemId,
          itemIndex: index,
          edit: colorEdit,
          currentColor: effect.color ?? BLACK,
          snapshot: getNodeAwareResolutionSnapshot(
            doc,
            pageId,
            resolved.target,
          ),
          baseFontSize: doc.tokenStore.getBaseFontSize(),
        });
        if (!planned.ok) throw new Error(planned.error.message);
        return planned.intents;
      });
    } catch (error) {
      notify(
        error instanceof Error
          ? error.message
          : 'Could not change shadow color',
        { severity: 'error' },
      );
    }
  }

  return {
    effects,
    sourceNode,
    opacitySource: (index: number) => {
      const effect = effects[index];
      if (!effect?.referenceId || !sourceNode) return undefined;
      const entry = getBindingForTarget(
        sourceNode.components.valueSources?.sources ?? {},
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
    updateOpacity: (index: number, source: string | undefined) =>
      writeColor(index, { kind: 'opacity', source }),
    colorEditBinding: (index: number): PaintEditBinding => {
      const effect = effects[index];
      let color =
        (effect && !isProgramEffect(effect) ? effect.color : undefined) ??
        BLACK;
      if (first && pageId && effect?.referenceId) {
        const target = {
          kind: 'effect' as const,
          effectKey: effect.referenceId,
          itemIndex: index,
          field: 'color' as const,
        };
        const entry = getBindingForTarget(
          sourceNode?.components.valueSources?.sources ?? {},
          target,
        );
        if (entry?.modifier) {
          const base = resolveBindingSourceLiteral(
            target,
            entry.source,
            getNodeAwareResolutionSnapshot(doc, pageId, first.target)
              .flatContext,
            doc.tokenStore.getBaseFontSize(),
            undefined,
            entry.subField,
          );
          if (base?.type === 'color') color = base.rgba;
        }
      }
      return {
        paint: { type: 'solid', color },
        write: (change) => {
          if (change.kind === 'rgb') writeColor(index, change);
          else if (change.paint.type === 'solid')
            writeColor(index, { kind: 'color', color: change.paint.color });
        },
      };
    },
    /**
     * Every selected layer's program effect at one row, or none when some
     * layer has no program effect there — the row then reads as programs that
     * differ (no knobs).
     */
    programEffectsAt: (index: number): readonly ProgramEffect[] => {
      const items = targets.flatMap(
        (resolved) => programEffectOf(resolved, index) ?? [],
      );
      return items.length === targets.length ? items : [];
    },
    /**
     * Set one knob of the row's program on every selected layer, each from its
     * OWN stored inputs, so the other knobs keep their per-layer values. One
     * edit: a discrete change is one undo entry, a scrub previews and commits
     * once.
     */
    setProgramInput: (
      index: number,
      programId: string,
      spec: ProgramInputSpec,
      value: ProgramKnobEdit,
    ) =>
      edit(EDIT_LABEL.effect, (resolved) => {
        const effect = programEffectOf(resolved, index);
        const itemId = getItemId(sceneTargetKey(resolved.target), index);
        if (effect?.programId !== programId || itemId === undefined)
          return undefined;
        return {
          kind: 'update-collection-item',
          target: resolved.target,
          collection: 'effects',
          itemId,
          itemIndex: index,
          changes: { inputs: withProgramKnobEdit(effect.inputs, spec, value) },
        };
      }),
    addEffect: (type: EffectType) => {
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
    changeEffectType: (index: number, type: EffectType) =>
      edit(EDIT_LABEL.effect, ({ target }) => {
        const itemId = getItemId(sceneTargetKey(target), index);
        const current = itemsByTarget.get(sceneTargetKey(target))?.[index];
        // A program effect has no built-in kind to switch.
        if (
          itemId === undefined ||
          current === undefined ||
          isProgramEffect(current)
        )
          return undefined;
        const changes: Partial<BuiltinEffect> =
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
    updateEffect: (
      index: number,
      patch:
        | Partial<BuiltinEffect>
        | Partial<Pick<ProgramEffect, 'inputs' | 'visible'>>,
    ) =>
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
