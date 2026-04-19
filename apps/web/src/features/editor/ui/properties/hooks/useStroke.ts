import { useMemo } from 'react';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { BLACK, type Stroke } from '@repo/paint';

export function useStroke(nodeId: string) {
  const updateComponent = useSceneStore((s) => s.updateComponent);
  const nodeVersion = useSceneStore((s) => s.getNodeVersion(nodeId));

  const strokes = useMemo(() => {
    return useSceneStore.getState().graph.getNode(nodeId)?.components.strokes?.strokes ?? [];
  }, [nodeId, nodeVersion]);

  return {
    strokes,
    addStroke: () => {
      updateComponent(nodeId, 'strokes', {
        strokes: [
          ...strokes,
          {
            paint: { type: 'solid', color: { ...BLACK } },
            width: 1,
            opacity: 1,
            position: 'center' as const,
            visible: true,
          },
        ],
      });
    },
    removeStroke: (index: number) => {
      updateComponent(nodeId, 'strokes', { strokes: strokes.filter((_, i) => i !== index) });
    },
    updateStroke: (index: number, patch: Partial<Stroke>) => {
      const next = strokes.map((s, i) => (i === index ? { ...s, ...patch } : s));
      updateComponent(nodeId, 'strokes', { strokes: next });
    },
    toggleStrokeVisibility: (index: number) => {
      const next = strokes.map((s, i) => (i === index ? { ...s, visible: !s.visible } : s));
      updateComponent(nodeId, 'strokes', { strokes: next });
    },
  };
}
