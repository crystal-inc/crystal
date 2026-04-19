import { useMemo } from 'react';
import { useSceneStore } from '@/features/editor/core/stores/scene';

export function useCornerRadius(nodeId: string) {
  const updateComponent = useSceneStore((s) => s.updateComponent);
  const nodeVersion = useSceneStore((s) => s.getNodeVersion(nodeId));

  const cr = useMemo(() => {
    return useSceneStore.getState().graph.getNode(nodeId)?.components.cornerRadius?.cornerRadius ?? 0;
  }, [nodeId, nodeVersion]);

  const cs = useMemo(() => {
    return useSceneStore.getState().graph.getNode(nodeId)?.components.cornerSmoothing?.cornerSmoothing ?? 0;
  }, [nodeId, nodeVersion]);
  const perCorner = Array.isArray(cr);
  const values: [number, number, number, number] = perCorner ? cr : [cr, cr, cr, cr];
  const hasRadius = perCorner ? values.some((v) => v > 0) : cr > 0;

  return {
    perCorner,
    values,
    uniformValue: typeof cr === 'number' ? cr : values[0],
    hasRadius,
    smoothing: cs,
    toggleMode: () => {
      if (perCorner) {
        updateComponent(nodeId, 'cornerRadius', { cornerRadius: values[0] });
      } else {
        const v = typeof cr === 'number' ? cr : 0;
        updateComponent(nodeId, 'cornerRadius', { cornerRadius: [v, v, v, v] });
      }
    },
    setUniform: (v: number) => {
      updateComponent(nodeId, 'cornerRadius', { cornerRadius: v });
    },
    setCorner: (index: number, v: number) => {
      const next = [values[0], values[1], values[2], values[3]] as [number, number, number, number];
      next[index] = v;
      updateComponent(nodeId, 'cornerRadius', { cornerRadius: next });
    },
    setSmoothing: (v: number) => {
      updateComponent(nodeId, 'cornerSmoothing', {
        cornerSmoothing: Math.max(0, Math.min(1, v / 100)),
      });
    },
  };
}
