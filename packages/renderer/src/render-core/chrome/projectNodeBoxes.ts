/**
 * Task 9c.1 — project scene node AABBs into captured device-pixel screen space
 * for the SSIM attribution pass, tagging each with its re-baseline visual flag.
 *
 * The attribution pass (`attributeDivergence`) needs every node's box in the SAME
 * coordinate space as the captured framebuffer (device pixels, top-left origin)
 * plus whether the node carries a re-baseline-class visual (blur / drop+inner
 * shadow / gradient fill) so a divergent window over it isn't counted as a parity
 * failure. This is the one place that touches the engine graph; it produces the
 * pure `ProjectedNodeBox[]` the attribution consumes.
 *
 * Screen projection mirrors render-core's content transform:
 *   screen_css = world * scale + viewport.{x,y}
 *   device     = screen_css * dpr
 * (`set_viewport(x, y, scale, w, h, dpr)` uses this transform, so the projected
 * box lines up with the captured frame.)
 */
import type { SceneGraphLike } from '@repo/engine/scene';
import {
  getNodeRotatedVisualBounds,
  mapAffinePoint,
  nodeWorldAffine,
} from '@repo/engine/geometry';
import { hasComponent } from '@repo/engine/nodes';
import type { ProjectedNodeBox } from '../instrumentation/parityAttribution';

/** The camera + capture geometry the harness rendered with. */
export interface ProjectViewport {
  /** World→screen pan offset in CSS pixels (ViewportState.x/y). */
  x: number;
  y: number;
  /** World→screen zoom. */
  scale: number;
  /** Device-pixel ratio the framebuffer was captured at. */
  dpr: number;
  /** Captured framebuffer device width/height (for the visible-box cull). */
  deviceWidth: number;
  deviceHeight: number;
}

/**
 * True when a node carries a RE-BASELINE-class visual: any visible blur / drop /
 * inner shadow effect, any visible gradient fill, OR it is a component INSTANCE.
 * Such a node's divergence from the approved golden is re-baseline-classified,
 * not treated as a geometry parity bug.
 *
 * Instances are re-baseline because render-core snapshots each variant at a flat
 * device factor 1.0 (the documented C.7 zoom-flat limitation), so a zoomed instance
 * can differ from the golden at the sub-pixel level. This is flagged for human
 * sign-off rather than failing the gate.
 */
function isReBaselineNode(graph: SceneGraphLike, id: string): boolean {
  const node = graph.getNode(id);
  if (!node) return false;
  if (hasComponent(node, 'instance')) return true;
  if (hasComponent(node, 'effects')) {
    const effects = node.components.effects?.effects ?? [];
    if (effects.some((e) => e.visible)) return true;
  }
  if (hasComponent(node, 'fills')) {
    const fills = node.components.fills?.fills ?? [];
    // Gradient fills are re-baseline-class visuals. Solid and image fills are not:
    // an image fill flattens to the shared IMAGE_PAINT_PLACEHOLDER grey and
    // stays under strict parity (only gradients re-baseline).
    if (fills.some((f) => f.visible && f.paint.type !== 'solid' && f.paint.type !== 'image')) {
      return true;
    }
  }
  return false;
}

export interface ProjectNodeBoxesOptions {
  /**
   * Where a TEXT node's marks actually LAND, in the node's own local space —
   * `TextLayoutMetrics.inkBounds`, the same measurement render-core's tile
   * index, tile cull and export framing cover.
   *
   * A text node paints outside its transform box in every direction: a swash
   * past the right edge, a synthesized oblique's slant, a negative left side
   * bearing, ink above the origin at a small line height, an authored underline
   * below the block. Without this, a divergent window over any of that misses
   * the text box, attributes to the surrounding frame, and a glyph-rasterizer
   * diff (re-baseline class) escalates to a parity failure.
   *
   * `x`/`y` may be negative and the extent may exceed the logical size — that is
   * the point. Return `null` when no measurement is available; the box is then
   * used as-is rather than padded by a guess.
   */
  textInk?: (
    nodeId: string,
  ) => { x: number; y: number; width: number; height: number } | null;
}

/**
 * Project every node's rotated visual AABB into device-pixel screen space,
 * culling boxes fully outside the captured frame. Returns the boxes the
 * attribution pass intersects against divergent windows.
 */
export function projectNodeBoxes(
  graph: SceneGraphLike,
  viewport: ProjectViewport,
  opts?: ProjectNodeBoxesOptions,
): ProjectedNodeBox[] {
  const { x: vx, y: vy, scale, dpr, deviceWidth, deviceHeight } = viewport;
  const out: ProjectedNodeBox[] = [];

  for (const node of graph.getAllNodes().values()) {
    const wb = getNodeRotatedVisualBounds(graph, node.id);
    if (wb.width <= 0 && wb.height <= 0) continue;

    // Text overflow: union the node's visual AABB with where its marks actually
    // land. The ink rect is LOCAL, so it is carried out through the node's own
    // world affine — which is what makes a rotated, skewed or mirrored text node
    // exact rather than a special case skipped for being hard. (`kind` is the
    // attribution vocabulary here, so this text check mirrors the classifier's
    // own TEXT_KIND dispatch, not per-type render behavior.)
    let left = wb.x;
    let top = wb.y;
    let right = wb.x + wb.width;
    let bottom = wb.y + wb.height;
    const ink = node.type === 'text' ? (opts?.textInk?.(node.id) ?? null) : null;
    if (ink) {
      const world = nodeWorldAffine(graph, node.id);
      for (const corner of [
        { x: ink.x, y: ink.y },
        { x: ink.x + ink.width, y: ink.y },
        { x: ink.x, y: ink.y + ink.height },
        { x: ink.x + ink.width, y: ink.y + ink.height },
      ]) {
        const p = mapAffinePoint(world, corner);
        left = Math.min(left, p.x);
        top = Math.min(top, p.y);
        right = Math.max(right, p.x);
        bottom = Math.max(bottom, p.y);
      }
    }

    // world → CSS screen → device pixels.
    const sx = left * scale * dpr + vx * dpr;
    const sy = top * scale * dpr + vy * dpr;
    const sw = (right - left) * scale * dpr;
    const sh = (bottom - top) * scale * dpr;

    // Cull boxes fully off-frame — they can't overlap any divergent window.
    if (sx + sw < 0 || sy + sh < 0 || sx > deviceWidth || sy > deviceHeight) continue;

    out.push({
      id: node.id,
      kind: node.type,
      x: sx,
      y: sy,
      width: sw,
      height: sh,
      reBaseline: isReBaselineNode(graph, node.id),
    });
  }
  return out;
}
