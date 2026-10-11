import { expect } from 'vitest';
import { fc, it } from '@fast-check/vitest';
import { createNode } from '../../../src/nodes/factory';
import {
  prepareWrapInContainer,
  wrapInContainer,
} from '../../../src/operations/wrapInContainer';
import { fixture, wrapSnapshot } from '../_wrapFixture';

const placement = fc.record({
  parentAt: fc.nat({ max: 100 }),
  x: fc.integer({ min: -200, max: 200 }),
  y: fc.integer({ min: -200, max: 200 }),
  width: fc.integer({ min: 0, max: 100 }),
  height: fc.integer({ min: 0, max: 100 }),
  rotation: fc.constantFrom(-73, -20, 0, 17, 90, 173),
  skew: fc.constantFrom(-24, 0, 11),
  flipHorizontal: fc.boolean(),
});

it.prop(
  {
    containers: fc.array(placement, { maxLength: 8 }),
    children: fc.array(placement, { minLength: 1, maxLength: 6 }),
    sameParent: fc.boolean(),
    type: fc.constantFrom<'frame' | 'section' | 'group'>(
      'frame',
      'section',
      'group',
    ),
  },
  { numRuns: 200 },
)(
  'native parent factorization matches complete legacy placement on nested trees',
  ({ containers, children, sameParent, type }) => {
    const left = fixture();
    const right = fixture();
    try {
      const parentIds = containers.map(({ parentAt, ...transform }, index) => {
        const node = createNode('frame', { transform });
        node.id = `parent-${index}`;
        const parentIndex = (parentAt % (index + 1)) - 1;
        const parentId = parentIndex < 0 ? null : `parent-${parentIndex}`;
        left.graph.addNode(node, parentId);
        right.graph.addNode(node, parentId);
        return node.id;
      });
      const selected = children.map(({ parentAt, ...transform }, index) => {
        const node = createNode('rect', { transform });
        node.id = `child-${index}`;
        const parentIndex = (parentAt % (parentIds.length + 1)) - 1;
        const parentId = sameParent
          ? (parentIds.at(-1) ?? null)
          : (parentIds[parentIndex] ?? null);
        left.graph.addNode(node, parentId);
        right.graph.addNode(node, parentId);
        return node.id;
      });
      const prepared = prepareWrapInContainer(left.graph, selected, type);
      if (!prepared) throw new Error('Expected native prepared placement');
      prepared.materialize(prepared.container, new Map());
      const legacyId = wrapInContainer(right.graph, selected, type);
      if (!legacyId) throw new Error('Expected legacy placement');
      expect(wrapSnapshot(left.graph, prepared.container.id)).toEqual(
        wrapSnapshot(right.graph, legacyId),
      );
    } finally {
      left.dispose();
      right.dispose();
    }
  },
);
