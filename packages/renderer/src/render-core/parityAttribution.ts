/**
 * Task 9c.1 — divergence ATTRIBUTION + parity classification (self-review I3).
 *
 * SSIM tells us WHERE two frames differ; this pass tells us WHY they differ and
 * whether that difference is a render-core BUG or an EXPECTED Skia improvement.
 *
 * The mechanism: each low-SSIM window is intersected against the scene's node
 * AABBs (projected from world space to the captured device-pixel screen space),
 * so a divergent window is labeled by the node-kind(s) painted under it. Each
 * labeled region is then classified:
 *
 *   - PARITY-class — geometry / solid fills / strokes / frame clip / corner
 *     radius / selection chrome. render-core MUST match PixiJS pixel-for-pixel
 *     (modulo AA). A low-SSIM region here is a FAILURE to fix.
 *   - RE-BASELINE-class — text / blur / drop+inner shadow / gradient. Skia is the
 *     authority and is EXPECTED to look different (better). A divergence here is
 *     NOT a failure; it is flagged for one-time human sign-off, not blocked.
 *
 * A region with mixed kinds takes the MOST PERMISSIVE class present — if any
 * re-baseline kind covers the window, the divergence COULD be that kind's known
 * substrate difference, so we don't fail the gate on an ambiguous overlap (the
 * conservative choice for a NON-blocking parity gate; a clean parity-only region
 * stays parity-class and still fails on real bugs).
 *
 * Pure: takes already-computed SSIM windows + a list of projected node boxes.
 * No DOM, no engine import (the harness supplies the projected boxes), so it is
 * unit-testable against synthetic windows + boxes.
 */
import type { NodeType } from '@repo/engine/nodes';
import type { SsimWindow } from './ssim';

export type ParityClass = 'parity' | 're-baseline';

/**
 * Which divergence class a node-kind belongs to. Effect-bearing kinds (text,
 * gradient-heavy, shadowed) are decided per-region by the harness via
 * `reBaselineKinds` flags on the box (a rect with a drop shadow is re-baseline
 * for its shadow fringe even though a plain rect is parity), so this base map
 * only covers the kinds that are ALWAYS one class:
 *   - text → always re-baseline (different glyph rasterizer),
 *   - everything else → parity by default; the box's `reBaseline` flag promotes
 *     a specific instance to re-baseline when it carries blur/shadow/gradient.
 */
const TEXT_KIND: NodeType = 'text';

/** A scene node's AABB already projected to captured device-pixel screen space. */
export interface ProjectedNodeBox {
  id: string;
  kind: NodeType;
  /** Screen-space (device px) AABB, top-left origin — same space as the frame. */
  x: number;
  y: number;
  width: number;
  height: number;
  /**
   * True when THIS node carries a re-baseline-class visual (blur / drop shadow /
   * inner shadow / gradient fill). Set by the harness from the node's components.
   * A text node is always re-baseline regardless of this flag.
   */
  reBaseline: boolean;
}

/** A contiguous divergent region attributed to the kinds painted under it. */
export interface DivergentRegion {
  /** Bounding rect of the divergent windows (device px, top-left origin). */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Total area of the divergent windows that make up this region (device px²). */
  areaPx2: number;
  /** Worst (lowest) SSIM among the windows in this region. */
  worstSsim: number;
  /** Distinct node-kinds whose box overlaps any window in this region. */
  kinds: NodeType[];
  /** The classification verdict for this region. */
  parityClass: ParityClass;
  /** True if any overlapping box (or a text node) is re-baseline. */
  hasReBaseline: boolean;
}

export interface AttributionOptions {
  /**
   * Windows with SSIM at or above this are considered MATCHING (ignored). The
   * parity gate threshold is 0.995 (matrix); a window just under that is a real
   * divergence worth attributing. Default 0.995.
   */
  ssimThreshold?: number;
}

const DEFAULT_SSIM_THRESHOLD = 0.995;

/** Axis-aligned overlap test between a window and a projected box. */
function overlaps(w: SsimWindow, b: ProjectedNodeBox): boolean {
  return (
    w.x < b.x + b.width &&
    w.x + w.size > b.x &&
    w.y < b.y + b.height &&
    w.y + w.size > b.y
  );
}

/**
 * Group divergent windows into 4-connected regions (a flood fill over the window
 * grid), then attribute + classify each region by the boxes it overlaps. Windows
 * are non-overlapping when `stride === size` (the harness default), so adjacency
 * is a simple grid-neighbor check; with overlapping windows the region merge is
 * still correct (it just merges more aggressively).
 */
export function attributeDivergence(
  windows: readonly SsimWindow[],
  boxes: readonly ProjectedNodeBox[],
  options: AttributionOptions = {},
): DivergentRegion[] {
  const threshold = options.ssimThreshold ?? DEFAULT_SSIM_THRESHOLD;
  const divergent = windows.filter((w) => w.ssim < threshold);
  if (divergent.length === 0) return [];

  // Index divergent windows by grid cell for the flood fill. The grid cell is
  // (x / stride, y / stride); we infer the stride from the smallest gap.
  const size = divergent[0]!.size;
  const stride = inferStride(divergent, size);
  const key = (w: SsimWindow): string => `${Math.round(w.x / stride)},${Math.round(w.y / stride)}`;
  const byCell = new Map<string, SsimWindow>();
  for (const w of divergent) byCell.set(key(w), w);

  const visited = new Set<string>();
  const regions: DivergentRegion[] = [];

  for (const w of divergent) {
    const k = key(w);
    if (visited.has(k)) continue;
    // BFS flood-fill over 4-connected divergent cells.
    const cluster: SsimWindow[] = [];
    const queue = [w];
    visited.add(k);
    while (queue.length > 0) {
      const cur = queue.pop()!;
      cluster.push(cur);
      const cx = Math.round(cur.x / stride);
      const cy = Math.round(cur.y / stride);
      for (const [nx, ny] of [
        [cx - 1, cy],
        [cx + 1, cy],
        [cx, cy - 1],
        [cx, cy + 1],
      ]) {
        const nk = `${nx},${ny}`;
        const neighbor = byCell.get(nk);
        if (neighbor && !visited.has(nk)) {
          visited.add(nk);
          queue.push(neighbor);
        }
      }
    }
    regions.push(buildRegion(cluster, boxes));
  }

  // Largest divergent area first — the most actionable region leads the report.
  regions.sort((a, b) => b.areaPx2 - a.areaPx2);
  return regions;
}

/** Smallest positive axis gap between window origins → the window stride. */
function inferStride(windows: readonly SsimWindow[], fallback: number): number {
  let minGap = Infinity;
  for (let i = 1; i < windows.length; i++) {
    const dx = Math.abs(windows[i]!.x - windows[i - 1]!.x);
    const dy = Math.abs(windows[i]!.y - windows[i - 1]!.y);
    if (dx > 0) minGap = Math.min(minGap, dx);
    if (dy > 0) minGap = Math.min(minGap, dy);
  }
  return Number.isFinite(minGap) ? minGap : fallback;
}

function buildRegion(
  cluster: readonly SsimWindow[],
  boxes: readonly ProjectedNodeBox[],
): DivergentRegion {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let worst = 1;
  let area = 0;
  const kinds = new Set<NodeType>();
  let hasReBaseline = false;

  for (const w of cluster) {
    minX = Math.min(minX, w.x);
    minY = Math.min(minY, w.y);
    maxX = Math.max(maxX, w.x + w.size);
    maxY = Math.max(maxY, w.y + w.size);
    worst = Math.min(worst, w.ssim);
    area += w.size * w.size;
    for (const b of boxes) {
      if (!overlaps(w, b)) continue;
      kinds.add(b.kind);
      if (b.kind === TEXT_KIND || b.reBaseline) hasReBaseline = true;
    }
  }

  return {
    x: minX,
    y: minY,
    width: maxX - minX,
    height: maxY - minY,
    areaPx2: area,
    worstSsim: worst,
    kinds: [...kinds],
    // Most-permissive: any re-baseline kind under the region → re-baseline.
    parityClass: hasReBaseline ? 're-baseline' : 'parity',
    hasReBaseline,
  };
}

export interface ParityVerdict {
  /** Pass iff no PARITY-class region exceeds `maxRegionAreaPx2` AND mssim ≥ gate. */
  pass: boolean;
  /** Parity-class regions that exceed the area cap (the actionable failures). */
  parityFailures: DivergentRegion[];
  /** Re-baseline-class regions — flagged for human sign-off, NEVER blocking. */
  reBaselineRegions: DivergentRegion[];
}

export interface VerdictOptions {
  /** MSSIM gate for the whole frame (parity scenes must clear this). Default 0.995. */
  mssimGate?: number;
  /**
   * A parity-class divergent region larger than this (device px²) fails the gate.
   * A tiny AA-fringe region under threshold is tolerated. Default 256 (16×16).
   */
  maxRegionAreaPx2?: number;
}

/**
 * Render the parity verdict for one scene: a parity-class region above the area
 * cap is a FAILURE; re-baseline-class regions are collected for human review but
 * never fail the gate. The whole-frame MSSIM gate is an additional guard (a death
 * by a thousand sub-threshold parity windows still trips it).
 */
export function parityVerdict(
  mssim: number,
  regions: readonly DivergentRegion[],
  options: VerdictOptions = {},
): ParityVerdict {
  const mssimGate = options.mssimGate ?? 0.995;
  const maxArea = options.maxRegionAreaPx2 ?? 256;

  const parityFailures = regions.filter(
    (r) => r.parityClass === 'parity' && r.areaPx2 > maxArea,
  );
  const reBaselineRegions = regions.filter((r) => r.parityClass === 're-baseline');

  // The frame passes parity iff: no oversized parity-class region AND the global
  // MSSIM clears the gate when ONLY parity-class divergence is considered. We
  // can't subtract re-baseline windows from the global MSSIM here (we only have
  // regions), so the MSSIM gate is applied as a soft guard alongside the
  // region-area test — a scene dominated by re-baseline text would otherwise
  // never clear a raw-MSSIM gate. Thus: pass = no parity failures (the primary,
  // attribution-aware signal) AND mssim ≥ gate OR all divergence is re-baseline.
  const allReBaseline = regions.every((r) => r.parityClass === 're-baseline');
  const mssimOk = mssim >= mssimGate || allReBaseline;
  const pass = parityFailures.length === 0 && mssimOk;

  return { pass, parityFailures, reBaselineRegions };
}
