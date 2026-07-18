import { describe, it, expect } from 'vitest';
import {
  attributeDivergence,
  parityVerdict,
  type ProjectedNodeBox,
} from '@repo/renderer/render-core/instrumentation/parityAttribution';
import type { SsimWindow } from '@repo/renderer/render-core/instrumentation/ssim';
import type { NodeType } from '@repo/engine/nodes';

/** Build a grid of windows with the given per-cell SSIM (cell [y][x]). */
function gridWindows(ssimByCell: number[][], size = 8): SsimWindow[] {
  const out: SsimWindow[] = [];
  for (let cy = 0; cy < ssimByCell.length; cy++) {
    for (let cx = 0; cx < ssimByCell[cy]!.length; cx++) {
      out.push({ x: cx * size, y: cy * size, size, ssim: ssimByCell[cy]![cx]! });
    }
  }
  return out;
}

function box(id: string, kind: NodeType, x: number, y: number, w: number, h: number, reBaseline = false): ProjectedNodeBox {
  return { id, kind, x, y, width: w, height: h, reBaseline };
}

describe('attributeDivergence', () => {
  it('returns no regions when every window is above the gate', () => {
    const windows = gridWindows([
      [1, 1, 1],
      [1, 1, 1],
    ]);
    const regions = attributeDivergence(windows, [], { ssimThreshold: 0.995 });
    expect(regions).toEqual([]);
  });

  it('attributes a divergent region to the node-kind under it (parity-class)', () => {
    // An interior 3×3 divergent block under a large rect → genuine content
    // divergence (reaches the eroded interior) → parity-class.
    const cells: number[][] = [];
    for (let cy = 0; cy < 7; cy++) {
      cells.push(
        Array.from({ length: 7 }, (_, cx) =>
          cx >= 2 && cx <= 4 && cy >= 2 && cy <= 4 ? 0.4 : 1,
        ),
      );
    }
    const windows = gridWindows(cells);
    const boxes = [box('r1', 'rect', 0, 0, 56, 56)];
    const regions = attributeDivergence(windows, boxes, { ssimThreshold: 0.995 });
    expect(regions).toHaveLength(1);
    expect(regions[0]!.kinds).toEqual(['rect']);
    expect(regions[0]!.parityClass).toBe('parity');
    expect(regions[0]!.areaPx2).toBe(9 * 64);
    expect(regions[0]!.worstSsim).toBeCloseTo(0.4);
  });

  it('classifies a text-covered divergence as re-baseline (never a parity fail)', () => {
    const windows = gridWindows([
      [0.6, 1],
      [1, 1],
    ]);
    const boxes = [box('t1', 'text', 0, 0, 8, 8)];
    const regions = attributeDivergence(windows, boxes, { ssimThreshold: 0.995 });
    expect(regions[0]!.parityClass).toBe('re-baseline');
    expect(regions[0]!.hasReBaseline).toBe(true);
  });

  it('treats a node with the reBaseline flag (shadow/blur/gradient) as re-baseline', () => {
    const windows = gridWindows([[0.5, 1]]);
    const boxes = [box('r1', 'rect', 0, 0, 8, 8, /* reBaseline */ true)];
    const regions = attributeDivergence(windows, boxes, { ssimThreshold: 0.995 });
    expect(regions[0]!.parityClass).toBe('re-baseline');
  });

  it('takes the most-permissive class when parity + re-baseline kinds overlap', () => {
    // A divergent window covered by BOTH a plain rect and a text node → re-baseline.
    const windows = gridWindows([[0.5]]);
    const boxes = [box('r1', 'rect', 0, 0, 8, 8), box('t1', 'text', 0, 0, 8, 8)];
    const regions = attributeDivergence(windows, boxes, { ssimThreshold: 0.995 });
    expect(regions[0]!.kinds.sort()).toEqual(['rect', 'text']);
    expect(regions[0]!.parityClass).toBe('re-baseline');
  });

  it('merges 4-connected divergent windows into one region', () => {
    // An L-shaped cluster of 3 connected cells + 1 isolated cell → 2 regions.
    const windows = gridWindows([
      [0.4, 0.4, 1],
      [0.4, 1, 1],
      [1, 1, 0.3],
    ]);
    const regions = attributeDivergence(windows, [], { ssimThreshold: 0.995 });
    expect(regions).toHaveLength(2);
    // Largest-first: the 3-cell cluster leads.
    expect(regions[0]!.areaPx2).toBe(192); // 3 × 64
    expect(regions[1]!.areaPx2).toBe(64);
  });
});

describe('AA-edge tolerance (interior-erode + min-area)', () => {
  // A 56×56 rect (cells 0..6 in both axes for 8px windows) gives a comfortable
  // interior once the perimeter band is eroded. Divergence on the PERIMETER band
  // is edge-AA (re-baseline); divergence in the INTERIOR is a real draw bug (parity).

  it('reclassifies a perimeter-only divergent ring as re-baseline (AA edge, not a bug)', () => {
    // 7×7 grid; only the OUTER ring diverges, the interior 5×5 matches → edge-AA.
    const ring = (cx: number, cy: number): number =>
      cx === 0 || cy === 0 || cx === 6 || cy === 6 ? 0.4 : 1;
    const cells: number[][] = [];
    for (let cy = 0; cy < 7; cy++) {
      cells.push(Array.from({ length: 7 }, (_, cx) => ring(cx, cy)));
    }
    const windows = gridWindows(cells);
    const boxes = [box('r1', 'rect', 0, 0, 56, 56)];
    const regions = attributeDivergence(windows, boxes, { ssimThreshold: 0.995 });
    expect(regions).toHaveLength(1);
    // No divergent window sits in the eroded interior → AA edge → re-baseline.
    expect(regions[0]!.parityClass).toBe('re-baseline');
    expect(regions[0]!.aaEdge).toBe(true);
    expect(regions[0]!.hasReBaseline).toBe(true);
  });

  it('keeps an interior divergent block as a parity fail (real content/geometry bug)', () => {
    // A solid 3×3 divergent block in the CENTER of the rect → interior bug, must fail.
    const cells: number[][] = [];
    for (let cy = 0; cy < 7; cy++) {
      cells.push(
        Array.from({ length: 7 }, (_, cx) =>
          cx >= 2 && cx <= 4 && cy >= 2 && cy <= 4 ? 0.3 : 1,
        ),
      );
    }
    const windows = gridWindows(cells);
    const boxes = [box('r1', 'rect', 0, 0, 56, 56)];
    const regions = attributeDivergence(windows, boxes, { ssimThreshold: 0.995 });
    expect(regions).toHaveLength(1);
    expect(regions[0]!.parityClass).toBe('parity');
    expect(regions[0]!.aaEdge).toBe(false);
  });

  it('treats a tiny sub-floor region (1px AA sliver) as edge-AA even off-box', () => {
    // A single divergent window not attributable to any interior → below the area
    // floor → edge-AA re-baseline (a thin AA sliver between two flat regions).
    const windows = gridWindows([[0.9, 1, 1]]);
    const boxes = [box('r1', 'rect', 0, 0, 8, 8)];
    const regions = attributeDivergence(windows, boxes, { ssimThreshold: 0.995 });
    expect(regions[0]!.aaEdge).toBe(true);
    expect(regions[0]!.parityClass).toBe('re-baseline');
  });

  it('SAFETY NET: a SHIFTED rect (large interior divergence) still FAILS parity', () => {
    // Simulate render-core content offset by ~20px: a large solid divergent block
    // covering the rect interior (NOT a thin perimeter band). Must stay parity-fail.
    const cells: number[][] = [];
    for (let cy = 0; cy < 7; cy++) {
      cells.push(Array.from({ length: 7 }, () => 0.2));
    }
    const windows = gridWindows(cells);
    const boxes = [box('r1', 'rect', 0, 0, 56, 56)];
    const regions = attributeDivergence(windows, boxes, { ssimThreshold: 0.995 });
    const v = parityVerdict(0.5, regions, { mssimGate: 0.995, maxRegionAreaPx2: 256 });
    expect(v.pass).toBe(false);
    expect(v.parityFailures).toHaveLength(1);
    expect(regions[0]!.aaEdge).toBe(false);
  });

  it('SAFETY NET: an AA-only frame (perimeter rings only) PASSES parity', () => {
    const ring = (cx: number, cy: number): number =>
      cx === 0 || cy === 0 || cx === 6 || cy === 6 ? 0.4 : 1;
    const cells: number[][] = [];
    for (let cy = 0; cy < 7; cy++) {
      cells.push(Array.from({ length: 7 }, (_, cx) => ring(cx, cy)));
    }
    const windows = gridWindows(cells);
    const boxes = [box('r1', 'rect', 0, 0, 56, 56)];
    const regions = attributeDivergence(windows, boxes, { ssimThreshold: 0.995 });
    const v = parityVerdict(0.85, regions, { mssimGate: 0.995, maxRegionAreaPx2: 256 });
    expect(v.pass).toBe(true);
    expect(v.parityFailures).toHaveLength(0);
    expect(v.reBaselineRegions).toHaveLength(1);
  });
});

describe('B#1 — small-node interior scales with node size', () => {
  // A node smaller than 2×aaErodePx (≈32 device px) used to have NO eroded
  // interior, so EVERY divergence on it was misclassified AA-edge re-baseline.
  // The interior erode now scales with node size (min(aaErodePx, dim×fraction)),
  // so even a sub-32px node retains an interior — a full-interior bug FAILS, a
  // thin perimeter AA band still PASSES.

  it('a SUB-32px (24×24) box with interior divergence FAILS parity', () => {
    // 24×24 box = 3×3 cells at 8px windows. The CENTER cell [1][1] (x=8..16)
    // is interior once the erode scales down (erode = min(16, 24×0.25=6) = 6 →
    // interior x∈[6,18]). A divergent center cell reaching the interior is a real
    // draw bug. `aaMaxSliverAreaPx2: 0` isolates the interior-scaling logic from
    // the single-window sub-floor sliver short-circuit (which is a separate
    // sub-pixel-seam tolerance, exercised below by the full-flood regression).
    const cells = [
      [1, 1, 1],
      [1, 0.1, 1],
      [1, 1, 1],
    ];
    const windows = gridWindows(cells);
    const boxes = [box('r1', 'rect', 0, 0, 24, 24)];
    const regions = attributeDivergence(windows, boxes, {
      ssimThreshold: 0.995,
      aaMaxSliverAreaPx2: 0,
    });
    expect(regions).toHaveLength(1);
    // The crux of B#1: the interior window is now classed PARITY (not the old
    // re-baseline blind spot), so it is no longer waved through as an AA edge.
    expect(regions[0]!.parityClass).toBe('parity');
    expect(regions[0]!.aaEdge).toBe(false);
    // A single 64px² window stays under the area cap, so it trips the gate via the
    // MSSIM guard rather than as an oversized parity region — either way: NOT a pass.
    const v = parityVerdict(0.5, regions, { mssimGate: 0.995, maxRegionAreaPx2: 256 });
    expect(v.pass).toBe(false);
  });

  it('a SUB-32px (24×24) box with only a 1px-edge AA band still PASSES', () => {
    // Only the OUTER ring of the 3×3 grid diverges (the perimeter band); the
    // center cell matches. None of the ring cells reach the 6px-eroded interior
    // (x∈[6,18] only contains cell [1]) → AA edge → re-baseline → pass.
    const ring = (cx: number, cy: number): number =>
      cx === 0 || cy === 0 || cx === 2 || cy === 2 ? 0.4 : 1;
    const cells: number[][] = [];
    for (let cy = 0; cy < 3; cy++) {
      cells.push(Array.from({ length: 3 }, (_, cx) => ring(cx, cy)));
    }
    const windows = gridWindows(cells);
    const boxes = [box('r1', 'rect', 0, 0, 24, 24)];
    const regions = attributeDivergence(windows, boxes, { ssimThreshold: 0.995 });
    expect(regions).toHaveLength(1);
    expect(regions[0]!.parityClass).toBe('re-baseline');
    expect(regions[0]!.aaEdge).toBe(true);
    const v = parityVerdict(0.9, regions, { mssimGate: 0.995, maxRegionAreaPx2: 256 });
    expect(v.pass).toBe(true);
  });

  it('REGRESSION: a 24×24 box flooded with SSIM 0.1 (missing fill / wrong color) FAILS', () => {
    // The exact bug the review proved silent: a sub-32px box whose WHOLE area
    // diverges (every cell). With scaled erode the center cell reaches the
    // interior → parity fail, not a re-baseline pass.
    const cells = [
      [0.1, 0.1, 0.1],
      [0.1, 0.1, 0.1],
      [0.1, 0.1, 0.1],
    ];
    const windows = gridWindows(cells);
    const boxes = [box('r1', 'rect', 0, 0, 24, 24)];
    const regions = attributeDivergence(windows, boxes, { ssimThreshold: 0.995 });
    const v = parityVerdict(0.3, regions, { mssimGate: 0.995, maxRegionAreaPx2: 256 });
    expect(v.pass).toBe(false);
    expect(regions[0]!.parityClass).toBe('parity');
  });
});

describe('B#2-live — empty-kinds fringe adjacent to a re-baseline box is its AA edge', () => {
  // The LIVE corpus surfaced false parity-fails on `instances-1k` / `parity-surface`
  // at zoom-1x: divergent windows with EMPTY kinds (no projected box overlaps them)
  // and NEGATIVE worst-SSIM, sitting just OUTSIDE a re-baseline node's AABB. The
  // `debugRegion` shift-scan proved bestShift=0,0 with IDENTICAL mean RGB on both
  // renderers — i.e. NOT a content/shift bug, but the antialiased edge of a
  // re-baseline node (an instance snapshot's zoom-flat blur edge / a gradient or
  // shadow fringe) bleeding 1px past the crisp projected box. Such a fringe is the
  // re-baseline node's own edge → re-baseline, not a stray-content parity fail.
  //
  // The guard stays narrow: a multi-window block in TRUE empty background (near NO
  // re-baseline box) still stays PARITY, so a genuine stray-content bug is never hidden.

  it('an empty-kinds fringe within the AA band of a re-baseline box → re-baseline', () => {
    // A 2-window divergent strip at x=56..72 (cells 7,8) — OUTSIDE the re-baseline
    // box [0..56] but within the 16px AA erode of its right edge. It overlaps NO
    // box (empty kinds) but is that box's edge fringe.
    const cells: number[][] = [Array.from({ length: 10 }, (_, cx) => (cx === 7 || cx === 8 ? 0.2 : 1))];
    const windows = gridWindows(cells);
    const boxes = [box('inst', 'frame', 0, 0, 56, 24, /* reBaseline */ true)];
    const regions = attributeDivergence(windows, boxes, { ssimThreshold: 0.995 });
    expect(regions).toHaveLength(1);
    expect(regions[0]!.kinds).toEqual([]); // no box overlapped → empty kinds
    expect(regions[0]!.parityClass).toBe('re-baseline');
    expect(regions[0]!.aaEdge).toBe(true);
  });

  it('SAFETY NET: an empty-kinds block far from any re-baseline box stays PARITY', () => {
    // The same 2-window block, but the only box is a PARITY rect far away. Nothing
    // re-baseline is near → a real stray-content divergence → must stay parity.
    const cells: number[][] = [Array.from({ length: 10 }, (_, cx) => (cx === 7 || cx === 8 ? 0.2 : 1))];
    const windows = gridWindows(cells);
    const boxes = [box('r1', 'rect', 200, 200, 56, 56)];
    const regions = attributeDivergence(windows, boxes, { ssimThreshold: 0.995 });
    expect(regions).toHaveLength(1);
    expect(regions[0]!.kinds).toEqual([]);
    expect(regions[0]!.parityClass).toBe('parity');
    expect(regions[0]!.aaEdge).toBe(false);
  });

  it('SAFETY NET: a fringe near a PARITY box (not re-baseline) stays PARITY', () => {
    // Edge fringe adjacent to a plain rect (parity) — a plain-rect edge MUST match
    // pixel-for-pixel, so its fringe divergence is a real parity concern, not waved.
    const cells: number[][] = [Array.from({ length: 10 }, (_, cx) => (cx === 7 || cx === 8 ? 0.2 : 1))];
    const windows = gridWindows(cells);
    const boxes = [box('r1', 'rect', 0, 0, 56, 24, /* reBaseline */ false)];
    const regions = attributeDivergence(windows, boxes, { ssimThreshold: 0.995 });
    expect(regions).toHaveLength(1);
    expect(regions[0]!.parityClass).toBe('parity');
  });
});

describe('B#8 — gate cap alignment (boundary proof at 256)', () => {
  // The harness now runs at MAX_PARITY_REGION_PX2 = 256 (16×16), matching the
  // cap every synthetic validates against. Prove a 257–1024px² interior bug
  // (which the OLD 1024 cap would have tolerated) FAILS at the aligned 256 cap.

  it('a 320px² interior divergent block (>256, ≤1024) FAILS at the aligned cap', () => {
    // 5 divergent 8px windows = 320px² in the interior of a 56×56 box. Under the
    // old 1024 cap this passed; under the aligned 256 cap it FAILS.
    const cells: number[][] = [];
    for (let cy = 0; cy < 7; cy++) {
      cells.push(
        Array.from({ length: 7 }, (_, cx) =>
          // A plus-shaped 5-window interior block centered at (3,3).
          (cx === 3 && cy >= 2 && cy <= 4) || (cy === 3 && cx >= 2 && cx <= 4) ? 0.2 : 1,
        ),
      );
    }
    const windows = gridWindows(cells);
    const boxes = [box('r1', 'rect', 0, 0, 56, 56)];
    const regions = attributeDivergence(windows, boxes, { ssimThreshold: 0.995 });
    expect(regions).toHaveLength(1);
    expect(regions[0]!.areaPx2).toBe(5 * 64); // 320px²
    expect(regions[0]!.parityClass).toBe('parity');
    const v = parityVerdict(0.8, regions, { mssimGate: 0.995, maxRegionAreaPx2: 256 });
    expect(v.pass).toBe(false);
    expect(v.parityFailures).toHaveLength(1);
  });
});

describe('parityVerdict', () => {
  it('passes a clean frame (no divergent regions, mssim above gate)', () => {
    const v = parityVerdict(0.999, [], { mssimGate: 0.995, maxRegionAreaPx2: 256 });
    expect(v.pass).toBe(true);
    expect(v.parityFailures).toEqual([]);
  });

  it('fails on a parity-class region larger than the area cap', () => {
    // A large interior divergent block under a big rect (reaches the eroded
    // interior → genuine bug) larger than the area cap → parity fail.
    const cells: number[][] = [];
    for (let cy = 0; cy < 7; cy++) {
      cells.push(
        Array.from({ length: 7 }, (_, cx) =>
          cx >= 2 && cx <= 4 && cy >= 2 && cy <= 4 ? 0.3 : 1,
        ),
      );
    }
    const windows = gridWindows(cells);
    const boxes = [box('r1', 'rect', 0, 0, 56, 56)];
    const regions = attributeDivergence(windows, boxes, { ssimThreshold: 0.995 });
    const v = parityVerdict(0.9, regions, { mssimGate: 0.995, maxRegionAreaPx2: 128 });
    expect(v.pass).toBe(false);
    expect(v.parityFailures).toHaveLength(1);
    expect(v.reBaselineRegions).toHaveLength(0);
  });

  it('does NOT fail on re-baseline regions even when large + low mssim', () => {
    const windows = gridWindows([
      [0.2, 0.2],
      [0.2, 0.2],
    ]);
    const boxes = [box('t1', 'text', 0, 0, 16, 16)];
    const regions = attributeDivergence(windows, boxes, { ssimThreshold: 0.995 });
    // mssim well below the gate, but ALL divergence is re-baseline → pass + flagged.
    const v = parityVerdict(0.6, regions, { mssimGate: 0.995, maxRegionAreaPx2: 64 });
    expect(v.pass).toBe(true);
    expect(v.parityFailures).toHaveLength(0);
    expect(v.reBaselineRegions).toHaveLength(1);
  });

  it('tolerates a tiny parity AA-fringe region below the area cap', () => {
    const windows = gridWindows([[0.9, 1, 1]]);
    const boxes = [box('r1', 'rect', 0, 0, 8, 8)];
    const regions = attributeDivergence(windows, boxes, { ssimThreshold: 0.995 });
    // One 64px² parity region, cap 256 → no parity failure; mssim high → pass.
    const v = parityVerdict(0.997, regions, { mssimGate: 0.995, maxRegionAreaPx2: 256 });
    expect(v.pass).toBe(true);
  });
});
