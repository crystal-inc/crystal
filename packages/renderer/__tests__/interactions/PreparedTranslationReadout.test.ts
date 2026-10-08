import { expect, it, vi } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { getPreparedTranslationReadout } from '../../src/core/PreparedTranslationReadout';
import { oracle, plan } from './_translationReadoutFixtures';
it.each([1, 2, 400, 10_000])(
  'reduces identical expressions for %i roots without a per-frame scene walk',
  (count) => {
    const graph = createStandaloneSceneGraph();
    graph.batchUpdate(() => {
      for (let i = 0; i < count; i++)
        graph.addNode({
          ...createNode('rect', {
            transform: { x: -3, y: 5, width: 15, height: 10 },
          }),
          id: `r${i}`,
        });
    });
    const nodes = Array.from(
      { length: count },
      (_, i) => graph.getNode(`r${i}`)!,
    );
    const { prepared, start } = plan(graph, nodes);
    try {
      const first = {
        ...prepared.project({ x: start.x + 0.73, y: start.y + 0.91 }).presence,
        gestureId: 'test',
        kind: 'drag' as const,
      };
      expect(
        getPreparedTranslationReadout(graph, first)!.read(nodes, first),
      ).toEqual(oracle(graph, nodes, first));
      const reads = vi.spyOn(graph, 'getNode');
      for (let i = 2; i < 10; i++) {
        const presence = {
          ...prepared.project({ x: start.x + i * 0.73, y: start.y + i * 0.91 })
            .presence,
          gestureId: 'test',
          kind: 'drag' as const,
        };
        const overrides = vi.spyOn(presence.overrides, 'get');
        overrides.mockRestore();
        const expected = oracle(graph, nodes, presence);
        reads.mockClear();
        const accesses = vi.spyOn(presence.overrides, 'get');
        expect(
          getPreparedTranslationReadout(graph, presence)!.read(nodes, presence),
        ).toEqual(expected);
        expect(reads).not.toHaveBeenCalled();
        expect(accesses.mock.calls.length).toBeLessThanOrEqual(4);
        accesses.mockRestore();
        expect(overrides.mock.calls.length).toBeLessThanOrEqual(4);
      }
      expect(reads).not.toHaveBeenCalled();
      reads.mockRestore();
    } finally {
      prepared.dispose();
      graph.destroy();
    }
  },
  20_000,
);

it('requires exact producer/frame/source provenance and releases the plan on disposal', async () => {
  const graph = createStandaloneSceneGraph();
  graph.addNode({ ...createNode('rect'), id: 'r' });
  const nodes = [graph.getNode('r')!],
    { prepared, start } = plan(graph, nodes);
  const presence = {
    ...prepared.project({ x: start.x + 10, y: start.y + 20 }).presence,
    gestureId: 'test',
    kind: 'drag' as const,
  };
  expect(
    getPreparedTranslationReadout(graph, presence)!.read(nodes, presence),
  ).toEqual({ x: 10, y: 20 });
  expect(
    getPreparedTranslationReadout(graph, {
      ...presence,
      overrides: new Map(presence.overrides),
    }),
  ).toBeNull();
  expect(
    getPreparedTranslationReadout(graph, { ...presence, kind: 'resize' }),
  ).toBeNull();
  const foreign = createStandaloneSceneGraph();
  expect(getPreparedTranslationReadout(foreign, presence)).toBeNull();
  foreign.destroy();
  const reader = getPreparedTranslationReadout(graph, presence)!;
  prepared.dispose();
  expect(reader.read(nodes, presence)).toBeNull();
  expect(getPreparedTranslationReadout(graph, presence)).toBeNull();
  const next = plan(graph, nodes).prepared,
    fresh = {
      ...next.project({ x: 20, y: 30 }).presence,
      gestureId: 'new',
      kind: 'drag' as const,
    };
  graph.updateComponent('r', 'transform', { width: 150 });
  await Promise.resolve();
  expect(getPreparedTranslationReadout(graph, fresh)).toBeNull();
  next.dispose();
  graph.destroy();
});

it('does not infer equality from a bounded translation or project selected descendants/virtual copies', () => {
  const graph = createStandaloneSceneGraph();
  graph.addNode({ ...createNode('frame'), id: 'parent' });
  graph.addNode({ ...createNode('rect'), id: 'child' }, 'parent');
  const nodes = [graph.getNode('parent')!, graph.getNode('child')!],
    { prepared, start } = plan(graph, nodes);
  const presence = {
    ...prepared.project({ x: start.x + 0.137, y: start.y + 0.211 }).presence,
    gestureId: 'test',
    kind: 'drag' as const,
  };
  const reader = getPreparedTranslationReadout(graph, presence)!;
  expect(reader.read(nodes, presence)).toBeNull();
  expect(reader.read([{ ...nodes[0]! }], presence)).toBeNull();
  const changed = new Map(presence.overrides);
  changed.set('child', {
    transform: { ...presence.overrides.get('child')!.transform!, x: 123 },
  });
  expect(
    getPreparedTranslationReadout(graph, { ...presence, overrides: changed }),
  ).toBeNull();
  prepared.dispose();
  graph.destroy();
});

it('falls back when a finite world origin overflows during the centre conversion', () => {
  const graph = createStandaloneSceneGraph();
  graph.addNode({
    ...createNode('rect', { transform: { width: 1.6e308, height: 20 } }),
    id: 'large',
  });
  const nodes = [graph.getNode('large')!],
    { prepared } = plan(graph, nodes);
  const presence = {
    ...prepared.project({ x: 1.6e308, y: 10 }).presence,
    gestureId: 'test',
    kind: 'drag' as const,
  };
  expect(getPreparedTranslationReadout(graph, presence)).toBeNull();
  expect(oracle(graph, nodes, presence).x).toBe(1.6e308);
  prepared.dispose();
  graph.destroy();
});
