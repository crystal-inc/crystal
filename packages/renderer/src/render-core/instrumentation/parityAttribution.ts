/**
 * Task 9c.1 — divergence ATTRIBUTION + parity classification (self-review I3).
 *
 * SSIM tells us where a render-core frame differs from its approved golden; this
 * pass explains why and whether the difference is a parity bug or a re-baseline.
 *
 * The mechanism: each low-SSIM window is intersected against the scene's node
 * AABBs (projected from world space to the captured device-pixel screen space),
 * so a divergent window is labeled by the node-kind(s) painted under it. Each
 * labeled region is then classified:
 *
 *   - PARITY-class — geometry / solid fills / strokes / frame clip / corner
 *     radius / selection chrome. render-core must match the golden modulo AA.
 *     A low-SSIM region here is a failure to fix.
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
  /**
   * True when this region's divergence is attributable to ANTIALIASED EDGES only —
   * not a content/geometry bug. Set when the region is sub-floor (a 1–2px AA sliver)
   * OR when none of its divergent windows survive an INTERIOR-ERODE test against the
   * parity-class boxes under it (the fill interior matches; only the perimeter band
   * diverges, which is rasterizer AA — re-baseline, not parity).
   */
  aaEdge: boolean;
}

export interface AttributionOptions {
  /**
   * Windows with SSIM at or above this are considered MATCHING (ignored). The
   * parity gate threshold is 0.995 (matrix); a window just under that is a real
   * divergence worth attributing. Default 0.995.
   */
  ssimThreshold?: number;
  /**
   * Erosion margin (device px) applied to a parity-class box before testing whether
   * a divergent window lands in its INTERIOR. A window whose nearest box edge is
   * within this margin is on the PERIMETER (AA-edge band); only windows deeper than
   * this count as interior content. Default `2 × SSIM window size` (16px @ 8px windows)
   * — one full window plus slop, so a perimeter window straddling the true edge is
   * NEVER mistaken for interior content, while a genuinely shifted/missing block
   * (which floods interior windows) still registers. Edge AA from any rasterizer is
   * a 1–2px band → it lives entirely in the perimeter; a real bug does not.
   */
  aaErodePx?: number;
  /**
   * A divergent region with total area at or below this (device px²) is treated as
   * an AA sliver regardless of box geometry — a 1-window divergence is a sub-pixel
   * seam between two flat regions, never a content bug. Default 64 (one 8×8 window).
   */
  aaMaxSliverAreaPx2?: number;
  /**
   * B#1 — the erode is CLAMPED per-axis to `dim × erodeFraction` so a node smaller
   * than `2 × aaErodePx` (≈32 device px) still retains an interior to test. Without
   * this clamp a sub-32px node had NO eroded interior → every divergence on it was
   * misclassified as AA-edge re-baseline (a 24×24 box flooded with SSIM 0.1 passed).
   * At the corpus's `fit` cameras (scale 0.05–0.18 × dpr 2) nearly every node
   * projects below 32px, so the absolute-erode interior test was BLIND there. The
   * effective per-axis erode is `min(aaErodePx, floor(dim × erodeFraction))` — a
   * fraction of the node keeps an interior at any size, while a thin 1–2px AA band
   * (the perimeter) still never reaches a `≥ erodeFraction`-deep interior window.
   * Default 0.25 (the outer quarter on each side is the AA-perimeter band).
   */
  erodeFraction?: number;
}

const DEFAULT_SSIM_THRESHOLD = 0.995;
const DEFAULT_AA_ERODE_PX = 16;
const DEFAULT_AA_MAX_SLIVER_AREA_PX2 = 64;
const DEFAULT_ERODE_FRACTION = 0.25;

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
 * True when a window lies within `band` device px of a box's edge but does NOT
 * overlap it — i.e. it sits in the antialiased-perimeter band JUST OUTSIDE the
 * box's crisp AABB. A re-baseline node's AA edge (an instance-snapshot zoom-flat
 * blur, a gradient/shadow fringe) can bleed one window past its projected box, so
 * an off-box divergent window this close to a re-baseline box is that box's edge,
 * not a stray-content bug. The band mirrors the interior-erode width.
 */
function withinEdgeBand(
  w: SsimWindow,
  b: ProjectedNodeBox,
  band: number,
): boolean {
  return overlaps(w, {
    ...b,
    x: b.x - band,
    y: b.y - band,
    width: b.width + 2 * band,
    height: b.height + 2 * band,
  });
}

/**
 * True when a window lies fully inside a box ERODED on all sides — i.e. it samples
 * the box's INTERIOR, not its antialiased perimeter band. A window straddling (or
 * just inside) the true edge fails this; only a window deeper than the erode margin
 * passes.
 *
 * B#1 — the erode SCALES with node size: per axis it is `min(erode, dim × fraction)`,
 * so a node smaller than `2×erode` still keeps an interior (its outer `fraction` on
 * each side is the AA band; the inner `1 − 2×fraction` is interior content). A thin
 * 1–2px AA edge lives entirely in that outer band, so it never satisfies this test;
 * a full-interior bug (missing fill / wrong color / shifted block) floods the inner
 * window and DOES — exactly the small-node distinction the fixed absolute erode lost.
 */
function windowInInterior(
  w: SsimWindow,
  b: ProjectedNodeBox,
  erode: number,
  erodeFraction: number,
): boolean {
  const ex = Math.min(erode, Math.floor(b.width * erodeFraction));
  const ey = Math.min(erode, Math.floor(b.height * erodeFraction));
  const ix = b.x + ex;
  const iy = b.y + ey;
  const iw = b.width - 2 * ex;
  const ih = b.height - 2 * ey;
  if (iw <= 0 || ih <= 0) return false;
  return (
    w.x >= ix && w.y >= iy && w.x + w.size <= ix + iw && w.y + w.size <= iy + ih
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
  const erode = options.aaErodePx ?? DEFAULT_AA_ERODE_PX;
  const erodeFraction = options.erodeFraction ?? DEFAULT_ERODE_FRACTION;
  const sliverArea =
    options.aaMaxSliverAreaPx2 ?? DEFAULT_AA_MAX_SLIVER_AREA_PX2;
  const divergent = windows.filter((w) => w.ssim < threshold);
  if (divergent.length === 0) return [];

  // Index divergent windows by grid cell for the flood fill. The grid cell is
  // (x / stride, y / stride); we infer the stride from the smallest gap.
  const size = divergent[0]!.size;
  const stride = inferStride(divergent, size);
  const key = (w: SsimWindow): string =>
    `${Math.round(w.x / stride)},${Math.round(w.y / stride)}`;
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
    regions.push(buildRegion(cluster, boxes, erode, erodeFraction, sliverArea));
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
  erode: number,
  erodeFraction: number,
  sliverArea: number,
): DivergentRegion {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let worst = 1;
  let area = 0;
  const kinds = new Set<NodeType>();
  let hasReBaseline = false;
  // The parity-class boxes (no re-baseline visual) overlapping this region — these
  // are the ones whose INTERIOR a real draw bug would flood. A re-baseline box
  // already settles the verdict, so we only need parity boxes for the erode test.
  const parityBoxes: ProjectedNodeBox[] = [];
  // The re-baseline boxes (text / blur / shadow / gradient / instance) in the
  // scene — used for the off-box-fringe test below (their antialiased perimeter
  // can bleed one window PAST their crisp projected AABB).
  const reBaselineBoxes: ProjectedNodeBox[] = [];
  for (const b of boxes) {
    if (b.kind === TEXT_KIND || b.reBaseline) reBaselineBoxes.push(b);
  }
  // Does ANY divergent window sit in the eroded interior of a parity box? If so,
  // the divergence reaches the fill interior → it's a content/geometry bug, not AA.
  let interiorDivergence = false;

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
      if (b.kind === TEXT_KIND || b.reBaseline) {
        hasReBaseline = true;
      } else if (!parityBoxes.includes(b)) {
        parityBoxes.push(b);
      }
    }
  }

  // Interior-erode pass: a window deep inside ANY overlapping parity box that still
  // diverges is a genuine bug. Run it only when the verdict isn't already settled by
  // a re-baseline kind (text/blur/shadow/gradient).
  if (!hasReBaseline) {
    for (const w of cluster) {
      for (const b of parityBoxes) {
        if (windowInInterior(w, b, erode, erodeFraction)) {
          interiorDivergence = true;
          break;
        }
      }
      if (interiorDivergence) break;
    }
  }

  // Off-box fringe of a RE-BASELINE node: an empty-kinds region (overlaps NO box)
  // whose EVERY window sits in the edge band just outside a re-baseline box is that
  // node's antialiased perimeter bleeding one window past its crisp AABB (B#2-live —
  // the instances-1k / parity-surface zoom-1x false fails: bestShift 0,0 + identical
  // mean RGB proved AA edge, not a content/shift bug). Only fires when NO box
  // overlaps the region (true gap) AND a re-baseline box is within the band — a
  // window near a PARITY box, or in true empty background, is unaffected.
  const reBaselineEdgeFringe =
    kinds.size === 0 &&
    reBaselineBoxes.length > 0 &&
    cluster.every((w) =>
      reBaselineBoxes.some((b) => withinEdgeBand(w, b, erode)),
    );

  // AA-edge tolerance: a parity-class region is treated as antialiased-edge drift
  // (→ re-baseline) when:
  //   (a) it's a sub-floor sliver (a 1-window sub-pixel seam, anywhere), OR
  //   (b) it overlaps at least one parity box AND none of its divergent windows
  //       survive the interior-erode (the fill interior matches; only perimeters
  //       diverge → rasterizer AA), OR
  //   (c) it's an off-box fringe hugging a re-baseline node's edge band (above).
  // A genuine interior block (shifted / missing / wrong-fill) keeps
  // `interiorDivergence` true → stays parity. A divergence NOT attributable to any
  // node box and NOT near a re-baseline box (e.g. render-core painting over empty
  // background) stays parity, so a stray-content bug is never hidden.
  const subFloorSliver = area <= sliverArea;
  const perimeterOnly = parityBoxes.length > 0 && !interiorDivergence;
  const aaEdge =
    !hasReBaseline && (subFloorSliver || perimeterOnly || reBaselineEdgeFringe);

  const reBaseline = hasReBaseline || aaEdge;

  return {
    x: minX,
    y: minY,
    width: maxX - minX,
    height: maxY - minY,
    areaPx2: area,
    worstSsim: worst,
    kinds: [...kinds],
    // Most-permissive: any re-baseline kind OR an AA-edge-only divergence → re-baseline.
    parityClass: reBaseline ? 're-baseline' : 'parity',
    hasReBaseline: reBaseline,
    aaEdge,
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
  const reBaselineRegions = regions.filter(
    (r) => r.parityClass === 're-baseline',
  );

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
