import { fc, it } from '@fast-check/vitest';
import { beforeEach, expect } from 'vitest';
import { setIdGenerator } from '@repo/shared';

import { createNode, type NodeType } from '../../../src/nodes';
import { resolveStyleTargetIds } from '../../../src/scene/hierarchy';
import { createStandaloneSceneGraph } from '../../../src/testing';

let counter = 0;
beforeEach(() => {
  counter = 0;
  setIdGenerator(() => `style-target-${++counter}`);
});

const nodeType = fc.constantFrom<NodeType>(
  'rect',
  'ellipse',
  'frame',
  'line',
  'image',
  'slice',
);

it.prop([fc.array(nodeType, { minLength: 1, maxLength: 12 })], {
  numRuns: 150,
})(
  'duplicate and overlapping selections never duplicate descendant targets',
  (types) => {
    const graph = createStandaloneSceneGraph();
    const group = createNode('group', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(group);
    for (const type of types) {
      graph.addNode(
        createNode(type, {
          transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
        }),
        group.id,
      );
    }

    const targets = resolveStyleTargetIds(graph, [group.id], 'fill');
    expect(new Set(targets).size).toBe(targets.length);
    expect(
      resolveStyleTargetIds(graph, [group.id, ...targets, group.id], 'fill'),
    ).toEqual(targets);
    expect(targets.every((id) => graph.getNode(id)?.type !== 'group')).toBe(
      true,
    );
  },
);
