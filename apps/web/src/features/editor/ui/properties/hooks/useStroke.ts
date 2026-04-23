import { useMemo } from 'react';
import { useSceneStore, requireGraph } from '@/features/editor/core/stores/scene';
import { BLACK, type Stroke } from '@repo/paint';

export function useStroke(nodeId: string) {
  const insertItem = useSceneStore((s) => s.insertCollectionItem);
  const removeItem = useSceneStore((s) => s.removeCollectionItem);
  const updateItem = useSceneStore((s) => s.updateCollectionItem);
  const nodeVersion = useSceneStore((s) => s.getNodeVersion(nodeId));

  const strokes = useMemo(() => {
    return requireGraph().getNode(nodeId)?.components.strokes?.strokes ?? [];
  }, [nodeId, nodeVersion]);

  return {
    strokes,
    addStroke: () => {
      insertItem(nodeId, 'strokes', {
        paint: { type: 'solid', color: { ...BLACK } },
        width: 1,
        opacity: 1,
        position: 'center' as const,
        visible: true,
      });
    },
    removeStroke: (index: number) => {
      removeItem(nodeId, 'strokes', index);
    },
    updateStroke: (index: number, patch: Partial<Stroke>) => {
      updateItem(nodeId, 'strokes', index, patch);
    },
    toggleStrokeVisibility: (index: number) => {
      const current = strokes[index];
      if (!current) return;
      updateItem(nodeId, 'strokes', index, { visible: !current.visible });
    },
  };
}
