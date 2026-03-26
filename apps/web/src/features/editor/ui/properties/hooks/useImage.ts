import { useSceneStore } from '@/features/editor/scene/stores/scene';

export function useImage(nodeId: string) {
  const updateComponent = useSceneStore((s) => s.updateComponent);
  const nodeType = useSceneStore((s) => s.getNode(nodeId)?.type);
  const imageComponent = useSceneStore((s) => s.getNode(nodeId)?.components.image);

  return {
    exists: nodeType === 'image',
    src: imageComponent?.src ?? '',
    setImage: (src: string) => updateComponent(nodeId, 'image', { src }),
    removeImage: () => updateComponent(nodeId, 'image', { src: '' }),
  };
}
