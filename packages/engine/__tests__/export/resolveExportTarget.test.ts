import { describe, expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import {
  resolveExportChannelTarget,
  resolveExportTarget,
} from '@repo/engine/export';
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
    });
  });

  it('adapts Slice framing once for raster and PDF channel callers', () => {
    const graph = createStandaloneSceneGraph();
    const created = createNode('slice', {
      transform: { x: 0, y: 0, width: 1, height: 1, rotation: 0 },
    });
    const slice = {
      ...created,
      components: {
        ...created.components,
        transform: {
          ...created.components.transform,
          x: 10,
          y: 20,
          width: 120.25,
          height: 80.5,
          rotation: 90,
        },
      },
    };
    graph.addNode(slice);

    expect(resolveExportChannelTarget(graph, slice.id, true, true)).toEqual({
      target: resolveExportTarget(graph, slice.id, true),
      contentsOnly: false,
      bounds: { width: 120, height: 81 },
    });
    expect(resolveExportChannelTarget(graph, slice.id, true, false)).toEqual({
      target: resolveExportTarget(graph, slice.id, true),
      contentsOnly: false,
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
