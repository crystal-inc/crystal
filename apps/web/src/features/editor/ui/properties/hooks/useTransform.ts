import { useMemo } from 'react';
import { useSceneStore, useSceneNode } from '@/features/editor/core/stores/scene';

export function useTransform(nodeId: string) {
  const updateComponent = useSceneStore((s) => s.updateComponent);
  const node = useSceneNode(nodeId);

  const transform = useMemo(() => node?.components.transform, [node]);
  const nodeType = useMemo(() => node?.type, [node]);

  const isLineOrArrow = nodeType === 'line' || nodeType === 'arrow';

  return {
    x: transform?.x ?? 0,
    y: transform?.y ?? 0,
    width: transform?.width ?? 0,
    height: transform?.height ?? 0,
    rotation: transform?.rotation ?? 0,
    flipHorizontal: transform?.flipHorizontal ?? false,
    flipVertical: transform?.flipVertical ?? false,
    isLineOrArrow,
    exists: !!transform,
    setX: (v: number) => updateComponent(nodeId, 'transform', { x: v }),
    setY: (v: number) => updateComponent(nodeId, 'transform', { y: v }),
    setWidth: (v: number) => updateComponent(nodeId, 'transform', { width: v }),
    setHeight: (v: number) => updateComponent(nodeId, 'transform', { height: v }),
    setRotation: (v: number) => updateComponent(nodeId, 'transform', { rotation: v }),
    toggleFlipHorizontal: () =>
      updateComponent(nodeId, 'transform', { flipHorizontal: !(transform?.flipHorizontal ?? false) }),
    toggleFlipVertical: () =>
      updateComponent(nodeId, 'transform', { flipVertical: !(transform?.flipVertical ?? false) }),
  };
}
