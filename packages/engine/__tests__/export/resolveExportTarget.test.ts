import { describe, expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { resolveExportTarget } from '@repo/engine/export';
import { createStandaloneSceneGraph } from '@repo/engine/testing';

describe('resolveExportTarget', () => {
  it('describes a Slice as its transformed crop region, never as content', () => {
    const graph = createStandaloneSceneGraph();
    const slice = createNode('slice', {
      transform: {
        x: 10,
        y: 20,
        width: 120,
        height: 80,
        rotation: 90,
      },
    });
    graph.addNode(slice);

    expect(resolveExportTarget(graph, slice.id, true)).toEqual({
      kind: 'slice-region',
      nodeId: slice.id,
      width: 120,
      height: 80,
      worldTransform: {
        a: 0,
        b: 1,
        c: -1,
        d: 0,
        tx: 110,
        ty: 0,
      },
    });
  });

  it('leaves non-Slice framing and contentsOnly unchanged', () => {
    const graph = createStandaloneSceneGraph();
    const rect = createNode('rect', {
      transform: {
        x: 10,
        y: 20,
        width: 120,
        height: 80,
        rotation: 0,
      },
    });
    graph.addNode(rect);

    expect(resolveExportTarget(graph, rect.id, false)).toEqual({
      kind: 'node-subtree',
      nodeId: rect.id,
      width: 120,
      height: 80,
      contentsOnly: false,
    });
  });
});
