import { describe, expect, it } from 'vitest';
import { createStandaloneSceneGraph } from '../../src/testing';
import { createNode } from '../../src/nodes/factory';
import { collectDescendantSnapshots } from '../../src/geometry/transform';

describe('collectDescendantSnapshots — section does not propagate', () => {
  it('omits descendants of selected sections from the scale map', () => {
    const graph = createStandaloneSceneGraph();
    const section = createNode('section', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const child = createNode('rect', { transform: { x: 10, y: 10, width: 20, height: 20, rotation: 0 } });
    graph.addNode(section);
    graph.addNode(child, section.id);

    const snaps = collectDescendantSnapshots(graph, new Set([section.id]));
    expect(snaps.has(child.id)).toBe(false);
  });

  it('still collects descendants of selected frames', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const child = createNode('rect', { transform: { x: 10, y: 10, width: 20, height: 20, rotation: 0 } });
    graph.addNode(frame);
    graph.addNode(child, frame.id);

    const snaps = collectDescendantSnapshots(graph, new Set([frame.id]));
    expect(snaps.has(child.id)).toBe(true);
  });
});
