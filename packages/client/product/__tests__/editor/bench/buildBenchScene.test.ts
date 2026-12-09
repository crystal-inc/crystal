import type { BuiltinEffect } from '@repo/paint';
import { describe, it, expect } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import {
  buildBenchScene,
  BENCH_SCENES,
} from '@/features/editor/bench/buildBenchScene';

describe('buildBenchScene', () => {
  it('S1: creates exactly the specified number of top-level nodes by proportion', () => {
    const graph = createStandaloneSceneGraph();
    buildBenchScene(graph, 'mixed-1k');
    const all = [...graph.getAllNodes().values()];
    const frames = all.filter((n) => n.type === 'frame');
    // 1000 grid nodes + the 5-node all-kinds showcase row (B.7).
    expect(graph.getRootIds().length).toBe(1000 + 5);
    expect(frames.length).toBe(50); // 5% of 1000
    // grid (1000) + 50 frames × 10 children + showcase (5 roots + 1 section child)
    expect(all.length).toBe(1000 + 50 * 10 + 6);
    expect(all.filter((n) => n.type === 'text').length).toBe(100);
  });
  it('S1: showcase row contains one node of each non-grid kind', () => {
    const graph = createStandaloneSceneGraph();
    buildBenchScene(graph, 'mixed-1k');
    const all = [...graph.getAllNodes().values()];
    for (const type of [
      'ellipse',
      'line',
      'arrow',
      'path',
      'section',
    ] as const) {
      expect(all.filter((n) => n.type === type).length, type).toBe(1);
    }
    // The section holds exactly one child (the stick-out rect).
    const section = all.find((n) => n.type === 'section');
    expect(graph.getChildIds(section!.id).length).toBe(1);
  });
  it('is deterministic (same seed → same transforms AND fills)', () => {
    const a = createStandaloneSceneGraph();
    const b = createStandaloneSceneGraph();
    buildBenchScene(a, 'mixed-1k');
    buildBenchScene(b, 'mixed-1k');
    const dump = (g: ReturnType<typeof createStandaloneSceneGraph>) =>
      [...g.getAllNodes().values()].map((n) => ({
        t: n.components.transform,
        f: n.components.fills,
      }));
    expect(dump(a)).toEqual(dump(b));
  });
  it('knows all bench + corpus scenes', () => {
    expect(Object.keys(BENCH_SCENES)).toEqual([
      'mixed-1k',
      'mixed-10k',
      'rects-50k',
      'gradients-2k',
      'flat-2k',
      'text-5k',
      'effects-2k',
      'effects-layered-1k',
      'effects-backdrop-500',
      'instances-1k',
      'flat-100k',
      'real-file',
      'heavy-mixed',
      'parity-surface',
    ]);
  });
  it('keeps the effect benchmarks on their intended renderer paths', () => {
    const layered = createStandaloneSceneGraph();
    buildBenchScene(layered, 'effects-layered-1k');
    const layeredNodes = [...layered.getAllNodes().values()];
    expect(layeredNodes).toHaveLength(1000);
    expect(
      layeredNodes.every((n) => n.components.fills?.fills.length === 2),
    ).toBe(true);
    expect(
      new Set(
        layeredNodes.map(
          (n) =>
            (n.components.effects?.effects[0] as BuiltinEffect | undefined)
              ?.radius,
        ),
      ),
    ).toEqual(new Set([32, 64]));

    const backdrop = createStandaloneSceneGraph();
    buildBenchScene(backdrop, 'effects-backdrop-500');
    const backdropNodes = [...backdrop.getAllNodes().values()];
    expect(backdropNodes).toHaveLength(1500);
    expect(
      backdropNodes.filter(
        (n) => n.components.effects?.effects[0]?.type === 'backgroundBlur',
      ),
    ).toHaveLength(500);
  });
  it('S6 flat-100k: 100k flat root rects, no nesting', () => {
    const graph = createStandaloneSceneGraph();
    buildBenchScene(graph, 'flat-100k');
    const all = [...graph.getAllNodes().values()];
    expect(all.length).toBe(100000);
    expect(graph.getRootIds().length).toBe(100000);
    expect(all.every((n) => n.type === 'rect')).toBe(true);
  }, 60_000);
  it('S7 real-file: ~10k mixed nodes (cards + component set + instances)', () => {
    const graph = createStandaloneSceneGraph();
    buildBenchScene(graph, 'real-file');
    const all = [...graph.getAllNodes().values()];
    // 1980 cards × 5 + (set + variant + variantChild) + 24 instances.
    expect(all.length).toBe(1980 * 5 + 3 + 24);
    expect(all.filter((n) => n.type === 'text').length).toBe(1980);
    expect(all.filter((n) => n.type === 'image').length).toBe(1980);
    expect(all.filter((n) => n.components.instance).length).toBe(24);
  }, 60_000);
  it('S7 real-file is deterministic (same seed → same transforms AND fills)', async () => {
    const a = createStandaloneSceneGraph();
    const b = createStandaloneSceneGraph();
    buildBenchScene(a, 'real-file');
    // Building this stress fixture is deliberately CPU-heavy. Let Vitest's
    // worker service its RPC channel before starting the second full graph.
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    buildBenchScene(b, 'real-file');
    const dump = (g: ReturnType<typeof createStandaloneSceneGraph>) =>
      [...g.getAllNodes().values()].map((n) => ({
        t: n.components.transform,
        f: n.components.fills,
      }));
    expect(dump(a)).toEqual(dump(b));
  }, 120_000);

  describe('B#4 parity-surface (broadened drawing-surface coverage)', () => {
    it('covers radial/angular/diamond gradients, inside+outside strokes, smoothing, multi-fill, clip, image', () => {
      const graph = createStandaloneSceneGraph();
      buildBenchScene(graph, 'parity-surface');
      const all = [...graph.getAllNodes().values()];

      const gradientTypes = new Set<string>();
      for (const n of all) {
        for (const f of n.components.fills?.fills ?? []) {
          if (f.paint.type !== 'solid') gradientTypes.add(f.paint.type);
        }
      }
      expect(gradientTypes).toEqual(
        new Set(['radial-gradient', 'angular-gradient', 'diamond-gradient']),
      );

      const strokePositions = new Set<string>();
      for (const n of all) {
        for (const s of n.components.strokes?.strokes ?? [])
          strokePositions.add(s.position);
      }
      expect(strokePositions.has('inside')).toBe(true);
      expect(strokePositions.has('outside')).toBe(true);

      // cornerSmoothing squircle.
      expect(
        all.some(
          (n) => (n.components.cornerSmoothing?.cornerSmoothing ?? 0) > 0,
        ),
      ).toBe(true);

      // A multi-fill node (≥ 2 fills).
      expect(
        all.some((n) => (n.components.fills?.fills.length ?? 0) >= 2),
      ).toBe(true);

      // A clipped frame with an overflowing child.
      const clipped = all.find(
        (n) =>
          n.type === 'frame' && n.components.children?.clipContent === true,
      );
      expect(clipped).toBeDefined();
      expect(graph.getChildIds(clipped!.id).length).toBe(1);

      // An image node (gray placeholder until asset-push wiring lands).
      expect(all.some((n) => n.type === 'image')).toBe(true);
    });

    it('is deterministic (same seed → same transforms AND fills)', () => {
      const a = createStandaloneSceneGraph();
      const b = createStandaloneSceneGraph();
      buildBenchScene(a, 'parity-surface');
      buildBenchScene(b, 'parity-surface');
      const dump = (g: ReturnType<typeof createStandaloneSceneGraph>) =>
        [...g.getAllNodes().values()].map((n) => ({
          t: n.components.transform,
          f: n.components.fills,
        }));
      expect(dump(a)).toEqual(dump(b));
    });
  });
});
