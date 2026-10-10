import { expect } from 'vitest';
import { fc, it } from '@fast-check/vitest';
import { createNode, type NodeType } from '@repo/engine/nodes';
import {
  DEFAULT_FLEX_LAYOUT,
  DEFAULT_FLEX_ITEM_LAYOUT,
} from '@repo/engine/layout';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { getPreparedTranslationReadout } from '../../../src/core/PreparedTranslationReadout';
import type { GesturePresence } from '../../../src/core/PresenceProvider';
import { oracle, plan } from '../_translationReadoutFixtures';
const types: NodeType[] = [
  'rect',
  'ellipse',
  'polygon',
  'star',
  'path',
  'line',
  'arrow',
  'text',
  'image',
  'frame',
];

it.prop(
  [fc.integer({ min: -100, max: 100 }), fc.integer({ min: -100, max: 100 })],
  { numRuns: 40 },
)(
  'matches full projection across types, affine ancestry, flow children and fractional/large deltas',
  (x, y) => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({
      ...createNode('frame', {
        transform: {
          x: 87.125,
          y: -47.75,
          rotation: 27,
          skew: 12,
          flipHorizontal: true,
        },
      }),
      id: 'parent',
    });
    graph.addNode(
      {
        ...createNode('frame', {
          children: { clipContent: false, flexLayout: DEFAULT_FLEX_LAYOUT },
        }),
        id: 'flex',
      },
      'parent',
    );
    const ids: string[] = [];
    for (const type of types)
      for (const parentId of [null, 'parent', 'flex'])
        for (let copy = 0; copy < 3; copy++) {
          const node = createNode(type, {
            transform: {
              x: x + 0.125,
              y: y - 0.4999,
              width: 31.75,
              height: 17.125,
              rotation: 19,
              skew: 7,
              flipHorizontal: true,
            },
            ...(parentId === 'flex'
              ? {
                  layoutChild: {
                    ...DEFAULT_FLEX_ITEM_LAYOUT,
                    participation: copy === 1 ? 'flow' : 'absolute',
                  },
                }
              : {}),
          });
          node.id = `${type}-${parentId}-${copy}`;
          if (node.components.points)
            node.components.points.points = [
              [-23.75, -13.5],
              [38.125, 21.375],
            ];
          graph.addNode(node, parentId, undefined, {
            preserveFractionalPosition: true,
          });
          ids.push(node.id);
        }
    const nodes = ids.map((id) => graph.getNode(id)!);
    const { prepared, start } = plan(graph, nodes);
    try {
      for (const delta of [0, 0.499999999, -0.500000001, 17.137, -1e8, 1e8]) {
        const frame = prepared.project({
          x: start.x + delta,
          y: start.y - delta * 0.73,
        });
        const presence: GesturePresence = {
          ...frame.presence,
          gestureId: 'test',
          kind: 'drag',
        };
        const reader = getPreparedTranslationReadout(graph, presence)!;
        for (const subset of [
          nodes,
          nodes.slice(1, 4),
          nodes.filter((n) => n.type === 'line'),
          nodes.filter((n) => n.parentId === 'flex'),
          [...nodes].reverse(),
        ]) {
          expect(reader.read(subset, presence)).toEqual(
            oracle(graph, subset, presence),
          );
        }
      }
    } finally {
      prepared.dispose();
      graph.destroy();
    }
  },
);
