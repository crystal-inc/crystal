/**
 * Bridges a text node's `fills` / `strokes` components onto the single-tint
 * `PIXI.BitmapText` pipeline. PixiJS BitmapText only supports one solid tint
 * + one alpha per instance, so v1 collapses the node's paint stacks down to
 * the FIRST visible solid entry on each side — the standard Figma-style "node
 * fills win over text-mark color" semantics, simplified to a single fill.
 *
 * Out of scope for v1 (intentional YAGNI):
 *
 *   - Gradient fills / strokes on text. Skipped silently; the per-run mark
 *     color wins instead. A proper SDF-shader fork could sample a gradient
 *     texture in the fragment shader; that's a follow-up.
 *   - Stacking multiple solid fills. PIXI.BitmapText is single-tint; only the
 *     first visible solid is used.
 *   - `stroke.position` (inside/center/outside). The 4-direction ghost
 *     technique in TextShape.buildSprites always produces a centered outline.
 *     A proper SDF-shader outline (uDistance + smoothstep) is needed for
 *     accurate inside/outside positioning — see the TODO in textShape.ts.
 */
import type { BaseNode } from '@repo/engine/nodes';
import { hasComponent } from '@repo/engine/nodes';
import { rgbaToPixi } from '@repo/paint';

export interface NodeTextPaint {
  /**
   * 24-bit RGB tint to apply to every glyph in the node. `null` means no
   * node-level fill override is present and the caller falls back to the
   * per-run PM mark `color`.
   */
  fillTint: number | null;
  /**
   * Composed alpha (rgba.a * fill.opacity, clamped to [0, 1]) for the fill
   * override. Meaningful only when `fillTint !== null`; ignored otherwise.
   */
  fillAlpha: number;
  /**
   * 24-bit RGB tint for the ghost-outline. `null` means no stroke should be
   * drawn.
   */
  strokeTint: number | null;
  /** Composed alpha for the stroke. Meaningful only when `strokeTint !== null`. */
  strokeAlpha: number;
  /**
   * Stroke width in logical pixels — used as the cardinal-direction offset
   * for the 4 ghost BitmapTexts. `0` means no stroke; the caller skips ghost
   * rendering entirely.
   */
  strokeWidth: number;
}

function clamp01(v: number): number {
  if (v <= 0) return 0;
  if (v >= 1) return 1;
  return v;
}

export function resolveNodeTextPaint(node: BaseNode): NodeTextPaint {
  let fillTint: number | null = null;
  let fillAlpha = 1;
  if (hasComponent(node, 'fills')) {
    for (const fill of node.components.fills.fills) {
      if (!fill.visible) continue;
      if (fill.paint.type !== 'solid') continue;
      fillTint = rgbaToPixi(fill.paint.color);
      fillAlpha = clamp01(fill.paint.color.a * fill.opacity);
      break;
    }
  }

  let strokeTint: number | null = null;
  let strokeAlpha = 1;
  let strokeWidth = 0;
  if (hasComponent(node, 'strokes')) {
    for (const stroke of node.components.strokes.strokes) {
      if (!stroke.visible) continue;
      if (stroke.width <= 0) continue;
      if (stroke.paint.type !== 'solid') continue;
      strokeTint = rgbaToPixi(stroke.paint.color);
      strokeAlpha = clamp01(stroke.paint.color.a * stroke.opacity);
      strokeWidth = stroke.width;
      break;
    }
  }

  return { fillTint, fillAlpha, strokeTint, strokeAlpha, strokeWidth };
}
