import { expect } from 'vitest';
import { fc, it } from '@fast-check/vitest';
import { createNode } from '@repo/engine/nodes';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { SceneGeometrySystem } from '../../../src/systems/SceneGeometryProjection';
import { effectiveSceneGraph } from '../../../src/rendering/helpers/effectiveSceneGraph';
import { geometryTestScene } from '../_geometryTestScene';
import { allDirty, drain } from './_fixedFreeGeometryFixture';

const ITEMS = ['a', 'b', 'c', 'd'];

function page() {
  const graph = createStandaloneSceneGraph();
  const row = createNode('frame', {
    transform: { x: 0, y: 0, width: 10, height: 10 },
    children: {
      clipContent: false,
      flexLayout: { ...DEFAULT_FLEX_LAYOUT, sizing: { horizontal: 'hug', vertical: 'hug' } },
    },
  });
  row.id = 'row';
  graph.addNode(row);
  for (const id of ITEMS) {
    const item = createNode('rect', { transform: { x: 0, y: 0, width: 40, height: 20 } });
    item.id = id;
    graph.addNode(item, row.id);
  }
  const lone = createNode('frame', { transform: { x: 500, y: 0, width: 50, height: 50 } });
  lone.id = 'lone';
  graph.addNode(lone);
  const system = new SceneGeometrySystem();
  system.init({
    localScene: geometryTestScene(graph),
    state: {
      getGraph: () => graph,
      getEditingState: () => ({ nodeId: null }),
      commitEphemeral: (write: () => void) => write(),
    },
  } as never);
  system.update();
  drain(graph);
  return { graph, system };
}

function geometry(graph: ReturnType<typeof createStandaloneSceneGraph>) {
  return [...effectiveSceneGraph(graph, geometryTestScene(graph)).getAllNodes()].map(
    ([id, node]) => [id, node.components.transform],
  );
}

// What a Token change (add, edit, remove, Theme or status switch) can do to
// geometry: propagation writes the bound values of its consumers.
const write = fc.oneof(
  fc.record({
    kind: fc.constant('size' as const),
    id: fc.constantFrom(...ITEMS),
    width: fc.integer({ min: 1, max: 200 }),
    height: fc.integer({ min: 1, max: 200 }),
  }),
  fc.record({ kind: fc.constant('gap' as const), gap: fc.integer({ min: 0, max: 48 }) }),
);

it.prop([fc.array(fc.array(write, { maxLength: 4 }), { minLength: 1, maxLength: 5 })], {
  numRuns: 60,
})('a Token frame settles exactly as a whole-scene projection', (frames) => {
  const candidate = page();
  const reference = page();
  try {
    for (const frame of frames) {
      for (const { graph } of [candidate, reference])
        graph.batchUpdate(() => {
          for (const w of frame) {
            if (w.kind === 'size')
              graph.updateComponent(w.id, 'transform', { width: w.width, height: w.height });
            else
              graph.updateComponent('row', 'children', {
                flexLayout: {
                  ...DEFAULT_FLEX_LAYOUT,
                  distribution: { mode: 'packed', gap: w.gap },
                  sizing: { horizontal: 'hug', vertical: 'hug' },
                },
              });
          }
        });
      candidate.system.update({ ...drain(candidate.graph), tokens: true });
      drain(reference.graph);
      reference.system.update(allDirty());
      expect(geometry(candidate.graph)).toEqual(geometry(reference.graph));
    }
  } finally {
    for (const { graph, system } of [candidate, reference]) {
      system.destroy();
      graph.destroy();
    }
  }
});
