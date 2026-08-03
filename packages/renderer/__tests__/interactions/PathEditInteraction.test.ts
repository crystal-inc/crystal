import { describe, it, expect, vi } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import { LocalScene } from '@repo/engine/scene';
import type { SubPath } from '@repo/engine/nodes';
import type { CanvasStateProvider } from '../../src/types';
import type { SharedEngineContext } from '../../src/core/EnginePlugin';
import type { GesturePresence } from '../../src/core/PresenceProvider';
import { PathEditInteraction } from '../../src/interactions/gestures/PathEditInteraction';

function makeSubPaths(): SubPath[] {
  return [
    {
      vertices: [
        { x: 0, y: 0, handleIn: null, handleOut: null, vertexType: 'straight' },
        { x: 50, y: 50, handleIn: null, handleOut: null, vertexType: 'straight' },
        { x: 100, y: 0, handleIn: null, handleOut: null, vertexType: 'straight' },
      ],
      closed: false,
    },
  ];
}

/**
 * Real `SceneGraph` + `LocalScene` harness. The gesture previews the vertex
 * drag on `localScene.override` (never the graph), and lands one labeled
 * `state.commit` on release — so `commits.length` is the undo-entry count.
 */
function setup(editingPathId: string | null = 'path_1') {
  const graph = createStandaloneSceneGraph();
  graph.addNode({
    ...createNode('path', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      path: { subPaths: makeSubPaths(), fillRule: 'nonzero' },
    }),
    id: 'path_1',
  });

  const localScene = new LocalScene(graph);
  const commits: string[] = [];
  const setEditingPathId = vi.fn();
  let keydownHandler: ((e: KeyboardEvent) => void) | null = null;

  const state = {
    getEditingPathId: () => editingPathId,
    setEditingPathId,
    getScene: () => ({ nodes: graph.getAllNodes(), rootIds: graph.getRootIds() }),
    getGraph: () => graph,
    getViewport: () => ({ x: 0, y: 0, scale: 1 }),
    updateComponent: (id: string, key: string, patch: Record<string, unknown>) =>
      graph.updateComponent(id, key as never, patch as never),
    commit: (label: string, fn: (scene: typeof graph) => void) => {
      commits.push(label);
      fn(graph);
      return Promise.resolve();
    },
  } as unknown as CanvasStateProvider;

  let localPresence: GesturePresence | null = null;
  const presence = {
    getLocalPresence: () => localPresence,
    setLocalPresence: (p: GesturePresence | null) => {
      localPresence = p;
    },
    getRemotePresences: () => new Map(),
    subscribe: () => () => {},
    setLocalKey: () => {},
    setSharedKey: () => {},
    getKeyedPresences: () => new Map(),
    subscribeKeyed: () => () => {},
  };

  const ctx = {
    state,
    presence,
    localScene,
    keyboard: {
      onKeydown: (h: (e: KeyboardEvent) => void) => {
        keydownHandler = h;
        return () => {};
      },
    },
  } as unknown as SharedEngineContext;

  return { ctx, graph, localScene, commits, setEditingPathId, getKeydown: () => keydownHandler };
}

function pe(type: string): PointerEvent {
  return { type, shiftKey: false, altKey: false } as unknown as PointerEvent;
}

function escapeEvent(): KeyboardEvent {
  return {
    key: 'Escape',
    code: 'Escape',
    isComposing: false,
    altKey: false,
    shiftKey: false,
    metaKey: false,
    ctrlKey: false,
    preventDefault: () => {},
  } as unknown as KeyboardEvent;
}

const vertex0 = (graph: ReturnType<typeof setup>['graph']) =>
  graph.getNode('path_1')!.components.path!.subPaths[0]!.vertices[0]!;
const effectiveVertex0 = (localScene: LocalScene) =>
  localScene.getEffectiveNode('path_1')!.components.path!.subPaths[0]!.vertices[0]!;

describe('PathEditInteraction — hit-testing', () => {
  it('can be instantiated', () => {
    const { ctx } = setup();
    expect(new PathEditInteraction(ctx)).toBeDefined();
  });

  it('onPointerDown returns true when clicking near a vertex', () => {
    const { ctx } = setup();
    const interaction = new PathEditInteraction(ctx);
    expect(interaction.onPointerDown(pe('pointerdown'), { x: 2, y: 2 }, {} as DOMRect)).toBe(true);
  });

  it('onPointerDown returns false when clicking far from any vertex', () => {
    const { ctx } = setup();
    const interaction = new PathEditInteraction(ctx);
    expect(interaction.onPointerDown(pe('pointerdown'), { x: 500, y: 500 }, {} as DOMRect)).toBe(false);
  });

  it('exits edit mode when clicking away from any element', () => {
    const { ctx, setEditingPathId } = setup();
    const interaction = new PathEditInteraction(ctx);
    interaction.onPointerDown(pe('pointerdown'), { x: 500, y: 500 }, {} as DOMRect);
    expect(setEditingPathId).toHaveBeenCalledWith(null);
  });

  it('returns false when no path is being edited', () => {
    const { ctx } = setup(null);
    const interaction = new PathEditInteraction(ctx);
    expect(interaction.onPointerDown(pe('pointerdown'), { x: 0, y: 0 }, {} as DOMRect)).toBe(false);
  });
});

describe('PathEditInteraction — live-edit session (batch-on-release)', () => {
  it('a vertex drag commits ONCE; graph pristine DURING the drag, overlay shows the preview', async () => {
    const { ctx, graph, localScene, commits } = setup();
    const interaction = new PathEditInteraction(ctx);
    const versionBefore = graph.getVersion();

    // Grab vertex 0 (world 0,0) at (2,2), then drag it.
    expect(interaction.onPointerDown(pe('pointerdown'), { x: 2, y: 2 }, {} as DOMRect)).toBe(true);
    interaction.onPointerMove(pe('pointermove'), { x: 22, y: 12 }, {} as DOMRect); // dx=20, dy=10

    // DURING the drag: committed graph untouched, overlay carries the preview.
    expect(commits).toHaveLength(0);
    expect(graph.getVersion()).toBe(versionBefore);
    expect(vertex0(graph)).toMatchObject({ x: 0, y: 0 });
    expect(effectiveVertex0(localScene)).toMatchObject({ x: 20, y: 10 });

    // A second move, then release.
    interaction.onPointerMove(pe('pointermove'), { x: 32, y: 12 }, {} as DOMRect); // dx=30, dy=10
    await interaction.onPointerUp(pe('pointerup'));

    // Exactly ONE undo entry; final position committed; overlay released.
    expect(commits).toEqual(['Edit path']);
    expect(vertex0(graph)).toMatchObject({ x: 30, y: 10 });
    expect(localScene.isOverridden('path_1')).toBe(false);
  });

  it('pause-split regression: a real >500ms pause mid-drag still commits ONCE', async () => {
    const { ctx, graph, commits } = setup();
    const interaction = new PathEditInteraction(ctx);

    interaction.onPointerDown(pe('pointerdown'), { x: 2, y: 2 }, {} as DOMRect);
    interaction.onPointerMove(pe('pointermove'), { x: 12, y: 2 }, {} as DOMRect);
    // A genuine wall-clock pause longer than the UndoManager's 500ms coalesce
    // window — the old per-frame-tracked-write design split here into TWO entries.
    await new Promise((r) => setTimeout(r, 600));
    interaction.onPointerMove(pe('pointermove'), { x: 42, y: 2 }, {} as DOMRect);
    await interaction.onPointerUp(pe('pointerup'));

    expect(commits).toEqual(['Edit path']); // ONE, not two
    expect(vertex0(graph)).toMatchObject({ x: 40, y: 0 });
  });

  it('Escape does not compete with handler finalization: pointerup commits the visible vertex preview', async () => {
    const { ctx, graph, localScene, commits, getKeydown } = setup();
    const interaction = new PathEditInteraction(ctx);

    interaction.onPointerDown(pe('pointerdown'), { x: 2, y: 2 }, {} as DOMRect);
    interaction.onPointerMove(pe('pointermove'), { x: 22, y: 12 }, {} as DOMRect);
    expect(localScene.isOverridden('path_1')).toBe(true);

    getKeydown()!(escapeEvent());

    expect(commits).toHaveLength(0);
    expect(localScene.isOverridden('path_1')).toBe(true);
    expect(vertex0(graph)).toMatchObject({ x: 0, y: 0 });

    // SelectionHandler owns Escape, forwards synthetic pointerup, and commits
    // the current preview through this terminal path.
    await interaction.onPointerUp(pe('pointerup'));
    expect(commits).toEqual(['Edit path']);
    expect(vertex0(graph)).toMatchObject({ x: 20, y: 10 });
    expect(localScene.isOverridden('path_1')).toBe(false);
  });

  it('pointercancel mid-drag reverts: no commit, overlay released, graph pristine', async () => {
    const { ctx, graph, localScene, commits } = setup();
    const interaction = new PathEditInteraction(ctx);

    interaction.onPointerDown(pe('pointerdown'), { x: 2, y: 2 }, {} as DOMRect);
    interaction.onPointerMove(pe('pointermove'), { x: 22, y: 12 }, {} as DOMRect);
    await interaction.onPointerUp(pe('pointercancel'));

    expect(commits).toHaveLength(0);
    expect(localScene.isOverridden('path_1')).toBe(false);
    expect(vertex0(graph)).toMatchObject({ x: 0, y: 0 });
  });

  it('a click on a vertex with no drag does NOT commit (no undo entry)', async () => {
    const { ctx, commits, localScene } = setup();
    const interaction = new PathEditInteraction(ctx);

    interaction.onPointerDown(pe('pointerdown'), { x: 2, y: 2 }, {} as DOMRect);
    await interaction.onPointerUp(pe('pointerup'));

    expect(commits).toHaveLength(0);
    expect(localScene.isOverridden('path_1')).toBe(false);
  });

  it('dragging a bezier handle previews on the overlay and commits ONCE', async () => {
    // Vertex 1 (world 50,50) gets a handleOut, then we grab and drag it.
    const { ctx, graph, localScene, commits } = setup();
    graph.updateComponent('path_1', 'path', {
      subPaths: [
        {
          vertices: [
            { x: 0, y: 0, handleIn: null, handleOut: null, vertexType: 'straight' },
            { x: 50, y: 50, handleIn: null, handleOut: { x: 20, y: 0 }, vertexType: 'asymmetric' },
            { x: 100, y: 0, handleIn: null, handleOut: null, vertexType: 'straight' },
          ],
          closed: false,
        },
      ],
      fillRule: 'nonzero',
    });
    const interaction = new PathEditInteraction(ctx);

    // handleOut world position = vertex(50,50) + handleOut(20,0) = (70,50).
    expect(interaction.onPointerDown(pe('pointerdown'), { x: 70, y: 50 }, {} as DOMRect)).toBe(true);
    interaction.onPointerMove(pe('pointermove'), { x: 80, y: 50 }, {} as DOMRect); // dx=10

    // Overlay carries the moved handle; graph untouched.
    expect(localScene.getEffectiveNode('path_1')!.components.path!.subPaths[0]!.vertices[1]!.handleOut).toMatchObject({ x: 30, y: 0 });
    expect(graph.getNode('path_1')!.components.path!.subPaths[0]!.vertices[1]!.handleOut).toMatchObject({ x: 20, y: 0 });

    await interaction.onPointerUp(pe('pointerup'));

    expect(commits).toEqual(['Edit path']);
    expect(graph.getNode('path_1')!.components.path!.subPaths[0]!.vertices[1]!.handleOut).toMatchObject({ x: 30, y: 0 });
    expect(localScene.isOverridden('path_1')).toBe(false);
  });

  it('Escape leaves a bezier-handle preview for SelectionHandler terminal pointerup', async () => {
    const { ctx, graph, localScene, commits, getKeydown } = setup();
    graph.updateComponent('path_1', 'path', {
      subPaths: [
        {
          vertices: [
            { x: 0, y: 0, handleIn: null, handleOut: null, vertexType: 'straight' },
            { x: 50, y: 50, handleIn: null, handleOut: { x: 20, y: 0 }, vertexType: 'asymmetric' },
            { x: 100, y: 0, handleIn: null, handleOut: null, vertexType: 'straight' },
          ],
          closed: false,
        },
      ],
      fillRule: 'nonzero',
    });
    const interaction = new PathEditInteraction(ctx);

    expect(interaction.onPointerDown(pe('pointerdown'), { x: 70, y: 50 }, {} as DOMRect)).toBe(true);
    interaction.onPointerMove(pe('pointermove'), { x: 80, y: 50 }, {} as DOMRect);
    getKeydown()!(escapeEvent());

    expect(localScene.isOverridden('path_1')).toBe(true);
    await interaction.onPointerUp(pe('pointerup'));

    expect(commits).toEqual(['Edit path']);
    expect(graph.getNode('path_1')?.components.path?.subPaths[0]?.vertices[1]?.handleOut).toMatchObject({ x: 30, y: 0 });
  });
});
