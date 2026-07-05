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
 * Screen projection mirrors the renderer's content transform:
 *   screen_css = world * scale + viewport.{x,y}
 *   device     = screen_css * dpr
 * (`set_viewport(x, y, scale, w, h, dpr)` on render-core and the PixiJS content
 * container use exactly this, so the projected box lines up with both frames.)
 */
import type { SceneGraphLike } from '@repo/engine/scene';
import { getNodeRotatedVisualBounds } from '@repo/engine/geometry';
import { hasComponent } from '@repo/engine/nodes';
import type { ProjectedNodeBox } from './parityAttribution';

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
 * Such a node's divergence is an expected Skia-vs-PixiJS substrate difference, not
 * a parity bug.
 *
 * Instances are re-baseline because render-core snapshots each variant at a FLAT
 * device factor 1.0 (the documented C.7 zoom-flat limitation — the same blur-at-zoom
 * tradeoff PixiJS's own instance snapshots have), so a zoomed instance is EXPECTED
 * to differ from PixiJS at the sub-pixel level. This is a known accepted divergence,
 * not a draw bug, so it is flagged for human sign-off rather than failing the gate.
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
    // GRADIENT fills tessellate differently on Skia vs PixiJS → expected divergence.
    // Solid AND image fills do not: an image fill flattens to the SAME
    // IMAGE_PAINT_PLACEHOLDER grey on both backends, so it renders identically and
    // stays under strict parity (only gradients re-baseline).
    if (fills.some((f) => f.visible && f.paint.type !== 'solid' && f.paint.type !== 'image')) {
      return true;
    }
  }
  return false;
}

/** Ink pad (local units) around a text node's extent-derived box: italic slant,
 *  side-bearings, and tall diacritics reach a couple px past the LINE extents
 *  (Chromium's ink-overflow vs layout-overflow distinction) — the attribution
 *  box must cover the painted ink, and text is re-baseline-classified anyway,
 *  so the modest over-inclusion is safe. */
const GLYPH_INK_PAD = 2;

export interface ProjectNodeBoxesOptions {
  /**
   * Painted text extent (local units) for a TEXT node, read from the live
   * layout (`TextShape.getLayoutSnapshot` → `inlineSize`/`blockSize`). A fixed
   * text box with `textTruncation: 'none'` paints its glyphs PAST the transform
   * box (overflow visible) — without this, a divergent window over the overflow
   * misses the text box, attributes to the surrounding frame, and a
   * glyph-rasterizer diff (re-baseline class) escalates to a parity failure.
   * Returns null when no layout is available (box stays as-is).
   */
  textExtent?: (nodeId: string) => { width: number; height: number } | null;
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

    // Text overflow: extend the box to the PAINTED extent (glyphs flow right/
    // down from the box's top-left in fixed mode). Unrotated only — a rotated
    // overflow would need the extent rotated too, and over-inclusive boxes can
    // absorb a neighbor's real parity bug into a text re-baseline. (`kind` is
    // the attribution vocabulary here, so this text check mirrors the
    // classifier's own TEXT_KIND dispatch, not per-type render behavior.)
    let overflowW = 0;
    let overflowH = 0;
    let inkPad = 0;
    if (node.type === 'text' && opts?.textExtent && node.components.transform.rotation === 0) {
      const ext = opts.textExtent(node.id);
      if (ext) {
        overflowW = Math.max(0, ext.width - node.components.transform.width);
        overflowH = Math.max(0, ext.height - node.components.transform.height);
        inkPad = GLYPH_INK_PAD;
      }
    }

    // world → CSS screen → device pixels.
    const sx = (wb.x - inkPad) * scale * dpr + vx * dpr;
    const sy = (wb.y - inkPad) * scale * dpr + vy * dpr;
    const sw = (wb.width + overflowW + 2 * inkPad) * scale * dpr;
    const sh = (wb.height + overflowH + 2 * inkPad) * scale * dpr;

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
