import { describe, expect, it } from 'vitest';
import {
  getWorldTransform,
  mapAffinePoint,
  nodeWorldAffine,
} from '@repo/engine/geometry';
import { createNode, type TransformComponent } from '@repo/engine/nodes';
import { LocalScene } from '@repo/engine/scene';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import {
  createPresenceModifierBridge,
  type ModifierSink,
} from '../../../src/render-core/preview/PresenceModifierBridge';
import { createPresenceModifierResolvers } from '../../../src/render-core/preview/presenceModifierResolvers';

/**
 * A drag publishes WORLD targets; render-core adds the modifier translation to
 * the node's LOCAL x/y, i.e. along its parent's axes. Under a turned or mirrored
 * parent the world delta has to be mapped through the parent's inverse, or the
 * preview moves the wrong way (a vertically mirrored parent sent a downward drag
 * upward).
 */
describe('drag preview under a transformed parent', () => {
  const cases: ReadonlyArray<{
    name: string;
    parent: Partial<TransformComponent>;
  }> = [
    { name: 'mirrored vertically', parent: { rotation: -180, flipHorizontal: true } },
    { name: 'rotated 30°', parent: { rotation: 30 } },
    { name: 'mirrored horizontally', parent: { flipHorizontal: true } },
    { name: 'untransformed', parent: {} },
  ];

  for (const { name, parent } of cases) {
    it(`moves the child with the pointer when the parent is ${name}`, () => {
      const graph = createStandaloneSceneGraph();
      const frame = createNode('frame', {
        transform: { x: 300, y: 200, width: 400, height: 300, ...parent },
      });
      frame.id = 'frame';
      const child = createNode('rect', {
        transform: { x: 40, y: 60, width: 120, height: 80 },
      });
      child.id = 'child';
      graph.addNode(frame, null);
      graph.addNode(child, 'frame');

      const calls: { tx: number; ty: number }[] = [];
      const sink: ModifierSink = {
        setModifier: (_id, tx, ty) => calls.push({ tx, ty }),
        setModifierBox: () => {},
        setModifierCorner: () => {},
        cleanModifiers: () => {},
      };
      const resolvers = createPresenceModifierResolvers(
        graph,
        new LocalScene(graph),
      );
      const bridge = createPresenceModifierBridge(
        sink,
        (id) => (id === 'child' ? 1 : undefined),
        resolvers.baseLocalBox,
        resolvers.bodyParentOffset,
        resolvers.baseWorldTransform,
        resolvers.committedParentOffset,
      );

      // What the drag session publishes: the start world box moved by the
      // pointer delta, in world space.
      const delta = { x: 25, y: 40 };
      const start = getWorldTransform(graph, 'child');
      bridge.apply({
        gestureId: 'drag',
        kind: 'drag',
        nodeIds: ['child'],
        overrides: new Map([
          [
            'child',
            {
              transform: {
                ...child.components.transform,
                x: start.x + delta.x,
                y: start.y + delta.y,
              },
            },
          ],
        ]),
      });

      expect(calls).toHaveLength(1);
      const { tx, ty } = calls[0]!;
      // Render-core draws the child at local + (tx, ty) under the parent.
      const parentWorld = nodeWorldAffine(graph, 'frame');
      const { x, y, width, height } = child.components.transform;
      const centreBefore = mapAffinePoint(parentWorld, {
        x: x + width / 2,
        y: y + height / 2,
      });
      const centreAfter = mapAffinePoint(parentWorld, {
        x: x + tx + width / 2,
        y: y + ty + height / 2,
      });
      expect(centreAfter.x - centreBefore.x).toBeCloseTo(delta.x, 6);
      expect(centreAfter.y - centreBefore.y).toBeCloseTo(delta.y, 6);
    });
  }
});
