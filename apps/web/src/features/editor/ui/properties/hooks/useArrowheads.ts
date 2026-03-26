import { useSceneStore } from '@/features/editor/scene/stores/scene';
import type { ArrowheadComponent } from '@repo/engine/nodes';

export function useArrowheads(nodeId: string) {
  const updateComponent = useSceneStore((s) => s.updateComponent);
  const arrowheads = useSceneStore((s) => s.getNode(nodeId)?.components.arrowheads);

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
