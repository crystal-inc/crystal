import type { Paint } from '@repo/paint';
import { uniformValue } from '@repo/shared';
import {
  effectiveSolidOpacity,
  normalizeSolidOpacity,
} from '@repo/ui-kit/color';
import { useDrawingStrokeStore } from '@/features/editor/core/stores/drawingStrokes';
import { useToolStore } from '@/features/editor/core/stores/tools';

/**
 * The stroke of the Pen or Pencil in hand, which also repaints the path being
 * drawn. Tool-local: nothing here writes the document.
 */
export function useDrawingStroke() {
  const tool = useToolStore((s) =>
    s.activeSubTools.pen === 'pencil' ? 'pencil' : 'pen',
  );
  const { color, opacity, weight } = useDrawingStrokeStore(
    (s) => s.properties[tool],
  );
  const update = useDrawingStrokeStore((s) => s.update);
  return {
    tool,
    paint: { type: 'solid', color } satisfies Paint,
    opacity,
    /** What the opacity field shows: the colour's alpha folded in. */
    opacityPercent: Math.round(effectiveSolidOpacity(color, opacity) * 100),
    weight,
    setPaint: (paint: Paint, nextOpacity: number) => {
      if (paint.type === 'solid')
        update(tool, { color: paint.color, opacity: nextOpacity });
    },
    /** One opacity: the colour's alpha moves into the stroke opacity. */
    setOpacityPercent: (percent: number) =>
      update(tool, normalizeSolidOpacity(color, percent / 100)),
    setWidth: (width: number) => update(tool, { weight: uniformValue(width) }),
  };
}
