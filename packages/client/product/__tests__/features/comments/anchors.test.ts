import { describe, expect, it } from 'vitest';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import { anchorAt, anchorWorldPoint } from '@/features/comments/core/anchors';

function scene() {
  const graph = createStandaloneSceneGraph();
  const rect = createTestNode('rect', {
    transform: { x: 100, y: 100, width: 50, height: 40 },
  });
  graph.addNode(rect);
  const instance = createTestNode('frame', {
    transform: { x: 300, y: 0, width: 100, height: 100 },
    instance: { componentSetId: 'set', variantId: 'v' },
  });
  graph.addNode(instance);
  const layer = createTestNode('rect', {
    transform: { x: 10, y: 10, width: 20, height: 20 },
  });
  graph.addNode(layer, instance.id);
  return { graph, rect, instance, layer };
}

describe('comment anchors', () => {
  it('anchors a click on a node to that node with the click offset', () => {
    const { graph, rect } = scene();
    expect(anchorAt(graph, 'p', { x: 110, y: 115 })).toEqual({
      kind: 'node',
      pageId: 'p',
      nodeId: rect.id,
      offsetX: 10,
      offsetY: 15,
      fallbackX: 110,
      fallbackY: 115,
    });
  });

  it('anchors a click on empty canvas to the page point', () => {
    const { graph } = scene();
    expect(anchorAt(graph, 'p', { x: -50, y: 900 })).toEqual({
      kind: 'point',
      pageId: 'p',
      x: -50,
      y: 900,
    });
  });

  it('anchors a layer inside an instance to the instance', () => {
    const { graph, instance } = scene();
    const anchor = anchorAt(graph, 'p', { x: 315, y: 15 });
    expect(anchor).toMatchObject({
      kind: 'node',
      nodeId: instance.id,
      offsetX: 15,
      offsetY: 15,
    });
  });

  it('anchorWorldPoint follows a moved node', () => {
    const { graph, rect } = scene();
    const anchor = anchorAt(graph, 'p', { x: 110, y: 115 });
    graph.updateComponent(rect.id, 'transform', { x: 200, y: 300 });
    expect(anchorWorldPoint(graph, anchor)).toEqual({
      point: { x: 210, y: 315 },
      detached: false,
    });
  });

  it('anchorWorldPoint falls back when the node is gone', () => {
    const { graph, rect } = scene();
    const anchor = anchorAt(graph, 'p', { x: 110, y: 115 });
    graph.removeNode(rect.id);
    expect(anchorWorldPoint(graph, anchor)).toEqual({
      point: { x: 110, y: 115 },
      detached: true,
    });
  });

  it('a point anchor is where it was placed', () => {
    const { graph } = scene();
    expect(
      anchorWorldPoint(graph, { kind: 'point', pageId: 'p', x: 1, y: 2 }),
    ).toEqual({ point: { x: 1, y: 2 }, detached: false });
  });
});
