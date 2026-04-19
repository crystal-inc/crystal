import { useMemo } from 'react';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import type { Fill } from '@repo/paint';

export function useFill(nodeId: string) {
  const updateComponent = useSceneStore((s) => s.updateComponent);
  const nodeVersion = useSceneStore((s) => s.getNodeVersion(nodeId));

  const fills = useMemo(() => {
    const node = useSceneStore.getState().graph.getNode(nodeId);
    return node?.components.fills?.fills ?? [];
  }, [nodeId, nodeVersion]);

  return {
    fills,
    addFill: () => {
      updateComponent(nodeId, 'fills', {
        fills: [
          ...fills,
          {
            paint: { type: 'solid', color: { r: 0.851, g: 0.851, b: 0.851, a: 1 } },
            opacity: 1,
            visible: true,
          },
        ],
      });
    },
    removeFill: (index: number) => {
      updateComponent(nodeId, 'fills', { fills: fills.filter((_, i) => i !== index) });
    },
    updateFill: (index: number, patch: Partial<Fill>) => {
      const next = fills.map((f, i) => (i === index ? { ...f, ...patch } : f));
      updateComponent(nodeId, 'fills', { fills: next });
    },
    toggleFillVisibility: (index: number) => {
      const next = fills.map((f, i) => (i === index ? { ...f, visible: !f.visible } : f));
      updateComponent(nodeId, 'fills', { fills: next });
    },
  };
}
