/**
 * Bridges a text node's `fills` / `strokes` components onto the
 * `PIXI.BitmapText` (fill) + vector-path stroke pipeline.
 *
 * Fill — PixiJS BitmapText only supports one solid tint + one alpha per
 * instance, so v1 collapses the node's fill stack down to the FIRST visible
 * solid entry (standard "node fills win over text-mark color" semantics).
 *
 * Strokes — text now strokes through vector paths in `buildStrokeGraphics`,
 * which can honor `stroke.position` (inside/center/outside) and stack up to
 * 3 strokes per node. We collect every visible, non-zero-width, solid-paint
 * stroke (skipping gradients silently) in node order and cap the list at 3.
 *
 * Out of scope for v1 (intentional YAGNI):
 *
 *   - Gradient fills on text. Skipped silently; per-run mark color wins.
 *   - Gradient strokes on text. Skipped silently — the vector-path pipeline
 *     could in principle gradient-fill the stroke band by walking the path,
 *     but PIXI Graphics' single-color stroke API doesn't model that today.
 *   - Stacking multiple solid fills. PIXI.BitmapText is single-tint; only the
 *     first visible solid fill is used.
 *   - More than 3 strokes per node — additional entries past index 2 are
 *     dropped silently (matches the spec ceiling).
 */
import { hasComponent, type BaseNode } from '@repo/engine/nodes';
import { rgbaToPixi, strokeScalarWidth } from '@repo/paint';

interface NodeTextPaint {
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
   * Resolved strokes in node stack order (index 0 = first stroke entry in
   * `node.components.strokes.strokes`). Up to 3 entries — additional strokes
   * beyond the third are dropped silently. Each entry is already filtered:
   * only visible, solid-paint, width > 0 strokes survive.
   */
  strokes: readonly {
    tint: number;
    alpha: number;
    width: number;
    position: 'inside' | 'center' | 'outside';
  }[];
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

  let strokes: NodeTextPaint['strokes'] = [];
  if (hasComponent(node, 'strokes')) {
    const collected: Array<NodeTextPaint['strokes'][number]> = [];
    for (const stroke of node.components.strokes.strokes) {
      // Spec ceiling: at most 3 strokes per text node. Additional entries
      // past this point are dropped silently to keep tessellation cost
      // bounded (each stroke is one full GraphicsPath build).
      if (collected.length >= 3) break;
      if (!stroke.visible) continue;
      // Text strokes are uniform-only (per-side stroke is rect-only); the scalar
      // reducer is a straight pass-through for a uniform weight.
      const width = strokeScalarWidth(stroke.weight);
      if (width <= 0) continue;
      if (stroke.paint.type !== 'solid') continue;
      collected.push({
        tint: rgbaToPixi(stroke.paint.color),
        alpha: clamp01(stroke.paint.color.a * stroke.opacity),
        width,
        position: stroke.position,
      });
    }
    strokes = collected;
  }

  return { fillTint, fillAlpha, strokes };
}
