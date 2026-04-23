import { useMemo } from 'react';
import { useSceneStore, requireGraph } from '@/features/editor/core/stores/scene';
import type { Fill } from '@repo/paint';

export function useFill(nodeId: string) {
  const insertItem = useSceneStore((s) => s.insertCollectionItem);
  const removeItem = useSceneStore((s) => s.removeCollectionItem);
  const updateItem = useSceneStore((s) => s.updateCollectionItem);
  const nodeVersion = useSceneStore((s) => s.getNodeVersion(nodeId));

  const fills = useMemo(() => {
    const node = requireGraph().getNode(nodeId);
    return node?.components.fills?.fills ?? [];
  }, [nodeId, nodeVersion]);

  return {
    fills,
    addFill: () => {
      insertItem(nodeId, 'fills', {
        paint: { type: 'solid', color: { r: 0.851, g: 0.851, b: 0.851, a: 1 } },
        opacity: 1,
        visible: true,
      });
    },
    removeFill: (index: number) => {
      removeItem(nodeId, 'fills', index);
    },
    updateFill: (index: number, patch: Partial<Fill>) => {
      updateItem(nodeId, 'fills', index, patch);
    },
    toggleFillVisibility: (index: number) => {
      const current = fills[index];
      if (!current) return;
      updateItem(nodeId, 'fills', index, { visible: !current.visible });
    },
  };
}
