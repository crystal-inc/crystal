import { useSceneStore } from '@/features/editor/scene/stores/scene';

export function useCornerRadius(nodeId: string) {
  const updateComponent = useSceneStore((s) => s.updateComponent);
  const cr = useSceneStore((s) => s.getNode(nodeId)?.components.cornerRadius?.cornerRadius) ?? 0;
  const perCorner = Array.isArray(cr);
  const values: [number, number, number, number] = perCorner ? cr : [cr, cr, cr, cr];

  return {
    perCorner,
    values,
    uniformValue: typeof cr === 'number' ? cr : values[0],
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
  };
}
