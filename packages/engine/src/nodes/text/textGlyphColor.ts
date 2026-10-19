import type { RGBA } from '@repo/paint';
import type { BaseNode } from '../types';

/**
 * The colour a text node's own fills paint its GLYPHS with, or `undefined`
 * when no fill overrides the authored run colours.
 *
 * A text node draws no box: its `fills` are glyph paint. The first visible
 * SOLID fill overrides every run's `color` mark, its opacity folded into the
 * alpha; a run's `colorOpacity` still multiplies on top. Without one, the runs
 * keep their own colours. Gradient and image fills are not glyph paint and
 * contribute nothing. Every surface that draws text — the render-core delta,
 * the HTML twin, the SVG fallback — reads this one rule.
 */
export function textGlyphColor(node: BaseNode): RGBA | undefined {
  const fill = node.components.fills?.fills.find(
    (candidate) => candidate.visible && candidate.paint.type === 'solid',
  );
  if (fill?.paint.type !== 'solid') return undefined;
  const { color } = fill.paint;
  return { ...color, a: color.a * fill.opacity };
}
