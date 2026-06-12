import { describe, it, expect } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { buildBenchScene, BENCH_SCENES } from '@/features/editor/bench/buildBenchScene';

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
    for (const type of ['ellipse', 'line', 'arrow', 'path', 'section'] as const) {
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
      [...g.getAllNodes().values()].map((n) => ({ t: n.components.transform, f: n.components.fills }));
    expect(dump(a)).toEqual(dump(b));
  });
  it('knows all scenes S1–S5', () => {
    expect(Object.keys(BENCH_SCENES)).toEqual([
      'mixed-1k', 'mixed-10k', 'rects-50k', 'text-5k', 'effects-2k',
    ]);
  });
});
