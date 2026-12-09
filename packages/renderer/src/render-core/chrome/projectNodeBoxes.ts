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
import { getNodeRotatedVisualBounds } from '@repo/engine/geometry';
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
    if (
      fills.some(
        (f) =>
          f.visible && f.paint.type !== 'solid' && f.paint.type !== 'image',
      )
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Project every node's rotated visual AABB into device-pixel screen space,
 * culling boxes fully outside the captured frame. Returns the boxes the
 * attribution pass intersects against divergent windows.
 */
export function projectNodeBoxes(
  graph: SceneGraphLike,
  viewport: ProjectViewport,
): ProjectedNodeBox[] {
  const { x: vx, y: vy, scale, dpr, deviceWidth, deviceHeight } = viewport;
  const out: ProjectedNodeBox[] = [];

  for (const node of graph.getAllNodes().values()) {
    const wb = getNodeRotatedVisualBounds(graph, node.id);
    if (wb.width <= 0 && wb.height <= 0) continue;

    // world → CSS screen → device pixels.
    const sx = wb.x * scale * dpr + vx * dpr;
    const sy = wb.y * scale * dpr + vy * dpr;
    const sw = wb.width * scale * dpr;
    const sh = wb.height * scale * dpr;

    // Cull boxes fully off-frame — they can't overlap any divergent window.
    if (sx + sw < 0 || sy + sh < 0 || sx > deviceWidth || sy > deviceHeight)
      continue;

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
