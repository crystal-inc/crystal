import { useMemo } from 'react';
import { useSceneStore } from '@/features/editor/core/stores/scene';

export function useImage(nodeId: string) {
  const updateComponent = useSceneStore((s) => s.updateComponent);
  const nodeVersion = useSceneStore((s) => s.getNodeVersion(nodeId));

  const nodeType = useMemo(() => {
    return useSceneStore.getState().graph.getNode(nodeId)?.type;
  }, [nodeId, nodeVersion]);

  const imageComponent = useMemo(() => {
    return useSceneStore.getState().graph.getNode(nodeId)?.components.image;
  }, [nodeId, nodeVersion]);

  return {
    exists: nodeType === 'image',
    src: imageComponent?.src ?? '',
    setImage: (src: string) => updateComponent(nodeId, 'image', { src }),
    removeImage: () => updateComponent(nodeId, 'image', { src: '' }),
  };
}
