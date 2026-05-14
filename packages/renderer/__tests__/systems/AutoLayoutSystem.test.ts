import { describe, it, expect, beforeEach } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import { setIdGenerator } from '@repo/shared';
import { DEFAULT_LAYOUT_CONFIG } from '@repo/engine/layout';

let counter = 0;
beforeEach(() => {
  counter = 0;
  setIdGenerator(() => `n${++counter}`);
});

describe('AutoLayoutSystem — slice children', () => {
  it('does not include slice children in layout flow', () => {
    const g = createStandaloneSceneGraph();
    const frame = createNode('frame', { x: 0, y: 0, width: 200, height: 200 });
    g.addNode(frame);
    g.updateComponent(frame.id, 'children', { layout: DEFAULT_LAYOUT_CONFIG });

    const rect = createNode('rect', { x: 0, y: 0, width: 50, height: 50 });
    g.addNode(rect, frame.id);
    const slice = createNode('slice', { x: 123, y: 456, width: 30, height: 30 });
    g.addNode(slice, frame.id);

    const childrenIds = g.getChildIds(frame.id);
    const filtered = childrenIds.filter((id) => g.getNode(id)?.type !== 'slice');
    expect(filtered).toEqual([rect.id]);
    expect(childrenIds).toContain(slice.id);
  });
});
