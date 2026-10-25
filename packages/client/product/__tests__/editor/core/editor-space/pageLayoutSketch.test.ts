import { describe, expect, it } from 'vitest';
import { createStandaloneSceneGraph, createTestNode } from '@repo/engine/testing';
import { pageLayoutSketch } from '@/features/editor/core/editor-space/pageLayoutSketch';

describe('pageLayoutSketch', () => {
  it('answers nothing for an empty page', () => {
    expect(pageLayoutSketch(createStandaloneSceneGraph())).toBe(null);
  });

  it("frames the page's top-level boxes in one view box", () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(
      createTestNode('frame', { transform: { x: 0, y: 0, width: 100, height: 50 } }),
    );
    graph.addNode(
      createTestNode('rect', { transform: { x: 200, y: 100, width: 40, height: 40 } }),
    );
    const sketch = pageLayoutSketch(graph);
    expect(sketch?.viewBox).toBe('0 0 240 140');
    expect(sketch?.boxes).toHaveLength(2);
  });
});
