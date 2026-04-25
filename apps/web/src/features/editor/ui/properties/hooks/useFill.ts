import { useMemo } from 'react';
import { useSceneStore, useSceneNode } from '@/features/editor/core/stores/scene';
import type { Fill } from '@repo/paint';

export function useFill(nodeId: string) {
  const insertItem = useSceneStore((s) => s.insertCollectionItem);
  const removeItem = useSceneStore((s) => s.removeCollectionItem);
  const updateItem = useSceneStore((s) => s.updateCollectionItem);
  const node = useSceneNode(nodeId);

  const fills = useMemo(
    () => node?.components.fills?.fills ?? [],
    [node],
  );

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
