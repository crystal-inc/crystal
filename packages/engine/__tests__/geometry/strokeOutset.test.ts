import { expect, it } from 'vitest';
import type { Stroke } from '@repo/paint';
import { perSideValue, uniformValue } from '@repo/shared';
import { createStandaloneSceneGraph } from '../../src/testing';
import { createNode } from '../../src/nodes/factory';
import {
  getNodeStrokeOutset,
  getNodeVisualBounds,
} from '../../src/geometry/bounds';

function stroke(
  weight: Stroke['weight'],
  position: Stroke['position'],
  visible = true,
): Stroke {
  return {
    paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
    weight,
    opacity: 1,
    position,
    visible,
  };
}

it('reads each side of an asymmetric stroke separately from its scalar outset', () => {
  const graph = createStandaloneSceneGraph();
  const transform = { x: 100, y: 100, width: 200, height: 200, rotation: 0 };
  const rect = createNode('rect', { transform });
  graph.addNode(rect);
  const weight = perSideValue({ top: 10, right: 2, bottom: 4, left: 6 });
  const appearance = () => ({
    outset: getNodeStrokeOutset(graph.getNode(rect.id)!),
    bounds: getNodeVisualBounds(graph, rect.id),
  });
  const box = { x: 100, y: 100, width: 200, height: 200 };

  expect(appearance()).toEqual({ outset: 0, bounds: box });
  graph.replaceCollectionItems(rect.id, 'strokes', [stroke(weight, 'outside')]);
  expect(appearance()).toEqual({
    outset: 10,
    bounds: { x: 94, y: 90, width: 208, height: 214 },
  });
  graph.replaceCollectionItems(rect.id, 'strokes', [stroke(weight, 'center')]);
  expect(appearance()).toEqual({
    outset: 5,
    bounds: { x: 97, y: 95, width: 204, height: 207 },
  });
  graph.replaceCollectionItems(rect.id, 'strokes', [stroke(weight, 'inside')]);
  expect(appearance()).toEqual({ outset: 0, bounds: box });
  graph.destroy();
});

it('applies uniform stroke positions and uses the largest visible outset', () => {
  const graph = createStandaloneSceneGraph();
  const frame = createNode('frame', {
    transform: { x: 100, y: 100, width: 200, height: 200, rotation: 0 },
  });
  graph.addNode(frame);
  const appearance = () => ({
    outset: getNodeStrokeOutset(graph.getNode(frame.id)!),
    bounds: getNodeVisualBounds(graph, frame.id),
  });

  graph.replaceCollectionItems(frame.id, 'strokes', [
    stroke(uniformValue(10), 'outside'),
  ]);
  expect(appearance()).toEqual({
    outset: 10,
    bounds: { x: 90, y: 90, width: 220, height: 220 },
  });
  graph.replaceCollectionItems(frame.id, 'strokes', [
    stroke(uniformValue(8), 'center'),
  ]);
  expect(appearance()).toEqual({
    outset: 4,
    bounds: { x: 96, y: 96, width: 208, height: 208 },
  });
  graph.replaceCollectionItems(frame.id, 'strokes', [
    stroke(uniformValue(10), 'inside'),
  ]);
  expect(appearance()).toEqual({
    outset: 0,
    bounds: { x: 100, y: 100, width: 200, height: 200 },
  });
  graph.replaceCollectionItems(frame.id, 'strokes', [
    stroke(uniformValue(4), 'center'),
    stroke(uniformValue(20), 'outside', false),
    stroke(uniformValue(6), 'outside'),
  ]);
  expect(appearance()).toEqual({
    outset: 6,
    bounds: { x: 94, y: 94, width: 212, height: 212 },
  });
  graph.destroy();
});
