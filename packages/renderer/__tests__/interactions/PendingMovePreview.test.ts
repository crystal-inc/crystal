import { describe, expect, it } from 'vitest';
import { createNode, type BaseNode } from '@repo/engine/nodes';
import { WorldTransformCache } from '@repo/engine/geometry';
import { LocalScene, type SceneGraph } from '@repo/engine/scene';
import {
  DEFAULT_FLEX_LAYOUT,
  DEFAULT_FLEX_ITEM_LAYOUT,
} from '@repo/engine/layout';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import type { SharedEngineContext } from '../../src/core/EnginePlugin';
import type { GesturePresence } from '../../src/core/PresenceProvider';
import {
  createEffectiveTransformFrame,
  resolveEffectiveLocalTransform,
} from '../../src/core/effectiveTransform';
import { getPreparedTranslationTransport } from '../../src/core/PreparedRootTranslation';
import { publishPendingMove } from '../../src/interactions/PendingMovePreview';

function scene() {
  const graph = createStandaloneSceneGraph();
  const localScene = new LocalScene(graph);
  const worldTransformCache = new WorldTransformCache();
  let local: GesturePresence | null = null;
  const shared: (GesturePresence | null)[] = [];
  const presence = {
    getLocalPresence: () => local,
    setLocalPresence: (
      next: GesturePresence | null,
      authored: GesturePresence | null = next,
    ) => {
      local = next;
      shared.push(authored);
    },
  };
  const context = {
    state: { getGraph: () => graph },
    presence,
    localScene,
    worldTransformCache,
  } as unknown as SharedEngineContext;
  /** Where the canvas draws `id`, in its parent. */
  const drawn = (id: string) => {
    const { x, y } = resolveEffectiveLocalTransform(
      graph,
      worldTransformCache,
      id,
      createEffectiveTransformFrame(local),
    )!;
    return { x, y };
  };
  return {
    graph,
    localScene,
    context,
    presence,
    shared,
    drawn,
    publish: (move: Record<string, { x?: number; y?: number }>) =>
      publishPendingMove(context, new Map(Object.entries(move))),
  };
}

function add(
  graph: SceneGraph,
  id: string,
  x: number,
  y: number,
  parentId: string | null = null,
  patch: Parameters<typeof createNode>[1] = {},
  type: BaseNode['type'] = 'rect',
) {
  graph.addNode(
    {
      ...createNode(type, {
        ...patch,
        transform: { x, y, width: 20, height: 10, ...patch.transform },
      }),
      id,
    },
    parentId,
    undefined,
    { preserveFractionalPosition: true },
  );
}

describe('publishPendingMove', () => {
  it('draws every element exactly where the write puts it, then lets go', () => {
    const { graph, publish, drawn, presence } = scene();
    add(graph, 'a', 110, 25);
    add(graph, 'b', 130, 45);
    add(graph, 'still', 5, 5);

    const release = publish({ a: { x: 10, y: 20 }, b: { x: 30, y: 40 } })!;
    expect(drawn('a')).toEqual({ x: 10, y: 20 });
    expect(drawn('b')).toEqual({ x: 30, y: 40 });
    expect(drawn('still')).toEqual({ x: 5, y: 5 });
    // One number pair for the renderer, however many elements move.
    expect(
      getPreparedTranslationTransport(graph, presence.getLocalPresence()!),
    ).toMatchObject({ tx: -100, ty: -5 });

    release();
    expect(presence.getLocalPresence()).toBeNull();
    expect(drawn('a')).toEqual({ x: 110, y: 25 });
  });

  it('moves children with their parent and a child inside a plain frame', () => {
    const { graph, publish, drawn } = scene();
    add(graph, 'frame', 300, 200, null, {}, 'frame');
    add(graph, 'child', 50, 60, 'frame');
    publish({ child: { x: 7 } })!;
    expect(drawn('child')).toEqual({ x: 7, y: 60 });
    expect(drawn('frame')).toEqual({ x: 300, y: 200 });
  });

  it('is shown to this view alone', () => {
    const { graph, publish, shared } = scene();
    add(graph, 'a', 110, 25);
    publish({ a: { x: 10 } })!();
    expect(shared).toEqual([null, null]);
  });

  it('leaves a gesture that took over the canvas alone when it lets go', () => {
    const { graph, publish, presence } = scene();
    add(graph, 'a', 110, 25);
    const release = publish({ a: { x: 10 } })!;
    const gesture: GesturePresence = {
      gestureId: 'next',
      kind: 'drag',
      nodeIds: ['a'],
      overrides: new Map(),
    };
    presence.setLocalPresence(gesture);
    release();
    expect(presence.getLocalPresence()).toBe(gesture);
  });

  const refused: [
    string,
    (graph: SceneGraph) => Record<string, { x?: number; y?: number }>,
  ][] = [
    [
      'elements that move apart',
      (graph) => {
        add(graph, 'a', 0, 0);
        add(graph, 'b', 0, 0);
        return { a: { x: 10 }, b: { x: 11 } };
      },
    ],
    [
      'a position a drag preview would round',
      (graph) => {
        add(graph, 'a', 21, 0);
        return { a: { x: 10.5 } };
      },
    ],
    [
      'an element placed by auto layout',
      (graph) => {
        add(
          graph,
          'flex',
          0,
          0,
          null,
          { children: { clipContent: false, flexLayout: DEFAULT_FLEX_LAYOUT } },
          'frame',
        );
        add(graph, 'a', 0, 0, 'flex', {
          layoutChild: DEFAULT_FLEX_ITEM_LAYOUT,
        });
        return { a: { x: 10 } };
      },
    ],
    [
      'an element whose group fits its children',
      (graph) => {
        add(graph, 'group', 0, 0, null, {}, 'group');
        add(graph, 'a', 0, 0, 'group');
        return { a: { x: 10 } };
      },
    ],
    [
      'an element inside a turned frame',
      (graph) => {
        add(
          graph,
          'turned',
          0,
          0,
          null,
          { transform: { rotation: 30 } as never },
          'frame',
        );
        add(graph, 'inner', 0, 0, 'turned', {}, 'frame');
        add(graph, 'a', 0, 0, 'inner');
        return { a: { x: 10 } };
      },
    ],
    [
      'an element inside another moved element',
      (graph) => {
        add(graph, 'frame', 0, 0, null, {}, 'frame');
        add(graph, 'a', 0, 0, 'frame');
        return { frame: { x: 10 }, a: { x: 10 } };
      },
    ],
    [
      'an element that is not in this scene',
      (graph) => {
        add(graph, 'a', 0, 0);
        return { a: { x: 10 }, elsewhere: { x: 10 } };
      },
    ],
    [
      'a move that goes nowhere',
      (graph) => {
        add(graph, 'a', 5, 5);
        return { a: { x: 5, y: 5 } };
      },
    ],
  ];
  it.each(refused)('draws nothing for %s', (_name, arrange) => {
    const { graph, publish, shared } = scene();
    expect(publish(arrange(graph))).toBeNull();
    expect(shared).toEqual([]);
  });

  it('draws nothing over a gesture or a preview already on the canvas', () => {
    const { graph, publish, presence, localScene, shared } = scene();
    add(graph, 'a', 110, 25);
    const owner = Symbol('preview');
    localScene.forOwner(owner).overrideNode('a', { appearance: {} as never });
    expect(publish({ a: { x: 10 } })).toBeNull();
    localScene.forOwner(owner).clear();
    presence.setLocalPresence({
      gestureId: 'live',
      kind: 'drag',
      nodeIds: [],
      overrides: new Map(),
    });
    shared.length = 0;
    expect(publish({ a: { x: 10 } })).toBeNull();
    expect(shared).toEqual([]);
  });
});
