import { useMemo } from 'react';
import { useSceneStore } from '@/features/editor/core/stores/scene';

export function useTransform(nodeId: string) {
  const updateComponent = useSceneStore((s) => s.updateComponent);
  const nodeVersion = useSceneStore((s) => s.getNodeVersion(nodeId));

  const transform = useMemo(() => {
    return useSceneStore.getState().graph.getNode(nodeId)?.components.transform;
  }, [nodeId, nodeVersion]);

  const nodeType = useMemo(() => {
    return useSceneStore.getState().graph.getNode(nodeId)?.type;
  }, [nodeId, nodeVersion]);

  const isLineOrArrow = nodeType === 'line' || nodeType === 'arrow';

  return {
    x: transform?.x ?? 0,
    y: transform?.y ?? 0,
    width: transform?.width ?? 0,
    height: transform?.height ?? 0,
    rotation: transform?.rotation ?? 0,
    isLineOrArrow,
    exists: !!transform,
    setX: (v: number) => updateComponent(nodeId, 'transform', { x: v }),
    setY: (v: number) => updateComponent(nodeId, 'transform', { y: v }),
    setWidth: (v: number) => updateComponent(nodeId, 'transform', { width: v }),
    setHeight: (v: number) => updateComponent(nodeId, 'transform', { height: v }),
    setRotation: (v: number) => updateComponent(nodeId, 'transform', { rotation: v }),
  };
}
