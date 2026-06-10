import { describe, it, expect } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { buildBenchScene, BENCH_SCENES } from '@/features/editor/bench/buildBenchScene';

describe('buildBenchScene', () => {
  it('S1: tworzy dokładnie zadaną liczbę węzłów top-level wg proporcji', () => {
    const graph = createStandaloneSceneGraph();
    buildBenchScene(graph, 'mixed-1k');
    const all = [...graph.getAllNodes().values()];
    const frames = all.filter((n) => n.type === 'frame');
    expect(graph.getRootIds().length).toBe(1000);
    expect(frames.length).toBe(50); // 5% z 1000
    expect(all.length).toBe(1000 + 50 * 10);
    expect(all.filter((n) => n.type === 'text').length).toBe(100);
  });
  it('jest deterministyczny (ten sam seed → te same transformy I fills)', () => {
    const a = createStandaloneSceneGraph();
    const b = createStandaloneSceneGraph();
    buildBenchScene(a, 'mixed-1k');
    buildBenchScene(b, 'mixed-1k');
    const dump = (g: ReturnType<typeof createStandaloneSceneGraph>) =>
      [...g.getAllNodes().values()].map((n) => ({ t: n.components.transform, f: n.components.fills }));
    expect(dump(a)).toEqual(dump(b));
  });
  it('zna wszystkie sceny S1–S5', () => {
    expect(Object.keys(BENCH_SCENES)).toEqual([
      'mixed-1k', 'mixed-10k', 'rects-50k', 'text-5k', 'effects-2k',
    ]);
  });
});
