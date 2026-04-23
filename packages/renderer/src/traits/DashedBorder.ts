import { Container, Graphics } from 'pixi.js';
import { hasComponent, type BaseNode } from '@repo/engine/nodes';
import type { SceneGraphLike } from '@repo/engine/scene';
import { COMPONENT_SET_PADDING } from '../config';

const DASH_COLOR = 0x9747FF;
const DASH_LENGTH = 8;
const GAP_LENGTH = 4;
const DASH_WIDTH = 1;
const CORNER_RADIUS = 8;

export class DashedBorder {
  private graphics: Graphics | null = null;
  private readonly parent: Container;

  constructor(parent: Container) {
    this.parent = parent;
  }

  update(node: BaseNode, graph?: SceneGraphLike): void {
    const isComponentSet = hasComponent(node, 'componentSet');
    const childCount = node.components.children?.childrenIds.length ?? 0;
    const shouldShow = isComponentSet && childCount > 1;

    if (!shouldShow) {
      if (this.graphics) {
        this.graphics.visible = false;
      }
      return;
    }

    if (!this.graphics) {
      this.graphics = new Graphics();
      this.parent.addChild(this.graphics);
    }

    this.graphics.clear();
    this.graphics.setStrokeStyle({ width: DASH_WIDTH, color: DASH_COLOR });

    if (graph && hasComponent(node, 'children')) {
      const p = COMPONENT_SET_PADDING;
      const rects = node.components.children.childrenIds
        .map((id) => graph.getNode(id))
        .filter((n) => n != null)
        .map((n) => {
          const t = n.components.transform;
          return { x: t.x - p, y: t.y - p, w: t.width + p * 2, h: t.height + p * 2 };
        });

      const outline = computeUnionOutline(rects);
      // Offset by 0.5 so the 1px stroke lands on a full pixel instead of
      // straddling two pixels (classic crisp-line trick for integer coords).
      const snapped = outline.map((pt) => ({ x: pt.x + 0.5, y: pt.y + 0.5 }));
      this.drawDashedPath(this.graphics, snapped);
    } else {
      const { width, height } = node.components.transform;
      this.drawDashedPath(this.graphics, [
        { x: 0.5, y: 0.5 }, { x: width - 0.5, y: 0.5 },
        { x: width - 0.5, y: height - 0.5 }, { x: 0.5, y: height - 0.5 },
      ]);
    }

    this.graphics.visible = true;
  }

  private drawDashedPath(g: Graphics, points: Pt[]): void {
    if (points.length < 3) return;
    const r = CORNER_RADIUS;
    const n = points.length;

    // Precompute arc start/end for each corner
    const arcStart: Pt[] = [];
    const arcEnd: Pt[] = [];

    for (let i = 0; i < n; i++) {
      const prev = points[(i - 1 + n) % n]!;
      const curr = points[i]!;
      const next = points[(i + 1) % n]!;

      const lenIn = Math.abs(curr.x - prev.x) + Math.abs(curr.y - prev.y);
      const lenOut = Math.abs(next.x - curr.x) + Math.abs(next.y - curr.y);
      const cr = Math.min(r, lenIn / 2, lenOut / 2);

      const dxIn = curr.x - prev.x;
      const dyIn = curr.y - prev.y;
      const dxOut = next.x - curr.x;
      const dyOut = next.y - curr.y;

      arcStart.push({
        x: curr.x - (dxIn / lenIn) * cr,
        y: curr.y - (dyIn / lenIn) * cr,
      });
      arcEnd.push({
        x: curr.x + (dxOut / lenOut) * cr,
        y: curr.y + (dyOut / lenOut) * cr,
      });
    }

    // Draw: for each edge, dashed line between arc endpoints, then solid arc at corner
    for (let i = 0; i < n; i++) {
      const nextI = (i + 1) % n;

      // Dashed straight segment: from arcEnd[i] to arcStart[nextI]
      this.drawDashedLine(g, arcEnd[i]!.x, arcEnd[i]!.y, arcStart[nextI]!.x, arcStart[nextI]!.y);

      // Solid rounded corner at points[nextI]
      const prev = points[i]!;
      const corner = points[nextI]!;
      const after = points[(nextI + 1) % n]!;
      const lenIn = Math.abs(corner.x - prev.x) + Math.abs(corner.y - prev.y);
      const lenOut = Math.abs(after.x - corner.x) + Math.abs(after.y - corner.y);
      const cr = Math.min(r, lenIn / 2, lenOut / 2);

      g.moveTo(arcStart[nextI]!.x, arcStart[nextI]!.y);
      g.arcTo(corner.x, corner.y, arcEnd[nextI]!.x, arcEnd[nextI]!.y, cr);
      g.stroke();
    }
  }

  private drawDashedLine(g: Graphics, x1: number, y1: number, x2: number, y2: number): void {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const dist = Math.sqrt(dx * dx + dy * dy);
    if (dist < 1) return;
    const ux = dx / dist;
    const uy = dy / dist;
    const stepLen = DASH_LENGTH + GAP_LENGTH;
    const steps = Math.floor(dist / stepLen);

    for (let i = 0; i < steps; i++) {
      const sx = x1 + ux * i * stepLen;
      const sy = y1 + uy * i * stepLen;
      g.moveTo(sx, sy);
      g.lineTo(sx + ux * DASH_LENGTH, sy + uy * DASH_LENGTH);
    }
    // Draw remaining partial dash to fill the gap
    const remaining = dist - steps * stepLen;
    if (remaining > 0) {
      const sx = x1 + ux * steps * stepLen;
      const sy = y1 + uy * steps * stepLen;
      g.moveTo(sx, sy);
      g.lineTo(sx + ux * Math.min(DASH_LENGTH, remaining), sy + uy * Math.min(DASH_LENGTH, remaining));
    }
    g.stroke();
  }

  destroy(): void {
    if (this.graphics) {
      this.graphics.destroy();
      this.graphics = null;
    }
  }
}

/**
 * Fill gaps in band edges. If band[i] and band[j] (j > i+1) have similar edge values,
 * extend that value through all bands between i and j.
 * For x1 (left edge), use min. For x2 (right edge), use max.
 */
function fillGaps(
  bands: { x1: number; x2: number }[],
  key: 'x1' | 'x2',
  threshold: number,
  pick: (...values: number[]) => number,
): void {
  for (let i = 0; i < bands.length; i++) {
    for (let j = i + 2; j < bands.length; j++) {
      if (Math.abs(bands[i]![key] - bands[j]![key]) < threshold) {
        const value = pick(bands[i]![key], bands[j]![key]);
        for (let k = i; k <= j; k++) {
          bands[k]![key] = pick(bands[k]![key], value);
        }
      }
    }
  }
}

interface Rect { x: number; y: number; w: number; h: number }
type Pt = { x: number; y: number };

/**
 * Compute the outline of the union of axis-aligned rectangles.
 * Returns clockwise polygon vertices (rectilinear — only horizontal/vertical edges).
 *
 * Algorithm:
 * 1. Split into horizontal bands using all unique Y coordinates
 * 2. For each band, merge X intervals of overlapping rects
 * 3. Trace the outline clockwise: right side top-to-bottom, left side bottom-to-top,
 *    emitting step vertices at each band where the merged interval changes
 */
function computeUnionOutline(rects: Rect[]): Pt[] {
  if (rects.length === 0) return [];
  if (rects.length === 1) {
    const r = rects[0]!;
    return [
      { x: r.x, y: r.y }, { x: r.x + r.w, y: r.y },
      { x: r.x + r.w, y: r.y + r.h }, { x: r.x, y: r.y + r.h },
    ];
  }

  // Collect unique Y coords and create bands
  const ys = new Set<number>();
  for (const r of rects) { ys.add(r.y); ys.add(r.y + r.h); }
  const sortedY = [...ys].sort((a, b) => a - b);

  const bands: { y1: number; y2: number; x1: number; x2: number }[] = [];
  for (let i = 0; i < sortedY.length - 1; i++) {
    const y1 = sortedY[i]!;
    const y2 = sortedY[i + 1]!;

    // Merge X intervals of rects covering this band
    const intervals: { x1: number; x2: number }[] = [];
    for (const r of rects) {
      if (r.y < y2 && r.y + r.h > y1) {
        intervals.push({ x1: r.x, x2: r.x + r.w });
      }
    }
    intervals.sort((a, b) => a.x1 - b.x1);

    // Merge into one interval (assumes all rects overlap — they do because of padding)
    let minX = Infinity, maxX = -Infinity;
    for (const iv of intervals) {
      minX = Math.min(minX, iv.x1);
      maxX = Math.max(maxX, iv.x2);
    }

    if (isFinite(minX)) {
      bands.push({ y1, y2, x1: minX, x2: maxX });
    }
  }

  if (bands.length === 0) return [];

  // Fill gaps: if bands above and below have the same x1 (within threshold),
  // extend that x1 through the bands in between. This prevents notches
  // when two aligned rects are separated by a differently-positioned rect.
  const MERGE_THRESHOLD = COMPONENT_SET_PADDING * 4;
  fillGaps(bands, 'x1', MERGE_THRESHOLD, Math.min);
  fillGaps(bands, 'x2', MERGE_THRESHOLD, Math.max);

  // Trace clockwise outline using per-band x1/x2.
  // Steps happen at band transitions where x1 or x2 changes.
  const points: Pt[] = [];

  // Top edge
  points.push({ x: bands[0]!.x1, y: bands[0]!.y1 });
  points.push({ x: bands[0]!.x2, y: bands[0]!.y1 });

  // Right side: top to bottom
  for (let i = 1; i < bands.length; i++) {
    const prev = bands[i - 1]!;
    const curr = bands[i]!;
    if (curr.x2 !== prev.x2) {
      points.push({ x: prev.x2, y: curr.y1 });
      points.push({ x: curr.x2, y: curr.y1 });
    }
  }

  // Bottom edge
  const last = bands[bands.length - 1]!;
  points.push({ x: last.x2, y: last.y2 });
  points.push({ x: last.x1, y: last.y2 });

  // Left side: bottom to top
  for (let i = bands.length - 2; i >= 0; i--) {
    const below = bands[i + 1]!;
    const curr = bands[i]!;
    if (curr.x1 !== below.x1) {
      points.push({ x: below.x1, y: below.y1 });
      points.push({ x: curr.x1, y: below.y1 });
    }
  }

  return points;
}
