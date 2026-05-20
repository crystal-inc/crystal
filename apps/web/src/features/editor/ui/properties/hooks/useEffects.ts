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
 * single/multi-id branching semantics — addEffect/removeEffect are structural
 * (single-id only); updateEffect fans out via `doc.atomic`.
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
      if (ids.length !== 1) return;
      insertItem(ids[0], 'effects', makeDefaultEffect(type));
    },
    removeEffect: (index: number) => {
      if (ids.length !== 1) return;
      removeItem(ids[0], 'effects', index);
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
