import { describe, expect, it, vi } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import { LocalScene } from '@repo/engine/scene';
import {
  getNodeWorldCorners,
  getWorldTransform,
  WorldTransformCache,
} from '@repo/engine/geometry';
import type { GesturePresence } from '../../src/core/PresenceProvider';
import { effectiveSceneGraph } from '../../src/rendering/helpers/effectiveSceneGraph';
import { presenceSceneGraph } from '../../src/rendering/helpers/presenceSceneGraph';
import { materializeSceneGeometry } from '../../src/systems/SceneGeometryProjection';
import { DragAutoFitPreview } from '../../src/interactions/gestures/NodeDragInteraction/DragAutoFitPreview';
import { canvasStateFixture } from '../_canvasStateFixture';

function fixture(
  kind: 'group' | 'component-set',
  rotation: number,
  includeSibling = true,
) {
  const graph = createStandaloneSceneGraph();
  const container = createNode(kind === 'group' ? 'group' : 'frame', {
    transform: {
      x: 100,
      y: 200,
      width: 200,
      height: 200,
      rotation,
      skew: rotation === 0 ? 0 : 8,
      flipHorizontal: rotation !== 0,
    },
    ...(kind === 'component-set'
      ? { componentSet: { defaultVariantId: 'moving', variantAxes: [] } }
      : {}),
  });
  container.id = 'container';
  graph.addNode(container);
  for (const [id, x] of [
    ['moving', 30] as const,
    ['sibling', 180] as const,
  ].filter(([id]) => includeSibling || id !== 'sibling'))
    graph.addNode(
      {
        ...createNode(kind === 'group' ? 'rect' : 'frame', {
          transform: { x, y: 40, width: 100, height: 80, rotation: 0 },
          ...(kind === 'component-set'
            ? { componentVariant: { coordinates: {} } }
            : {}),
        }),
        id,
      },
      container.id,
    );
  materializeSceneGeometry(graph, [container.id]);
  const start = getWorldTransform(graph, 'moving');
  const startPreview = () => {
    const localScene = new LocalScene(graph);
    const context = {
      localScene,
      state: canvasStateFixture({ getGraph: () => graph }),
      worldTransformCache: new WorldTransformCache(),
    };
    const preview = new DragAutoFitPreview(
      context,
      localScene.forOwner(Symbol('fit-test')),
    );
    const sample = (dx: number, dy: number) => {
      const node = graph.getNode('moving')!;
      const presence: GesturePresence = {
        kind: 'drag',
        gestureId: 'test',
        nodeIds: ['moving'],
        overrides: new Map([
          [
            'moving',
            {
              transform: {
                ...node.components.transform,
                x: start.x + dx,
                y: start.y + dy,
              },
            },
          ],
        ]),
      };
      preview.update(presence, preview.readSource());
      return presenceSceneGraph(
        effectiveSceneGraph(graph, localScene),
        context.worldTransformCache,
        presence,
      );
    };
    return { localScene, preview, sample };
  };
  return { graph, startPreview, ...startPreview() };
}

describe('live auto-fit placement', () => {
  it.each([0, 37])(
    'prepares a settled one-child fit once, rotation=%s',
    (rotation) => {
      const f = fixture('component-set', rotation, false);
      const start = getWorldTransform(f.graph, 'moving');
      const source = f.graph.getNode('moving')!;
      const children = vi.spyOn(f.graph, 'getChildIds');
      try {
        for (const delta of [13.137, -33.75, 0, 150.2]) {
          const expected = getNodeWorldCorners(
            presenceSceneGraph(f.graph, new WorldTransformCache(), {
              kind: 'drag',
              gestureId: 'oracle',
              nodeIds: ['moving'],
              overrides: new Map([
                [
                  'moving',
                  {
                    transform: {
                      ...source.components.transform,
                      x: start.x + delta,
                      y: start.y - delta,
                    },
                  },
                ],
              ]),
            }),
            'moving',
          )!;
          const live = f.sample(delta, -delta);
          const actual = getNodeWorldCorners(live, 'moving')!;
          expected.forEach((point, index) => {
            expect(actual[index]!.x).toBeCloseTo(point.x, 7);
            expect(actual[index]!.y).toBeCloseTo(point.y, 7);
          });
        }
        expect(
          children.mock.calls.filter(([id]) => id === 'container'),
        ).toHaveLength(1);
      } finally {
        f.preview.clear();
        f.graph.destroy();
      }
    },
  );

  it('does not publish child transforms equal to the source after fit compensation', () => {
    const f = fixture('component-set', 0);
    try {
      for (const [index, delta] of [-30, -30.137, -Math.PI].entries()) {
        const { localScene, preview, sample } =
          index === 0 ? f : f.startPreview();
        try {
          sample(delta, delta);
          const overridden = [...localScene.overriddenIds()];
          expect(overridden, String(delta)).not.toContain('moving');
          expect(overridden, String(delta)).toContain('container');
          expect(overridden, String(delta)).toContain('sibling');
        } finally {
          preview.clear();
        }
      }
    } finally {
      f.graph.destroy();
    }
  });

  it.each([
    { kind: 'group', rotation: 0 },
    { kind: 'group', rotation: 37 },
    { kind: 'component-set', rotation: 0 },
    { kind: 'component-set', rotation: 37 },
  ] as const)(
    'preserves world geometry through repeated $kind fits, rotation=$rotation',
    ({ kind, rotation }) => {
      const f = fixture(kind, rotation);
      const originalMoving = getNodeWorldCorners(f.graph, 'moving')!;
      const originalSibling = getNodeWorldCorners(f.graph, 'sibling')!;
      const originalContainer = getNodeWorldCorners(f.graph, 'container')!;
      const version = f.graph.getVersion();
      try {
        for (const [dx, dy] of [
          [150, -70],
          [-80, 120],
          [0, 0],
          [150, -70],
        ]) {
          const live = f.sample(dx!, dy!);
          const moving = getNodeWorldCorners(live, 'moving')!;
          const sibling = getNodeWorldCorners(live, 'sibling')!;
          originalMoving.forEach((point, i) => {
            expect(moving[i]!.x).toBeCloseTo(point.x + dx!, 7);
            expect(moving[i]!.y).toBeCloseTo(point.y + dy!, 7);
            expect(sibling[i]!.x).toBeCloseTo(originalSibling[i]!.x, 7);
            expect(sibling[i]!.y).toBeCloseTo(originalSibling[i]!.y, 7);
          });
          expect(f.graph.getVersion()).toBe(version);
        }
        f.preview.clear();
        expect(f.localScene.isEmpty()).toBe(true);
        expect(getNodeWorldCorners(f.graph, 'container')).toEqual(
          originalContainer,
        );
      } finally {
        f.preview.clear();
        f.graph.destroy();
      }
    },
  );

  it('reuses stable root membership and invalidates it for source and external hierarchy changes', () => {
    const graph = createStandaloneSceneGraph();
    const nodeIds = Array.from({ length: 5000 }, (_, i) => `root-${i}`);
    graph.batchUpdate(() => {
      for (const id of nodeIds)
        graph.addNode({
          ...createNode('rect', {
            transform: { x: 0, y: 0, width: 20, height: 20, rotation: 0 },
          }),
          id,
        });
      graph.addNode({
        ...createNode('group', {
          transform: { x: 200, y: 200, width: 300, height: 300, rotation: 0 },
        }),
        id: 'group',
      });
    });
    const localScene = new LocalScene(graph);
    const context = {
      localScene,
      state: canvasStateFixture({ getGraph: () => graph }),
      worldTransformCache: new WorldTransformCache(),
    };
    const preview = new DragAutoFitPreview(
      context,
      localScene.forOwner(Symbol('cached-fit')),
    );
    const foreign = localScene.forOwner(Symbol('foreign'));
    const presence: GesturePresence = {
      gestureId: 'root-drag',
      kind: 'drag',
      nodeIds,
      overrides: new Map(),
    };
    const reads = vi.spyOn(graph, 'getNode');
    try {
      preview.update(presence, preview.readSource());
      reads.mockClear();
      preview.update(presence, preview.readSource());
      expect(reads).not.toHaveBeenCalled();
      graph.updateComponent('root-0', 'transform', { width: 30 });
      preview.update(presence, preview.readSource());
      expect(reads.mock.calls.length).toBeGreaterThan(0);
      foreign.reparent('root-0', 'group');
      preview.update(presence, preview.readSource());
      expect(
        localScene.getEffectiveNode('group')?.components.transform.width,
      ).toBe(30);
      preview.clear();
      expect(
        localScene.getEffectiveNode('group')?.components.transform.width,
      ).toBe(300);
      expect(localScene.getEffectiveParentId('root-0')).toBe('group');
      // A released preview no longer observes or writes after another owner edits.
      foreign.overrideNode('group', { transform: { width: 400 } });
      expect(
        localScene.getEffectiveNode('group')?.components.transform.width,
      ).toBe(400);
    } finally {
      preview.clear();
      foreign.clear();
      graph.destroy();
    }
  });

  it('reads only affected container families, independently of unrelated page size', () => {
    const f = fixture('component-set', 0);
    f.graph.batchUpdate(() => {
      for (let i = 0; i < 5000; i++)
        f.graph.addNode({ ...createNode('rect'), id: `unrelated-${i}` });
    });
    const all = vi.spyOn(f.graph, 'getAllNodes');
    const descendants = vi.spyOn(f.graph, 'getDescendants');
    const reads = vi.spyOn(f.graph, 'getNode');
    try {
      f.sample(150, 70);
      expect(all).not.toHaveBeenCalled();
      expect(descendants).not.toHaveBeenCalled();
      expect(reads.mock.calls.length).toBeLessThan(100);
    } finally {
      f.preview.clear();
      f.graph.destroy();
    }
  });
});
