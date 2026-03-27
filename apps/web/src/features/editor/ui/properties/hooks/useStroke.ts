import { useSceneStore } from '@/features/editor/scene/stores/scene';
import { BLACK } from '@repo/engine';
import type { Stroke } from '@repo/engine/nodes';

export function useStroke(nodeId: string) {
  const updateComponent = useSceneStore((s) => s.updateComponent);
  const strokeComponent = useSceneStore((s) => s.getNode(nodeId)?.components.strokes);
  const strokes = strokeComponent?.strokes ?? [];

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
