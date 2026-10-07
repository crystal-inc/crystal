import { useMemo } from 'react';
import { rgbaToHex, type RGBA, type Paint } from '@repo/paint';
import { useCanvasSceneStore } from '@/features/editor/core/hooks/useCanvasState';
import { MAX_COLORS } from './constants';

function extractSolidColor(paint: Paint): RGBA | null {
  return paint.type === 'solid' ? paint.color : null;
}

export function useDocumentColors(): RGBA[] {
  const version = useCanvasSceneStore((s) => s.version);
  const graph = useCanvasSceneStore((s) => s.graph);

  return useMemo(() => {
    const colorCounts = new Map<string, { color: RGBA; count: number }>();
    if (!graph) return [];

    for (const [, node] of graph.getAllNodes()) {
      const fills = node.components.fills?.fills ?? [];
      const strokes = node.components.strokes?.strokes ?? [];

      for (const fill of fills) {
        const color = extractSolidColor(fill.paint);
        if (!color) continue;
        const key = rgbaToHex({ ...color, a: 1 }) + ':' + color.a.toFixed(3);
        const existing = colorCounts.get(key);
        if (existing) existing.count++;
        else colorCounts.set(key, { color, count: 1 });
      }

      for (const stroke of strokes) {
        const color = extractSolidColor(stroke.paint);
        if (!color) continue;
        const key = rgbaToHex({ ...color, a: 1 }) + ':' + color.a.toFixed(3);
        const existing = colorCounts.get(key);
        if (existing) existing.count++;
        else colorCounts.set(key, { color, count: 1 });
      }
    }

    return Array.from(colorCounts.values())
      .sort((a, b) => b.count - a.count)
      .slice(0, MAX_COLORS)
      .map((entry) => entry.color);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version]);
}
