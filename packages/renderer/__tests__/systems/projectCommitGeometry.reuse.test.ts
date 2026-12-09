import { describe, expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import {
  createStandaloneSceneGraph,
  createTestComponentIndex,
} from '@repo/engine/testing';
import {
  SceneGeometryProjection,
  projectCommitGeometry,
  type CommitGeometryReuse,
} from '../../src/systems/SceneGeometryProjection';
import { testCanvasStateProvider } from '../interactions/_testCanvasStateProvider';

/** A row frame that fills three children across its width. */
function rowScene() {
  const graph = createStandaloneSceneGraph();
  const frame = createNode('frame', {
    transform: { x: 0, y: 0, width: 300, height: 100, rotation: 0 },
    children: {
      flexLayout: {
        ...DEFAULT_FLEX_LAYOUT,
        direction: 'horizontal',
        sizing: { horizontal: 'fixed', vertical: 'fixed' },
        padding: { top: 0, right: 0, bottom: 0, left: 0 },
        distribution: { mode: 'packed', gap: 0 },
      },
    },
  });
  graph.addNode(frame);
  for (let index = 0; index < 3; index++) {
    graph.addNode(
      createNode('rect', {
        transform: {
          x: index * 100,
          y: 0,
          width: 100,
          height: 40,
          rotation: 0,
        },
        layoutChild: {
          sizing: { horizontal: 'fill', vertical: 'fixed' },
          participation: 'flow',
          bounds: { horizontal: {}, vertical: {} },
        },
      }),
      frame.id,
    );
  }
  const components = createTestComponentIndex(graph, 'page');
  const state = testCanvasStateProvider(
    graph,
    {
      getGraph: () => graph,
      getComponentIndex: () => components,
      getEditingState: () => ({ nodeId: null }),
    },
    'page',
  );
  return { graph, frame, state };
}

describe('projectCommitGeometry with a gesture-held dependency graph', () => {
  it('previews exactly what it previews without one, on every move', () => {
    const { graph, frame, state } = rowScene();
    const projection = new SceneGeometryProjection();
    const previous = new Map([[frame.id, { width: 300, height: 100 }]]);
    const reuse: CommitGeometryReuse = { key: 'structure-1' };
    const graphs = new Set<unknown>();

    for (const width of [360, 420, 240, 600]) {
      const source = new Map([
        [frame.id, { transform: { ...frame.components.transform, width } }],
      ]);
      const plain = projectCommitGeometry(
        projection,
        state,
        source,
        previous,
        graph,
      );
      const held = projectCommitGeometry(
        projection,
        state,
        source,
        previous,
        graph,
        reuse,
      );
      expect(held).toEqual(plain);
      expect(plain?.size).toBeGreaterThan(0);
      graphs.add(reuse.prepared?.graph);
    }

    // One graph served all four moves: that is the work a resize of many
    // frames repeated on every pointer move.
    expect(graphs.size).toBe(1);
    expect(reuse.prepared?.worklist.tasks).toBe(reuse.prepared?.graph.tasks);
    // The hierarchy orders of those tasks' nodes are sorted once with them.
    expect(reuse.prepared?.worklist.orders?.size).toBeGreaterThan(0);
  });

  it('builds a new graph when the structure key moves', () => {
    const { graph, frame, state } = rowScene();
    const projection = new SceneGeometryProjection();
    const previous = new Map([[frame.id, { width: 300, height: 100 }]]);
    const source = new Map([
      [frame.id, { transform: { ...frame.components.transform, width: 360 } }],
    ]);
    const reuse: CommitGeometryReuse = { key: 'structure-1' };
    projectCommitGeometry(projection, state, source, previous, graph, reuse);
    const first = reuse.prepared?.graph;
    expect(first).toBeDefined();

    reuse.key = 'structure-2';
    projectCommitGeometry(projection, state, source, previous, graph, reuse);
    expect(reuse.prepared?.graph).not.toBe(first);
  });
});
