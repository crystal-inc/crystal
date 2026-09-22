import assert from 'node:assert/strict';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '../../packages/engine/src/testing';
import { uniformValue } from '../../packages/shared/src/index';
import {
  captureContinuationNeighborhood,
  detectContinuationEdit,
  proposeCanvasContinuation,
  type CanvasContinuation,
  type ContinuationEdit,
} from '../../packages/client/product/src/features/canvas-autocomplete/continuation';
import type { ContinuationProperty } from '../../packages/client/product/src/features/canvas-autocomplete/properties';

type Graph = ReturnType<typeof createStandaloneSceneGraph>;
interface Fixture {
  id: string;
  property: ContinuationProperty;
  edits: readonly { id: string; value: number }[];
  useful: boolean;
  expectedCandidate: boolean;
  setup?: (graph: Graph) => void;
}

const repeat = (value: number) => [
  { id: 'a', value },
  { id: 'b', value },
];
const fixtures: readonly Fixture[] = [
  ...(
    ['width', 'height', 'opacity', 'cornerRadius', 'cornerSmoothing'] as const
  ).map((property) => ({
    id: `repeat-${property}`,
    property,
    edits: repeat(
      property === 'opacity' || property === 'cornerSmoothing' ? 0.5 : 24,
    ),
    useful: true,
    expectedCandidate: true,
  })),
  {
    id: 'one-edit',
    property: 'cornerRadius',
    edits: [{ id: 'a', value: 12 }],
    useful: false,
    expectedCandidate: false,
  },
  {
    id: 'same-node-twice',
    property: 'cornerRadius',
    edits: [
      { id: 'a', value: 12 },
      { id: 'a', value: 24 },
    ],
    useful: false,
    expectedCandidate: false,
  },
  {
    id: 'different-values',
    property: 'cornerRadius',
    edits: [
      { id: 'a', value: 12 },
      { id: 'b', value: 24 },
    ],
    useful: false,
    expectedCandidate: false,
  },
  {
    id: 'locked-target',
    property: 'cornerRadius',
    edits: repeat(12),
    useful: false,
    expectedCandidate: false,
    setup: (graph) =>
      graph.updateComponent('c', 'appearance', { locked: true }),
  },
  {
    id: 'hidden-target',
    property: 'cornerRadius',
    edits: repeat(12),
    useful: false,
    expectedCandidate: false,
    setup: (graph) =>
      graph.updateComponent('c', 'appearance', { visible: false }),
  },
  {
    id: 'different-width',
    property: 'cornerRadius',
    edits: repeat(12),
    useful: false,
    expectedCandidate: false,
    setup: (graph) => graph.updateComponent('c', 'transform', { width: 150 }),
  },
  {
    id: 'already-updated',
    property: 'cornerRadius',
    edits: repeat(12),
    useful: false,
    expectedCandidate: false,
    setup: (graph) =>
      graph.updateComponent('c', 'cornerRadius', {
        cornerRadius: uniformValue(12),
      }),
  },
  // Structural repetition is real, but the authored semantic exception makes this a negative label.
  // It intentionally exposes a limitation of the local baseline rather than demanding perfect scores.
  {
    id: 'semantic-exception',
    property: 'opacity',
    edits: repeat(0.5),
    useful: false,
    expectedCandidate: true,
    setup: (graph) => {
      graph.updateNode('a', { name: 'Disabled action: Save' });
      graph.updateNode('b', { name: 'Disabled action: Publish' });
      graph.updateNode('c', {
        name: 'Enabled action: Cancel. Must remain fully opaque.',
      });
    },
  },
];

function edit(
  graph: Graph,
  id: string,
  property: ContinuationProperty,
  value: number,
) {
  switch (property) {
    case 'width':
    case 'height':
      graph.updateComponent(id, 'transform', { [property]: value });
      break;
    case 'opacity':
      graph.updateComponent(id, 'appearance', { opacity: value });
      break;
    case 'cornerRadius':
      graph.updateComponent(id, 'cornerRadius', {
        cornerRadius: uniformValue(value),
      });
      break;
    case 'cornerSmoothing':
      graph.updateComponent(id, 'cornerSmoothing', { cornerSmoothing: value });
      break;
  }
}

export interface Checkpoint {
  id: string;
  useful: boolean;
  candidate: CanvasContinuation | null;
  proposerMs: number;
}

export function buildCheckpoints(): Checkpoint[] {
  return fixtures.map((fixture) => {
    const graph = createStandaloneSceneGraph();
    try {
      for (const [index, id] of ['a', 'b', 'c'].entries()) {
        graph.addNode({
          ...createTestNode('rect', {
            transform: { x: index * 120, width: 100, height: 80 },
            cornerRadius: { cornerRadius: uniformValue(0) },
            cornerSmoothing: { cornerSmoothing: 0 },
          }),
          id,
          name: `Card ${id}`,
        });
      }
      fixture.setup?.(graph);
      let history: ContinuationEdit[] = [];
      let lastId = 'a';
      const started = performance.now();
      for (const change of fixture.edits) {
        lastId = change.id;
        const before = captureContinuationNeighborhood(graph, [change.id]);
        edit(graph, change.id, fixture.property, change.value);
        const after = captureContinuationNeighborhood(graph, [change.id]);
        const detected = detectContinuationEdit(before, after, change.id);
        history = detected ? [...history, detected].slice(-8) : [];
      }
      const candidate = proposeCanvasContinuation({
        pageId: 'synthetic-page',
        revision: fixture.id,
        history,
        nodes: captureContinuationNeighborhood(graph, [lastId]),
      });
      const proposerMs = performance.now() - started;
      assert.equal(
        Boolean(candidate),
        fixture.expectedCandidate,
        `Candidate contract changed for ${fixture.id}`,
      );
      if (candidate)
        assert.deepEqual(
          candidate.targetIds,
          ['c'],
          `Wrong continuation targets for ${fixture.id}`,
        );
      return { id: fixture.id, useful: fixture.useful, candidate, proposerMs };
    } finally {
      graph.destroy();
    }
  });
}
