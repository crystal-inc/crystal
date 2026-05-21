import { useMemo } from 'react';
import { useSceneStore, useSceneNodes } from '@/features/editor/core/stores/scene';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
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
 * fans out across `ids` via `doc.atomic` for multi-selection.
 */
export function useEffects(ids: readonly string[]) {
  const insertItem = useSceneStore((s) => s.insertCollectionItem);
  const removeItem = useSceneStore((s) => s.removeCollectionItem);
  const updateItem = useSceneStore((s) => s.updateCollectionItem);
  const doc = useWorkspaceDoc();
  const nodes = useSceneNodes(ids);

  const effects = useMemo(
    () => nodes[0]?.components.effects?.effects ?? [],
    [nodes],
  );

  return {
    effects,
    addEffect: (type: Effect['type']) => {
      if (ids.length === 0) return;
      const effect = makeDefaultEffect(type);
      if (ids.length === 1) { insertItem(ids[0], 'effects', effect); return; }
      doc
        .atomic('Add effect', () => { for (const id of ids) insertItem(id, 'effects', effect); })
        .catch((e: unknown) => console.error('Add effect failed:', e));
    },
    removeEffect: (index: number) => {
      if (ids.length === 0) return;
      if (ids.length === 1) { removeItem(ids[0], 'effects', index); return; }
      doc
        .atomic('Remove effect', () => { for (const id of ids) removeItem(id, 'effects', index); })
        .catch((e: unknown) => console.error('Remove effect failed:', e));
    },
    updateEffect: (index: number, patch: Partial<Effect>) => {
      if (ids.length === 0) return;
      if (ids.length === 1) {
        updateItem(ids[0], 'effects', index, patch);
        return;
      }
      doc
        .atomic('Edit selection: Effect', () => {
          for (const id of ids) updateItem(id, 'effects', index, patch);
        })
        .catch((e: unknown) => console.error('Edit selection: Effect failed:', e));
    },
  };
}
