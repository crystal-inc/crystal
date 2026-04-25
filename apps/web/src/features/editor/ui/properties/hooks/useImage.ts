import { useMemo } from 'react';
import { useSceneStore, useSceneNode } from '@/features/editor/core/stores/scene';

export function useImage(nodeId: string) {
  const updateComponent = useSceneStore((s) => s.updateComponent);
  const node = useSceneNode(nodeId);

  const nodeType = useMemo(() => node?.type, [node]);
  const imageComponent = useMemo(() => node?.components.image, [node]);

  return {
    exists: nodeType === 'image',
    src: imageComponent?.src ?? '',
    setImage: (src: string) => updateComponent(nodeId, 'image', { src }),
    removeImage: () => updateComponent(nodeId, 'image', { src: '' }),
  };
}
