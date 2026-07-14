import { useMemo } from 'react';
import { EDIT_LABEL } from '@/features/editor/core/constants';
import { useSceneStore, useSceneNodes } from '@/features/editor/core/stores/scene';
import { useImperativeEdit } from '@/features/editor/ui/properties/hooks/useImperativeEdit';
import { useEditSelection } from '@/features/editor/ui/properties/hooks/useEditSelection';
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
  const nodes = useSceneNodes(ids);
  const nodeById = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);

  const effects = useMemo(
    () => nodes[0]?.components.effects?.effects ?? [],
    [nodes],
  );

  /** Full `effects` component for `id` with item `index` patched (replace
   *  semantics), or `undefined` to skip. Reads the COMMITTED node — see
   *  `useFill.patchItem` for the pristine-base rationale. */
  const patchItem = (
    id: string,
    index: number,
    patch: Partial<Effect>,
  ): { effects: { effects: Effect[] } } | undefined => {
    const cur = nodeById.get(id)?.components.effects?.effects;
    if (!cur || !cur[index]) return undefined;
    const next = cur.map((e, i) => (i === index ? { ...e, ...patch } : e));
    return { effects: { effects: next } };
  };

  return {
    effects,
    addEffect: (type: Effect['type']) => {
      const effect = makeDefaultEffect(type);
      editImperative('Add effect', (id) => insertItem(id, 'effects', effect));
    },
    removeEffect: (index: number) =>
      editImperative('Remove effect', (id) => removeItem(id, 'effects', index)),
    updateEffect: (index: number, patch: Partial<Effect>) =>
      editPatch(EDIT_LABEL.effect, (id) => patchItem(id, index, patch)),
  };
}
