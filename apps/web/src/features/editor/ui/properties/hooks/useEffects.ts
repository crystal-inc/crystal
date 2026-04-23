import { useMemo } from 'react';
import { useSceneStore, requireGraph } from '@/features/editor/core/stores/scene';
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

export function useEffects(nodeId: string) {
  const insertItem = useSceneStore((s) => s.insertCollectionItem);
  const removeItem = useSceneStore((s) => s.removeCollectionItem);
  const updateItem = useSceneStore((s) => s.updateCollectionItem);
  const nodeVersion = useSceneStore((s) => s.getNodeVersion(nodeId));

  const effects = useMemo(() => {
    return requireGraph().getNode(nodeId)?.components.effects?.effects ?? [];
  }, [nodeId, nodeVersion]);

  return {
    effects,
    addEffect: (type: Effect['type']) => {
      insertItem(nodeId, 'effects', makeDefaultEffect(type));
    },
    removeEffect: (index: number) => {
      removeItem(nodeId, 'effects', index);
    },
    updateEffect: (index: number, patch: Partial<Effect>) => {
      updateItem(nodeId, 'effects', index, patch);
    },
  };
}
