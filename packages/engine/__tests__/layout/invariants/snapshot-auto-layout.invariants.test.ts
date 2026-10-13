import { expect } from 'vitest';
import { it, fc } from '@fast-check/vitest';
import { createTestNode } from '../../../src/testing';
import {
  canonicalizeFlexState,
  autoLayoutPaintOrder,
  createAuthoredFlexState,
  inferSnapshotAutoLayout,
  resolveFlexLayout,
} from '../../../src/layout';

const coordinate = fc
  .integer({ min: -4000, max: 4000 })
  .map((value) => value / 8);
const box = fc.record({
  x: coordinate,
  y: coordinate,
  width: fc.integer({ min: 0, max: 2000 }).map((value) => value / 8),
  height: fc.integer({ min: 0, max: 2000 }).map((value) => value / 8),
  rotation: fc.integer({ min: -180, max: 180 }),
});

it.prop([
  fc.array(box, { maxLength: 16 }),
  fc.integer({ min: -180, max: 180 }),
])(
  'every admitted flex proposal preserves arbitrary source geometry and leaves inputs untouched',
  (boxes, rotation) => {
    const frame = createTestNode('frame', {
      transform: { x: 32, y: -17, width: 400, height: 300, rotation },
    });
    const nodes = boxes.map((transform, index) => {
      const node = createTestNode('rect');
      node.id = `child-${index}`;
      node.components.transform = transform;
      return node;
    });
    const before = structuredClone(nodes.map((node) => node.components));
    const proposal = inferSnapshotAutoLayout(frame, nodes);
    expect(proposal).not.toBeNull();
    if (!proposal) return;
    const host = {
      ...frame,
      components: {
        ...frame.components,
        children: {
          ...frame.components.children!,
          flexLayout: proposal.layout,
        },
      },
    };
    const children = proposal.childOrder
      .map((id) => nodes.find((node) => node.id === id)!)
      .map((node) => ({
        ...node,
        components: {
          ...node.components,
          layoutChild: proposal.items.get(node.id)!,
        },
      }));
    expect(autoLayoutPaintOrder(host, proposal.childOrder)).toEqual(
      nodes.map((node) => node.id),
    );
    const authored = createAuthoredFlexState(host, children, {
      surface: 'test',
      revision: '1',
    })!;
    const resolved = resolveFlexLayout(canonicalizeFlexState(authored).state);
    expect(resolved.diagnostics).toEqual([]);
    expect(resolved.container).toEqual(frame.components.transform);
    for (const child of children) {
      const actual = resolved.items.get(child.id) ?? child.components.transform;
      for (const field of ['x', 'y', 'width', 'height', 'rotation'] as const)
        expect(actual[field] ?? 0).toBeCloseTo(
          child.components.transform[field] ?? 0,
          6,
        );
    }
    expect(nodes.map((node) => node.components)).toEqual(before);
  },
);
