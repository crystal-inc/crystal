import { useMemo } from 'react';
import { expandShorthandToCorners } from '@repo/ui-kit/inputs/parseCssShorthand';
import { useSceneStore, useSceneNode } from '@/features/editor/core/stores/scene';

export function useCornerRadius(nodeId: string) {
  const updateComponent = useSceneStore((s) => s.updateComponent);
  const node = useSceneNode(nodeId);

  const cr = useMemo(
    () => node?.components.cornerRadius?.cornerRadius ?? 0,
    [node],
  );
  const cs = useMemo(
    () => node?.components.cornerSmoothing?.cornerSmoothing ?? 0,
    [node],
  );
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
    /** Apply a CSS-style shorthand (1/2/3/4 values). 1 value → uniform scalar;
     *  2-4 values → expanded tuple per CSS border-radius rules. */
    setShorthand: (parsed: number[]) => {
      if (parsed.length === 1) {
        updateComponent(nodeId, 'cornerRadius', { cornerRadius: parsed[0]! });
        return;
      }
      const c = expandShorthandToCorners(parsed);
      updateComponent(nodeId, 'cornerRadius', {
        cornerRadius: [c.topLeft, c.topRight, c.bottomRight, c.bottomLeft],
      });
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
