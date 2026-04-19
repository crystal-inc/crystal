import { useMemo } from 'react';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import type { BlendMode } from '@repo/paint';

export function useAppearance(nodeId: string) {
  const updateComponent = useSceneStore((s) => s.updateComponent);
  const nodeVersion = useSceneStore((s) => s.getNodeVersion(nodeId));

  const appearance = useMemo(() => {
    return useSceneStore.getState().graph.getNode(nodeId)?.components.appearance;
  }, [nodeId, nodeVersion]);

  return {
    exists: !!appearance,
    opacity: appearance?.opacity ?? 1,
    blendMode: appearance?.blendMode ?? ('normal' as BlendMode),
    setOpacity: (v: number) => updateComponent(nodeId, 'appearance', { opacity: v }),
    setBlendMode: (v: BlendMode) => updateComponent(nodeId, 'appearance', { blendMode: v }),
  };
}
