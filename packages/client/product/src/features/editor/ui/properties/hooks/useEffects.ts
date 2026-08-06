import { useMemo } from 'react';
import { EDIT_LABEL } from '@/features/editor/core/constants';
import {
  useSceneStore,
  requireGraph,
} from '@/features/editor/core/stores/scene';
import { useImperativeEdit } from '@/features/editor/ui/properties/hooks/useImperativeEdit';
import { useEditSelection } from '@/features/editor/ui/properties/hooks/useEditSelection';
import { useInstanceCollections } from '@/features/editor/ui/properties/hooks/useInstanceCollections';
import { materializeInstanceCollectionOverride } from '@repo/engine/scene';
import { BLACK, equalEffect, type Effect } from '@repo/paint';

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
 * single/multi-id branching semantics and the scrub-vs-discrete write split:
 * `updateEffect` (radius / spread / offset scrubs + the shadow-color drag) routes
 * through the gesture patch path (`useEditSelection` → LocalScene preview → one
 * undo entry on release), while `addEffect` / `removeEffect` (one-shot structural
 * collection changes) stay discrete (`useImperativeEdit`).
 */
export function useEffects(ids: readonly string[]) {
  const insertItem = useSceneStore((s) => s.insertCollectionItem);
  const removeItem = useSceneStore((s) => s.removeCollectionItem);
  const editImperative = useImperativeEdit(ids);
  const editPatch = useEditSelection(ids);
  const { itemsById } = useInstanceCollections(ids, 'effects');

  const effects = useMemo(
    () => (ids[0] ? (itemsById.get(ids[0]) ?? []) : []),
    [itemsById, ids],
  );

  /** Full `effects` component for `id` with item `index` patched (replace
   *  semantics), or `undefined` to skip. Reads the COMMITTED node — see
   *  `useFill.patchItem` for the pristine-base rationale. */
  const patchItem = (
    id: string,
    index: number,
    patch: Partial<Effect>,
  ): { effects: { effects: Effect[] } } | undefined => {
    const cur = itemsById.get(id);
    if (!cur || !cur[index]) return undefined;
    const current = cur[index];
    const updated = { ...current, ...patch } as Effect;
    if (equalEffect(current, updated)) return undefined;
    const next = cur.map((e, i) => (i === index ? updated : e));
    return { effects: { effects: next } };
  };

  return {
    effects,
    addEffect: (type: Effect['type']) => {
      const effect = makeDefaultEffect(type);
      editImperative('Add effect', (id) => {
        const inherited = itemsById.get(id) ?? [];
        if (
          materializeInstanceCollectionOverride(requireGraph(), id, 'effects', [
            ...inherited,
            effect,
          ])
        )
          return;
        insertItem(id, 'effects', effect);
      });
    },
    removeEffect: (index: number) =>
      editImperative('Remove effect', (id) => {
        const inherited = itemsById.get(id) ?? [];
        if (
          materializeInstanceCollectionOverride(
            requireGraph(),
            id,
            'effects',
            inherited.filter((_, itemIndex) => itemIndex !== index),
          )
        )
          return;
        removeItem(id, 'effects', index);
      }),
    updateEffect: (index: number, patch: Partial<Effect>) =>
      editPatch(EDIT_LABEL.effect, (id) => patchItem(id, index, patch)),
  };
}
