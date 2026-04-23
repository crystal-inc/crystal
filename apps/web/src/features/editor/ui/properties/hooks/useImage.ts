import { useMemo } from 'react';
import { useSceneStore, requireGraph } from '@/features/editor/core/stores/scene';

export function useImage(nodeId: string) {
  const updateComponent = useSceneStore((s) => s.updateComponent);
  const nodeVersion = useSceneStore((s) => s.getNodeVersion(nodeId));

  const nodeType = useMemo(() => {
    return requireGraph().getNode(nodeId)?.type;
  }, [nodeId, nodeVersion]);

  const imageComponent = useMemo(() => {
    return requireGraph().getNode(nodeId)?.components.image;
  }, [nodeId, nodeVersion]);

  return {
    exists: nodeType === 'image',
    src: imageComponent?.src ?? '',
    setImage: (src: string) => updateComponent(nodeId, 'image', { src }),
    removeImage: () => updateComponent(nodeId, 'image', { src: '' }),
  };
}
