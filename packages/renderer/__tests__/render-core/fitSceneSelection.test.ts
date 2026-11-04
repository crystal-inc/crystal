import { describe, expect, it } from 'vitest';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import { getNodeRotatedVisualBounds } from '@repo/engine/geometry';
import { frameSceneSelection } from '../../src/render-core/capture';
import { fitSceneSelection } from '../../src/render-core/fitSceneSelection';

const viewport = {
  width: 1,
  height: 1,
  scale: 1,
  contentsOnly: false,
  background: { kind: 'transparent' as const },
  maxOutputBytes: 1024,
};

describe('canonical selection framing', () => {
  it('frames a borrowed scene without translating roots or publishing a graph mutation', () => {
    const graph = createStandaloneSceneGraph();
    const root = createTestNode('frame', {
      transform: { x: -20.5, y: 33.25, width: 100, height: 50, rotation: 90 },
    });
    root.id = 'borrowed';
    graph.addNode(root);
    try {
      const beforeVersion = graph.getVersion();
      const beforeTransform = {
        ...graph.getNode(root.id)!.components.transform,
      };
      const framed = frameSceneSelection(
        graph,
        [root.id],
        [root.id],
        viewport,
        { kind: 'fit-selection', maxEdgePx: 50, maxScale: 2 },
      );
      expect(framed).toMatchObject({
        ok: true,
        viewport: { width: 50, height: 100, scale: 0.5 },
      });
      expect(graph.getVersion()).toBe(beforeVersion);
      expect(graph.getNode(root.id)!.components.transform).toEqual(
        beforeTransform,
      );
    } finally {
      graph.destroy();
    }
  });

  it('fits rotated visual extents and negative origins without stretching either axis', () => {
    const graph = createStandaloneSceneGraph();
    const root = createTestNode('frame', {
      transform: { x: -20, y: -30, width: 100, height: 50, rotation: 90 },
    });
    root.id = 'rotated';
    graph.addNode(root);
    try {
      const original = { ...graph.getNode(root.id)!.components.transform };
      const fitted = fitSceneSelection(graph, [root.id], [root.id], viewport, {
        kind: 'fit-selection',
        maxEdgePx: 50,
        maxScale: 2,
      });
      if (!fitted.ok) throw new Error(JSON.stringify(fitted.error));
      expect(fitted.framing.bounds).toEqual({
        x: 5,
        y: -55,
        width: 50,
        height: 100,
      });
      expect(fitted.viewport).toMatchObject({
        width: 50,
        height: 100,
        scale: 0.5,
      });
      expect(fitted.framing.geometry).toEqual([
        { id: root.id, transform: original },
      ]);
      expect(getNodeRotatedVisualBounds(graph, root.id)).toEqual({
        x: 0,
        y: 0,
        width: 50,
        height: 100,
      });
    } finally {
      graph.destroy();
    }
  });

  it('keeps space between selected roots and translates their context together', () => {
    const graph = createStandaloneSceneGraph();
    for (const [id, x] of [
      ['left', -100],
      ['right', 200],
      ['definition', 1000],
    ] as const) {
      const node = createTestNode('frame', {
        transform: { x, y: -20, width: 100, height: 100 },
      });
      node.id = id;
      graph.addNode(node);
    }
    try {
      const fitted = fitSceneSelection(
        graph,
        ['left', 'right'],
        ['left', 'right', 'definition'],
        viewport,
        { kind: 'fit-selection', maxEdgePx: 200, maxScale: 2 },
      );
      if (!fitted.ok) throw new Error(JSON.stringify(fitted.error));
      expect(fitted.framing.bounds).toEqual({
        x: -100,
        y: -20,
        width: 400,
        height: 100,
      });
      expect(fitted.viewport).toMatchObject({
        width: 400,
        height: 100,
        scale: 0.5,
      });
      expect(graph.getNode('definition')!.components.transform).toMatchObject({
        x: 1100,
        y: 0,
      });
      expect(fitted.framing.roots.map((root) => root.id)).toEqual([
        'left',
        'right',
      ]);
    } finally {
      graph.destroy();
    }
  });

  it('retains the canonical world-size ceiling even when the requested output would be small', () => {
    const graph = createStandaloneSceneGraph();
    const root = createTestNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 1_048_577 },
    });
    root.id = 'large';
    graph.addNode(root);
    try {
      const before = graph.getVersion();
      expect(
        fitSceneSelection(graph, [root.id], [root.id], viewport, {
          kind: 'fit-selection',
          maxEdgePx: 500,
          maxScale: 2,
        }),
      ).toMatchObject({
        ok: false,
        error: {
          kind: 'resource-limit',
          limit: 'dimension',
          actual: 1_048_577,
          maximum: 1_048_576,
        },
      });
      expect(graph.getVersion()).toBe(before);
    } finally {
      graph.destroy();
    }
  });
});
