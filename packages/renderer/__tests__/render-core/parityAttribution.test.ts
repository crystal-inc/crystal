import { describe, it, expect } from 'vitest';
import {
  attributeDivergence,
  parityVerdict,
  type ProjectedNodeBox,
} from '@repo/renderer/render-core/parityAttribution';
import type { SsimWindow } from '@repo/renderer/render-core/ssim';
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
    // One divergent window at cell (0,0) [pixels 0..8], a rect covers it.
    const windows = gridWindows([
      [0.4, 1, 1],
      [1, 1, 1],
    ]);
    const boxes = [box('r1', 'rect', 0, 0, 8, 8)];
    const regions = attributeDivergence(windows, boxes, { ssimThreshold: 0.995 });
    expect(regions).toHaveLength(1);
    expect(regions[0]!.kinds).toEqual(['rect']);
    expect(regions[0]!.parityClass).toBe('parity');
    expect(regions[0]!.areaPx2).toBe(64);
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

describe('parityVerdict', () => {
  it('passes a clean frame (no divergent regions, mssim above gate)', () => {
    const v = parityVerdict(0.999, [], { mssimGate: 0.995, maxRegionAreaPx2: 256 });
    expect(v.pass).toBe(true);
    expect(v.parityFailures).toEqual([]);
  });

  it('fails on a parity-class region larger than the area cap', () => {
    const windows = gridWindows([
      [0.3, 0.3],
      [0.3, 0.3],
    ]);
    // 2×2 cluster of 8px windows over a rect → 256px² region (cap 128 → fail).
    const boxes = [box('r1', 'rect', 0, 0, 16, 16)];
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
