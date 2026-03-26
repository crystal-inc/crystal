import { useSceneStore } from '@/features/editor/scene/stores/scene';
import type { BlendMode } from '@repo/engine/nodes';

export function useAppearance(nodeId: string) {
  const updateComponent = useSceneStore((s) => s.updateComponent);
  const appearance = useSceneStore((s) => s.getNode(nodeId)?.components.appearance);

  return {
    exists: !!appearance,
    opacity: appearance?.opacity ?? 1,
    blendMode: appearance?.blendMode ?? ('normal' as BlendMode),
    setOpacity: (v: number) => updateComponent(nodeId, 'appearance', { opacity: v }),
    setBlendMode: (v: BlendMode) => updateComponent(nodeId, 'appearance', { blendMode: v }),
  };
}
