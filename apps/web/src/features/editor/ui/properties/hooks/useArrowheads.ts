import { useMemo } from 'react';
import { useSceneStore, useSceneNode } from '@/features/editor/core/stores/scene';
import type { ArrowheadComponent } from '@repo/engine/nodes';

export function useArrowheads(nodeId: string) {
  const updateComponent = useSceneStore((s) => s.updateComponent);
  const node = useSceneNode(nodeId);

  const arrowheads = useMemo(() => node?.components.arrowheads, [node]);

  return {
    exists: !!arrowheads,
    startArrowhead: arrowheads?.startArrowhead ?? 'none',
    endArrowhead: arrowheads?.endArrowhead ?? 'none',
    setStartArrowhead: (v: ArrowheadComponent['startArrowhead']) =>
      updateComponent(nodeId, 'arrowheads', { startArrowhead: v }),
    setEndArrowhead: (v: ArrowheadComponent['endArrowhead']) =>
      updateComponent(nodeId, 'arrowheads', { endArrowhead: v }),
  };
}
