import { createStagingHarness } from '../../core/arrivalStaging/_stagingHarness';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  canonicalLinearSegment,
  mapAffinePoint,
  nodeLocalAffine,
  nodeWorldAffine,
  transformAffine,
  SpatialIndex,
  WorldTransformCache,
  type Point,
} from '@repo/engine/geometry';
import {
  componentLayerId,
  LocalScene,
  nodeSceneTarget,
} from '@repo/engine/scene';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import {
  DEFAULT_FRAME_CREATION_PROPERTIES,
  DEFAULT_TEXT_CREATION_PROPERTIES,
  createNode,
  hasComponent,
  textFragmentToPmJson,
  type BaseNode,
  type CreationPropertiesFor,
  type FrameCreationProperties,
  type NodeType,
  type TextCreationProperties,
} from '@repo/engine/nodes';
import { prepareDuplicateForest } from '@repo/engine/operations';
import { uniformValue, markInputDismissal } from '@repo/shared';
import { InteractionLayer } from '../../../src/interactions/InteractionLayer';
import { PenCreationHandler } from '../../../src/interactions/handlers/PenCreationHandler';
import { PencilCreationHandler } from '../../../src/interactions/handlers/PencilCreationHandler';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  DEFAULT_FLEX_LAYOUT,
} from '@repo/engine/layout';
import type { SharedEngineContext } from '../../../src/core/EnginePlugin';
import { collectAutoLayoutCanvasChrome } from '../../../src/render-core/chrome/collectAutoLayoutCanvasChrome';
import { readAutoLayoutInsertion } from '../../../src/render-core/chrome/AutoLayoutInsertionPreview';
import { SnapGuideStore } from '../../../src/render-core/chrome/SnapGuideStore';
import { resolveCreationStart } from '../../../src/interactions/helpers/resolveCreationStart';
import {
  calculateViewportBoxClickSize,
  resolveViewportBoxClickSize,
} from '../../../src/interactions/helpers/viewportBoxSize';
import { effectiveSceneGraph } from '../../../src/rendering/helpers/effectiveSceneGraph';
import { presenceSceneGraph } from '../../../src/rendering/helpers/presenceSceneGraph';
import { SceneGeometrySystem } from '../../../src/systems/SceneGeometryProjection';
import { CreationHandler } from '../../../src/interactions/handlers/CreationHandler';
import { InteractionTaskScope } from '../../../src/interactions/InteractionTaskScope';
import { reconcileSpatialIndex } from '../../../src/systems/SpatialIndexSystem';
import type { CanvasStateProvider } from '../../../src/types';
import type { PresenceProvider } from '../../../src/core/PresenceProvider';
import type { EscapeContext } from '../../../src/interactions/InteractionLayer';
import {
  nodeIdsFromTargets,
  nodeSelection,
  targetSelection,
} from '../../_sceneSelection';

type ActiveTool = ReturnType<CanvasStateProvider['getActiveTool']>;
type TestGraph = ReturnType<typeof createStandaloneSceneGraph>;

interface HarnessOptions {
  commitImplementation?: (
    label: string,
    action: (scene: TestGraph) => void,
    graph: TestGraph,
  ) => Promise<void>;
  nodeFactory?: typeof createNode;
}

function deferred(): {
  promise: Promise<void>;
  resolve: () => void;
} {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

/**
 * Harness: a real standalone SceneGraph + a real LocalScene bound to it, a fake
 * `commit` that runs its body synchronously against the graph, and captured
 * keyboard / textEditing / selection spies.
 */
function makeHarness(options: HarnessOptions = {}) {
  const graph = createStandaloneSceneGraph();
  let activeGraph = graph;
  const localScene = new LocalScene(graph);
  const spatialIndex = new SpatialIndex();
  const selectedIds = new Set<string>();
  const amendHistory = vi.fn(
    (amendment: { readonly apply: () => void; readonly revert: () => void }) =>
      amendment.apply(),
  );
  const historyReceipt = { amend: amendHistory };

  const commit = vi.fn(
    async (label: string, action: (scene: typeof graph) => void) => {
      if (options.commitImplementation) {
        await options.commitImplementation(label, action, graph);
        return historyReceipt;
      }
      action(graph);
      return historyReceipt;
    },
  );
  const select = vi.fn(
    (targets: Parameters<CanvasStateProvider['select']>[0]) => {
      selectedIds.clear();
      nodeIdsFromTargets(targets).forEach((id) => selectedIds.add(id));
    },
  );
  const setActiveTool = vi.fn();
  const commitEphemeral = vi.fn((action: () => void) => action());
  let active: ActiveTool = { activeTool: 'shapes', activeSubTool: 'rect' };
  let viewport = { x: 0, y: 0, scale: 1 };
  let textCreationProperties: TextCreationProperties =
    DEFAULT_TEXT_CREATION_PROPERTIES;
  let frameCreationProperties: FrameCreationProperties =
    DEFAULT_FRAME_CREATION_PROPERTIES;
  const getCreationProperties = vi.fn(
    <Type extends NodeType>(type: Type): CreationPropertiesFor<Type> =>
      (type === 'text'
        ? textCreationProperties
        : type === 'frame'
          ? frameCreationProperties
          : null) as CreationPropertiesFor<Type>,
  );

  const state = {
    isEditable: () => true,
    getActivePageId: () => 'page-a',
    subscribe: () => () => {},
    getActiveTool: () => active,
    getTheme: () => ({ theme: 'light', selectionColor: 0x0d99ffff }),
    getViewport: () => viewport,
    getGraph: () => activeGraph,
    getEditingState: () => ({ nodeId: null }),
    getSelection: () => nodeSelection(selectedIds),
    getCreationProperties,
    commit,
    commitWithHistoryReceipt: commit,
    commitEphemeral,
    select,
    setActiveTool,
  } as unknown as CanvasStateProvider;

  let localPresence: ReturnType<PresenceProvider['getLocalPresence']> = null;
  const presence = {
    getLocalPresence: () => localPresence,
    setLocalPresence: (next: typeof localPresence) => {
      localPresence = next;
    },
    getRemotePresences: () => new Map(),
    subscribe: () => () => {},
    setLocalKey: () => {},
    setSharedKey: () => {},
    getKeyedPresences: () => new Map(),
    subscribeKeyed: () => () => {},
  } satisfies PresenceProvider;

  const enterEditing = vi.fn();
  const textEditing = { enterEditing, exitEditing: vi.fn() };

  const keydowns = new Set<(event: KeyboardEvent) => void>();
  const keyups = new Set<(event: KeyboardEvent) => void>();
  const keyboard = {
    onKeydown: (fn: (event: KeyboardEvent) => void) => {
      keydowns.add(fn);
      return () => keydowns.delete(fn);
    },
    claimKeydown: (fn: (event: KeyboardEvent) => void) => {
      keydowns.add(fn);
      return () => keydowns.delete(fn);
    },
    onKeyup: (fn: (event: KeyboardEvent) => void) => {
      keyups.add(fn);
      return () => keyups.delete(fn);
    },
  };
  const snapGuideStore = new SnapGuideStore();
  const ctx = {
    getPlugin: <T>(name: string): T | undefined =>
      name === 'snap' ? (snapGuideStore as T) : undefined,
    canvas: document.createElement('canvas'),
    state,
    presence,
    localScene,
    spatialIndex,
    worldTransformCache: new WorldTransformCache(),
    requestRender: vi.fn(),
    keyboard,
    textEditing,
    interactionTasks: new InteractionTaskScope(),
  };
  snapGuideStore.init(ctx as unknown as SharedEngineContext);
  const handler = new CreationHandler(options.nodeFactory);
  handler.init(ctx as never);

  return {
    snapGuideStore,
    emitKey: (
      type: 'keydown' | 'keyup',
      ctrlKey: boolean,
      modifiers: KeyboardEventInit = {},
    ) => {
      const event = new KeyboardEvent(type, {
        key: 'Control',
        ctrlKey,
        ...modifiers,
      });
      for (const listener of type === 'keydown' ? keydowns : keyups)
        listener(event);
    },
    keydowns,
    keyups,
    handler,
    context: ctx as unknown as SharedEngineContext,
    graph,
    localScene,
    commit,
    commitEphemeral,
    amendHistory,
    presence,
    select,
    setActiveTool,
    enterEditing,
    getCreationProperties,
    setTool: (t: string, sub?: string) => {
      active = { activeTool: t, activeSubTool: sub ?? '' };
    },
    setViewport: (next: typeof viewport) => {
      viewport = next;
    },
    setGraph: (next: TestGraph) => {
      activeGraph = next;
    },
    setTextCreationProperties: (next: TextCreationProperties) => {
      textCreationProperties = next;
    },
    setFrameCreationProperties: (next: FrameCreationProperties) => {
      frameCreationProperties = next;
    },
    seedText: (rotation = 0) => {
      const node = {
        ...createNode('text', {
          transform: {
            x: 20,
            y: 20,
            width: 160,
            height: 60,
            rotation,
          },
        }),
        id: 'existing-text',
      };
      graph.addNode(node);
      reconcileSpatialIndex(graph, spatialIndex, new Set(['__all__']));
      return node;
    },
  };
}

function clearSettledCreation(
  h: ReturnType<typeof makeHarness>,
  ...createdIds: string[]
): void {
  expect(h.keydowns.size).toBe(0);
  expect(h.keyups.size).toBe(0);
  clearSettledCreationState(h, ...createdIds);
}

function clearSettledCreationState(
  h: ReturnType<typeof makeHarness>,
  ...createdIds: string[]
): void {
  expect(h.localScene.isEmpty()).toBe(true);
  expect(h.presence.getLocalPresence()).toBeNull();
  expect(h.snapGuideStore.getGuides()).toEqual([]);
  for (const id of createdIds) h.graph.removeNode(id);
  h.select([]);
  h.select.mockClear();
  h.commit.mockClear();
  h.commitEphemeral.mockClear();
  h.enterEditing.mockClear();
  h.amendHistory.mockClear();
  h.setActiveTool.mockClear();
}

function canvasWithRect(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({
    left: 0,
    top: 0,
    width: 800,
    height: 600,
  } as DOMRect);
  return canvas;
}

function expectCanonicalSegment(
  node: BaseNode,
  start: Point,
  end: Point,
): void {
  const expected = canonicalLinearSegment(start, end);
  const transform = node.components.transform;
  expect(transform.x).toBeCloseTo(expected.transform.x, 12);
  expect(transform.y).toBeCloseTo(expected.transform.y, 12);
  expect(transform.width).toBeCloseTo(expected.transform.width, 12);
  expect(transform.height).toBe(1);
  expect(transform.rotation).toBeCloseTo(expected.transform.rotation, 12);
  expect(hasComponent(node, 'points')).toBe(true);
  const points = node.components.points!.points;
  expect(points[0]).toEqual([0, 0.5]);
  expect(points[1]![0]).toBeCloseTo(expected.transform.width, 12);
  expect(points[1]![1]).toBe(0.5);

  const affine = nodeLocalAffine(node);
  const mappedStart = mapAffinePoint(affine, {
    x: points[0]![0],
    y: points[0]![1],
  });
  const mappedEnd = mapAffinePoint(affine, {
    x: points[1]![0],
    y: points[1]![1],
  });
  expect(mappedStart.x).toBeCloseTo(start.x, 12);
  expect(mappedStart.y).toBeCloseTo(start.y, 12);
  expect(mappedEnd.x).toBeCloseTo(end.x, 12);
  expect(mappedEnd.y).toBeCloseTo(end.y, 12);
}

const down = (x: number, y: number, modifiers: PointerEventInit = {}) =>
  new PointerEvent('pointerdown', { clientX: x, clientY: y, ...modifiers });
const move = (x: number, y: number, modifiers: PointerEventInit = {}) =>
  new PointerEvent('pointermove', { clientX: x, clientY: y, ...modifiers });
const up = (x: number, y: number) =>
  new PointerEvent('pointerup', { clientX: x, clientY: y });
const cancel = (x: number, y: number) =>
  new PointerEvent('pointercancel', { clientX: x, clientY: y });

function escapeContext(
  canvas: HTMLCanvasElement,
  x: number,
  y: number,
): EscapeContext {
  return { canvas, pointerEvent: up(x, y) };
}

describe('CreationHandler: authored viewport-box creation', () => {
  let h: ReturnType<typeof makeHarness>;
  let canvas: HTMLCanvasElement;

  beforeEach(() => {
    h = makeHarness();
    h.setTool('shapes', 'rect');
    canvas = canvasWithRect();
  });

  it('uses contextual frame fills for both click and drag in each parent context', async () => {
    for (const { placement, drag } of [
      { placement: 'canvas', drag: true },
      { placement: 'canvas', drag: false },
      { placement: 'frame', drag: false },
      { placement: 'frame', drag: true },
      { placement: 'auto-layout', drag: false },
      { placement: 'auto-layout', drag: true },
      { placement: 'section', drag: false },
      { placement: 'section', drag: true },
    ]) {
      const parent =
        placement === 'canvas'
          ? null
          : createNode(placement === 'section' ? 'section' : 'frame', {
              transform: { x: 0, y: 0, width: 500, height: 500, rotation: 0 },
              ...(placement === 'auto-layout'
                ? {
                    children: {
                      clipContent: true,
                      flexLayout: DEFAULT_FLEX_LAYOUT,
                    },
                  }
                : {}),
            });
      if (parent) h.graph.addNode(parent);
      const originalParentFills = structuredClone(
        parent ? h.graph.getNode(parent.id)!.components.fills : undefined,
      );
      h.setTool('frame');
      h.handler.onPointerDown(down(100, 100), canvas);
      if (placement === 'canvas' && drag) {
        await h.handler.onPointerMove(move(150, 170), canvas);
        const authored = [...h.graph.getAllNodes().values()];
        expect(authored).toHaveLength(1);
        expect(authored[0]!.type).toBe('frame');
        expect(authored[0]!.components.transform).toMatchObject({
          x: 100,
          y: 100,
          width: 50,
          height: 70,
        });
        expect(h.select).toHaveBeenLastCalledWith([
          nodeSceneTarget(authored[0]!.id),
        ]);
      }
      if (drag) await h.handler.onPointerMove(move(200, 200), canvas);
      await h.handler.onPointerUp(
        up(drag ? 200 : 100, drag ? 200 : 100),
        canvas,
      );
      const created = [...h.graph.getAllNodes().values()].find(
        (node) => node.id !== parent?.id,
      )!;
      expect(created.type).toBe('frame');
      expect(created.parentId).toBe(parent?.id ?? null);
      if (parent?.type === 'frame')
        expect(created.components.fills?.fills).toEqual([]);
      else
        expect(created.components.fills?.fills).toMatchObject(
          createNode('frame').components.fills!.fills,
        );
      expect(h.localScene.isEmpty()).toBe(true);
      expect(
        parent ? h.graph.getNode(parent.id)!.components.fills : undefined,
      ).toEqual(originalParentFills);
      clearSettledCreation(h, created.id);
      if (parent) h.graph.removeNode(parent.id);
    }
  });

  it('authors and solely selects a viewport-box node when the threshold is crossed', () => {
    h.graph.addNode({
      ...createNode('rect', {
        transform: { x: 300, y: 300, width: 20, height: 20, rotation: 0 },
      }),
      id: 'previous-selection',
    });
    h.select.mockClear();

    h.handler.onPointerDown(down(10, 10), canvas);
    h.handler.onPointerMove(move(60, 80), canvas);

    const created = [...h.graph.getAllNodes().values()].find(
      (node) => node.id !== 'previous-selection',
    );
    expect(h.graph.getNodeCount()).toBe(2);
    expect(created?.type).toBe('rect');
    expect(created?.components.transform).toMatchObject({
      x: 10,
      y: 10,
      width: 50,
      height: 70,
    });
    expect(h.select).toHaveBeenLastCalledWith([nodeSceneTarget(created!.id)]);
    expect(h.localScene.isEmpty()).toBe(true);
  });

  it('authors the exact slice, section and ellipse before each release', async () => {
    for (const [tool, subTool, expectedType] of [
      ['frame', 'slice', 'slice'],
      ['frame', 'section', 'section'],
      ['shapes', 'ellipse', 'ellipse'],
    ] as const) {
      h.setTool(tool, subTool);
      h.handler.onPointerDown(down(10, 10), canvas);
      h.handler.onPointerMove(move(60, 80), canvas);

      const nodes = [...h.graph.getAllNodes().values()];
      expect(nodes).toHaveLength(1);
      expect(nodes[0]?.type).toBe(expectedType);
      expect(nodes[0]?.components.transform).toMatchObject({
        x: 10,
        y: 10,
        width: 50,
        height: 70,
      });
      expect(h.select).toHaveBeenLastCalledWith([
        nodeSceneTarget(nodes[0]!.id),
      ]);
      await h.handler.onPointerUp(up(60, 80), canvas);
      clearSettledCreation(h, nodes[0]!.id);
    }
  });

  it('defers section absorption to final geometry and attaches it to creation history', async () => {
    h.graph.addNode({
      ...createNode('rect', {
        transform: {
          x: 80,
          y: 80,
          width: 20,
          height: 20,
          rotation: 0,
        },
      }),
      id: 'sibling',
    });
    h.setTool('frame', 'section');

    h.handler.onPointerDown(down(10, 10), canvas);
    h.handler.onPointerMove(move(30, 30), canvas);
    h.handler.onPointerMove(move(120, 120), canvas);
    expect(h.graph.getNode('sibling')?.parentId).toBeNull();

    await h.handler.onPointerUp(up(120, 120), canvas);
    const created = [...h.graph.getAllNodes().values()].find(
      (node) => node.type === 'section',
    )!;
    expect(h.amendHistory).toHaveBeenCalledTimes(1);
    expect(h.graph.getNode('sibling')?.parentId).toBe(created.id);
  });

  it('keeps an initially empty section absorption decision empty on redo', async () => {
    h.setTool('frame', 'section');
    h.handler.onPointerDown(down(10, 10), canvas);
    h.handler.onPointerMove(move(30, 30), canvas);
    h.handler.onPointerMove(move(120, 120), canvas);
    await h.handler.onPointerUp(up(120, 120), canvas);
    const amendment = h.amendHistory.mock.calls[0]![0];

    h.graph.addNode({
      ...createNode('rect', {
        transform: {
          x: 80,
          y: 80,
          width: 20,
          height: 20,
          rotation: 0,
        },
      }),
      id: 'later-sibling',
    });
    amendment.revert();
    amendment.apply();

    expect(h.graph.getNode('later-sibling')?.parentId).toBeNull();
  });

  it('previews later viewport-box geometry through authored presence without another graph write', () => {
    h.handler.onPointerDown(down(10, 10), canvas);
    h.handler.onPointerMove(move(60, 80), canvas);
    const created = [...h.graph.getAllNodes().values()][0]!;
    const firstCanonicalTransform = { ...created.components.transform };

    h.handler.onPointerMove(move(110, 130), canvas);

    expect(h.commit).toHaveBeenCalledTimes(1);
    expect(h.commitEphemeral).not.toHaveBeenCalled();
    expect(h.graph.getNode(created.id)?.components.transform).toEqual(
      firstCanonicalTransform,
    );
    expect(h.presence.getLocalPresence()).toMatchObject({
      kind: 'creation',
      nodeIds: [created.id],
    });
    expect(
      h.presence.getLocalPresence()?.overrides.get(created.id)?.transform,
    ).toMatchObject({ x: 10, y: 10, width: 100, height: 120 });
  });

  it('queues held-pointer geometry until a deferred authored insertion exists', async () => {
    const pending = deferred();
    h = makeHarness({
      commitImplementation: async (_label, action, graph) => {
        await pending.promise;
        action(graph);
      },
    });
    h.setTool('shapes', 'rect');

    h.handler.onPointerDown(down(10, 10), canvas);
    h.handler.onPointerMove(move(60, 80), canvas);
    h.handler.onPointerMove(move(110, 130), canvas);

    expect(h.graph.getAllNodes().size).toBe(0);
    expect(h.select).not.toHaveBeenCalled();
    expect(h.presence.getLocalPresence()).toBeNull();

    pending.resolve();
    await vi.waitFor(() => expect(h.graph.getAllNodes().size).toBe(1));

    const created = [...h.graph.getAllNodes().values()][0]!;
    expect(created.components.transform).toMatchObject({
      x: 10,
      y: 10,
      width: 50,
      height: 70,
    });
    expect(h.select).toHaveBeenCalledWith([nodeSceneTarget(created.id)]);
    expect(
      h.presence.getLocalPresence()?.overrides.get(created.id)?.transform,
    ).toMatchObject({ x: 10, y: 10, width: 100, height: 120 });
  });

  it('settles the threshold-crossing move only once its authored insertion exists', async () => {
    const pending = deferred();
    h = makeHarness({
      commitImplementation: async (_label, action, graph) => {
        await pending.promise;
        action(graph);
      },
    });
    h.setTool('shapes', 'rect');

    h.handler.onPointerDown(down(10, 10), canvas);
    const settled = vi.fn();
    const thresholdMove = h.handler.onPointerMove(move(60, 80), canvas);
    expect(thresholdMove).toBeInstanceOf(Promise);
    void thresholdMove!.then(settled);
    expect(h.handler.onPointerMove(move(110, 130), canvas)).toBeUndefined();

    await Promise.resolve();
    expect(settled).not.toHaveBeenCalled();

    pending.resolve();
    await thresholdMove;
    expect(h.graph.getAllNodes().size).toBe(1);
    expect(h.presence.getLocalPresence()).not.toBeNull();
  });

  it('samples the rect creation properties once and forwards its null snapshot to the factory', async () => {
    const nodeFactory = vi.fn<typeof createNode>((type, init, options = {}) =>
      createNode(type, init, options),
    );
    h = makeHarness({ nodeFactory });
    h.setTool('shapes', 'rect');

    h.handler.onPointerDown(down(10, 10), canvas);
    expect(h.getCreationProperties).toHaveBeenCalledExactlyOnceWith('rect');

    nodeFactory.mockClear();
    await h.handler.onPointerMove(move(60, 80), canvas);
    expect(h.getCreationProperties).toHaveBeenCalledExactlyOnceWith('rect');
    expect(nodeFactory).toHaveBeenCalledWith(
      'rect',
      expect.any(Object),
      expect.objectContaining({ creationProperties: null }),
    );

    await h.handler.onPointerUp(up(60, 80), canvas);
    expect(h.getCreationProperties).toHaveBeenCalledExactlyOnceWith('rect');
    expect(
      [...h.graph.getAllNodes().values()].map((node) => node.type),
    ).toEqual(['rect']);
  });

  it('keeps the first valid geometry canonical while the pointer is held', () => {
    h.handler.onPointerDown(down(10, 10), canvas);
    h.handler.onPointerMove(move(60, 80), canvas);

    const authored = [...h.graph.getAllNodes().values()][0]!;
    expect(h.commit).toHaveBeenCalledTimes(1);
    expect(h.localScene.isEmpty()).toBe(true);
    expect(authored.type).toBe('rect');
    expect(authored.components.transform).toMatchObject({
      x: 10,
      y: 10,
      width: 50,
      height: 70,
    });
  });

  it('commits ONE node with the final size and clears the ghost on release', async () => {
    h.handler.onPointerDown(down(10, 10), canvas);
    h.handler.onPointerMove(move(60, 80), canvas);
    await h.handler.onPointerUp(up(60, 80), canvas);

    // Exactly one atomic commit, labeled.
    expect(h.commit).toHaveBeenCalledTimes(1);
    expect(h.commit.mock.calls[0]![0]).toBe('Create rect');
    expect(h.commitEphemeral).not.toHaveBeenCalled();
    expect(h.amendHistory).toHaveBeenCalledTimes(1);

    // One real node at the final size.
    const nodes = [...h.graph.getAllNodes().values()];
    expect(nodes).toHaveLength(1);
    expect(nodes[0]!.type).toBe('rect');
    expect(nodes[0]!.components.transform).toMatchObject({
      x: 10,
      y: 10,
      width: 50,
      height: 70,
    });

    // Ghost gone; post-create UX ran.
    expect(h.localScene.isEmpty()).toBe(true);
    expect(h.select).toHaveBeenCalledWith([nodeSceneTarget(nodes[0]!.id)]);
    expect(h.setActiveTool).toHaveBeenCalledWith('move');
  });

  it('is pause-proof: a long real-time pause mid-draw still yields ONE commit', async () => {
    vi.useFakeTimers();
    try {
      h.handler.onPointerDown(down(10, 10), canvas);
      h.handler.onPointerMove(move(30, 40), canvas);
      // Simulate the user pausing well beyond the old 500ms undo-coalesce window.
      vi.advanceTimersByTime(1500);
      h.handler.onPointerMove(move(60, 80), canvas);

      // The one authored insertion is stable across an arbitrarily long hold.
      expect(h.graph.getAllNodes().size).toBe(1);
      expect(h.commit).toHaveBeenCalledTimes(1);

      await h.handler.onPointerUp(up(60, 80), canvas);
    } finally {
      vi.useRealTimers();
    }

    expect(h.commit).toHaveBeenCalledTimes(1);
    expect(h.graph.getAllNodes().size).toBe(1);
  });

  it('Escape mid-draw commits the visible shape once and keeps its tool active', async () => {
    h.handler.onPointerDown(down(10, 10), canvas);
    h.handler.onPointerMove(move(60, 80), canvas);
    const resolution = h.handler.onEscape(escapeContext(canvas, 60, 80));
    await resolution.task;

    expect(h.localScene.isEmpty()).toBe(true);
    expect(h.graph.getAllNodes().size).toBe(1);
    expect(h.commit).toHaveBeenCalledTimes(1);
    expect(h.select).toHaveBeenCalledWith([
      nodeSceneTarget([...h.graph.getAllNodes().values()][0]!.id),
    ]);
    expect(h.setActiveTool).not.toHaveBeenCalled();
    expect(resolution.releasePointer).toBe(true);
  });

  it('Escape settles each authored viewport, line and text tool without resetting it', async () => {
    for (const [tool, subTool, expectedType] of [
      ['frame', undefined, 'frame'],
      ['frame', 'section', 'section'],
      ['shapes', 'line', 'line'],
      ['text', undefined, 'text'],
    ] as const) {
      h.setTool(tool, subTool);
      h.handler.onPointerDown(down(10, 10), canvas);
      h.handler.onPointerMove(move(60, 80), canvas);

      const resolution = h.handler.onEscape(escapeContext(canvas, 60, 80));
      await resolution.task;

      const node = [...h.graph.getAllNodes().values()][0]!;
      expect(h.graph.getAllNodes().size).toBe(1);
      expect(node.type).toBe(expectedType);
      expect(h.commit).toHaveBeenCalledTimes(1);
      expect(h.select).toHaveBeenCalledWith([nodeSceneTarget(node.id)]);
      expect(h.setActiveTool).not.toHaveBeenCalled();
      expect(h.localScene.isEmpty()).toBe(true);
      expect(resolution.releasePointer).toBe(true);
      if (expectedType === 'text') {
        expect(h.enterEditing).toHaveBeenCalledWith(
          node.id,
          DEFAULT_TEXT_CREATION_PROPERTIES,
        );
      }
      clearSettledCreation(h, node.id);
    }
  });

  it('Escape below the drag threshold uses the same click placement without resetting the tool', async () => {
    h.handler.onPointerDown(down(10, 10), canvas);
    const resolution = h.handler.onEscape(escapeContext(canvas, 10, 10));
    await resolution.task;

    const node = [...h.graph.getAllNodes().values()][0]!;
    expect(node.components.transform).toMatchObject({
      x: -40,
      y: -40,
      width: 100,
      height: 100,
    });
    expect(h.commit).toHaveBeenCalledTimes(1);
    expect(h.setActiveTool).not.toHaveBeenCalled();
    expect(resolution.releasePointer).toBe(true);
  });

  it('late pointerup after Escape cannot duplicate a delayed commit', async () => {
    const pending = deferred();
    h = makeHarness({
      commitImplementation: async (_label, action, graph) => {
        await pending.promise;
        action(graph);
      },
    });
    h.setTool('shapes', 'rect');
    h.handler.onPointerDown(down(10, 10), canvas);
    h.handler.onPointerMove(move(60, 80), canvas);

    const resolution = h.handler.onEscape(escapeContext(canvas, 60, 80));
    const latePointerUp = h.handler.onPointerUp(up(60, 80), canvas);
    expect(h.commit).toHaveBeenCalledTimes(1);

    pending.resolve();
    await Promise.all([resolution.task, latePointerUp]);

    expect(h.graph.getAllNodes().size).toBe(1);
    const created = [...h.graph.getAllNodes().values()][0]!;
    expect(h.select).toHaveBeenCalledWith([nodeSceneTarget(created.id)]);
    expect(h.localScene.isEmpty()).toBe(true);
    expect(h.amendHistory).toHaveBeenCalledTimes(1);
    expect(h.presence.getLocalPresence()).toBeNull();
  });

  it('does not replace a newer selection when a settled insertion finishes late', async () => {
    const pending = deferred();
    h = makeHarness({
      commitImplementation: async (_label, action, graph) => {
        await pending.promise;
        action(graph);
      },
    });
    h.setTool('shapes', 'rect');
    h.handler.onPointerDown(down(10, 10), canvas);
    h.handler.onPointerMove(move(60, 80), canvas);

    const terminal = h.handler.onEscape(escapeContext(canvas, 60, 80)).task;
    h.graph.addNode({
      ...createNode('rect', {
        transform: {
          x: 200,
          y: 200,
          width: 100,
          height: 100,
          rotation: 0,
        },
      }),
      id: 'newer-selection',
    });
    h.select([nodeSceneTarget('newer-selection')]);

    pending.resolve();
    await terminal;

    expect(h.graph.getAllNodes().size).toBe(2);
    expect(h.select).toHaveBeenLastCalledWith([
      nodeSceneTarget('newer-selection'),
    ]);
  });

  it('permuting the same members does not block selecting the pending created node', async () => {
    const pending = deferred();
    h = makeHarness({
      commitImplementation: async (_label, action, graph) => {
        await pending.promise;
        action(graph);
      },
    });
    for (const [id, x] of [
      ['first-selection', 200],
      ['second-selection', 400],
    ] as const) {
      h.graph.addNode({
        ...createNode('rect', {
          transform: { x, y: 200, width: 100, height: 100, rotation: 0 },
        }),
        id,
      });
    }
    h.select([
      nodeSceneTarget('first-selection'),
      nodeSceneTarget('second-selection'),
    ]);
    h.setTool('shapes', 'rect');
    h.handler.onPointerDown(down(10, 10), canvas);
    h.handler.onPointerMove(move(60, 80), canvas);

    const terminal = h.handler.onEscape(escapeContext(canvas, 60, 80)).task;
    h.select([
      nodeSceneTarget('second-selection'),
      nodeSceneTarget('first-selection'),
    ]);

    pending.resolve();
    await terminal;

    expect(h.graph.getAllNodes().size).toBe(3);
    const created = [...h.graph.getAllNodes().values()].find(
      (node) => node.id !== 'first-selection' && node.id !== 'second-selection',
    );
    expect(created).toBeDefined();
    expect(h.select).toHaveBeenLastCalledWith([nodeSceneTarget(created!.id)]);
  });

  it('does not replace a different exact virtual path with the same selection size', async () => {
    const pending = deferred();
    h = makeHarness({
      commitImplementation: async (_label, action, graph) => {
        await pending.promise;
        action(graph);
      },
    });
    const first = {
      kind: 'instance-layer',
      instanceId: 'instance',
      layerPath: [componentLayerId('first')],
    } as const;
    const second = {
      kind: 'instance-layer',
      instanceId: 'instance',
      layerPath: [componentLayerId('second')],
    } as const;
    let selection = targetSelection([first]);
    h.context.state.getSelection = () => selection;
    h.setTool('shapes', 'rect');
    h.handler.onPointerDown(down(10, 10), canvas);
    h.handler.onPointerMove(move(60, 80), canvas);
    const terminal = h.handler.onEscape(escapeContext(canvas, 60, 80)).task;
    selection = targetSelection([second]);
    h.select([second]);
    pending.resolve();
    await terminal;
    expect(h.graph.getAllNodes().size).toBe(1);
    expect(h.select).toHaveBeenLastCalledWith([second]);
  });

  it('settles the latest valid authored geometry when pointer capture is lost', async () => {
    h.handler.onPointerDown(down(10, 10), canvas);
    h.handler.onPointerMove(move(60, 80), canvas);
    h.handler.onPointerMove(move(110, 130), canvas);

    await h.handler.onCancel('lost-capture', up(110, 130), canvas);

    const node = [...h.graph.getAllNodes().values()][0]!;
    expect(node.components.transform).toMatchObject({
      x: 10,
      y: 10,
      width: 100,
      height: 120,
    });
    expect(h.amendHistory).toHaveBeenCalledTimes(1);
    expect(h.presence.getLocalPresence()).toBeNull();
  });

  it.each(['pointer release', 'Escape', 'pointer-cancel', 'destroy'] as const)(
    'settles final frame capture and reveals its fill on %s',
    async (terminal) => {
      h.graph.addNode({
        ...createNode('rect', {
          transform: { x: 70, y: 70, width: 20, height: 20, rotation: 0 },
        }),
        id: 'contained-at-final-geometry',
      });
      h.setTool('frame');
      h.handler.onPointerDown(down(0, 0), canvas);
      h.handler.onPointerMove(move(50, 50), canvas);
      h.handler.onPointerMove(move(100, 100), canvas);

      const frame = [...h.graph.getAllNodes().values()].find(
        (node) => node.type === 'frame',
      )!;
      expect(
        h.graph.getNode('contained-at-final-geometry')?.parentId,
      ).toBeNull();
      expect(
        h.localScene.getEffectiveNode(frame.id)?.components.fills?.fills,
      ).toEqual([]);

      if (terminal === 'pointer release') {
        await h.handler.onPointerUp(up(100, 100), canvas);
      } else if (terminal === 'Escape') {
        await h.handler.onEscape(escapeContext(canvas, 100, 100)).task;
      } else if (terminal === 'destroy') {
        h.handler.destroy();
        await vi.waitFor(() => expect(h.amendHistory).toHaveBeenCalledTimes(1));
      } else {
        await h.handler.onCancel(terminal, cancel(100, 100), canvas);
      }

      expect(h.graph.getNode(frame.id)?.components.transform).toMatchObject({
        x: 0,
        y: 0,
        width: 100,
        height: 100,
      });
      expect(h.graph.getNode('contained-at-final-geometry')?.parentId).toBe(
        frame.id,
      );
      expect(
        h.localScene.getEffectiveNode(frame.id)?.components.fills?.fills,
      ).toHaveLength(1);
      expect(h.localScene.isEmpty()).toBe(true);
    },
  );

  it('commits the shown slot in horizontal, vertical, wrapping and affine Auto Layout', async () => {
    for (const { direction, wrap, rotation, skew, point, slot } of [
      {
        direction: 'horizontal' as const,
        wrap: false,
        rotation: 0,
        skew: 0,
        point: { x: 70, y: 50 },
        slot: 1,
      },
      {
        direction: 'vertical' as const,
        wrap: false,
        rotation: 0,
        skew: 0,
        point: { x: 50, y: 70 },
        slot: 1,
      },
      {
        direction: 'horizontal' as const,
        wrap: true,
        rotation: 0,
        skew: 0,
        point: { x: 20, y: 120 },
        slot: 2,
      },
      {
        direction: 'horizontal' as const,
        wrap: false,
        rotation: 90,
        skew: 20,
        point: { x: 70, y: 50 },
        slot: 1,
      },
    ]) {
      const parent = createNode('frame', {
        transform: {
          x: 500,
          y: 100,
          width: wrap ? 220 : 400,
          height: 400,
          rotation,
          skew,
        },
        children: {
          flexLayout: {
            ...DEFAULT_FLEX_LAYOUT,
            direction,
            wrap,
            sizing: { horizontal: 'fixed', vertical: 'fixed' },
            distribution: { mode: 'packed', gap: 10 },
          },
        },
      });
      h.graph.addNode(parent);
      for (let i = 0; i < 3; i++)
        h.graph.addNode(
          {
            ...createNode('rect', {
              transform: {
                x: direction === 'vertical' ? 0 : wrap && i === 2 ? 0 : i * 110,
                y:
                  direction === 'vertical'
                    ? i * 110
                    : wrap && i === 2
                      ? 110
                      : 0,
                width: 100,
                height: 100,
              },
            }),
            id: `child-${i}`,
          },
          parent.id,
        );
      const world = mapAffinePoint(
        transformAffine(parent.components.transform),
        point,
      );
      h.handler.onPointerDown(down(world.x, world.y), canvas);
      const marker = readAutoLayoutInsertion(h.context)!;
      expect(marker).toMatchObject({
        parentId: parent.id,
        flowSlot: slot,
        structuralIndex: slot,
      });
      expect(
        collectAutoLayoutCanvasChrome({ context: h.context, pointer: null })
          .marks,
      ).toContainEqual(
        expect.objectContaining({ kind: 'insertion-slot', color: 0x0d99ffff }),
      );
      await h.handler.onPointerUp(up(world.x, world.y), canvas);
      const created = h.graph
        .getChildren(parent.id)
        .find((node) => !node.id.startsWith('child-'))!;
      expect(created).toBeDefined();
      expect(h.graph.getChildIds(parent.id)[marker.structuralIndex]).toBe(
        created.id,
      );
      expect(readAutoLayoutInsertion(h.context)).toBeNull();
      clearSettledCreation(h, created.id);
      h.graph.removeNode(parent.id);
    }
  });

  it('shows the empty content-box slot and clears it on pre-threshold cancellation', async () => {
    const parent = createNode('frame', {
      transform: { width: 300, height: 200 },
      children: {
        flexLayout: {
          ...DEFAULT_FLEX_LAYOUT,
          padding: { top: 10, right: 20, bottom: 30, left: 40 },
        },
      },
    });
    h.graph.addNode(parent);
    h.handler.onPointerDown(down(50, 50), canvas);
    expect(readAutoLayoutInsertion(h.context)).toMatchObject({
      flowSlot: 0,
      structuralIndex: 0,
      segment: [
        { x: 40, y: 10 },
        { x: 40, y: 170 },
      ],
    });
    await h.handler.onPointerUp(new PointerEvent('pointercancel'), canvas);
    expect(readAutoLayoutInsertion(h.context)).toBeNull();
    expect(h.graph.getChildIds(parent.id)).toEqual([]);
  });

  it.each<{
    rule: string;
    accepted: boolean;
    type?: NodeType;
    patch?: Partial<BaseNode['components']>;
  }>([
    { rule: 'no restriction', accepted: true },
    { rule: 'section-only parent types', accepted: false, type: 'section' },
    {
      rule: 'variant component',
      accepted: false,
      patch: { componentVariant: { coordinates: {} } },
    },
  ])(
    'previews and commits under one placement rule ($rule)',
    async ({ accepted, type: madeType, patch }) => {
      const nodeFactory: typeof createNode = (type, init, options = {}) => {
        const node = madeType
          ? createNode(madeType, init)
          : createNode(type, init, options);
        return { ...node, components: { ...node.components, ...patch } };
      };
      const local = makeHarness({ nodeFactory });
      const parent = createNode('frame', {
        transform: { width: 300, height: 200 },
        children: { flexLayout: DEFAULT_FLEX_LAYOUT },
      });
      local.graph.addNode(parent);
      local.handler.onPointerDown(down(50, 50), canvas);
      expect(readAutoLayoutInsertion(local.context)?.parentId ?? null).toBe(
        accepted ? parent.id : null,
      );
      await local.handler.onPointerUp(up(50, 50), canvas);
      const created = [...local.graph.getAllNodes().values()].find(
        (node) => node.id !== parent.id,
      )!;
      expect(created.parentId).toBe(accepted ? parent.id : null);
    },
  );

  it('nests a Section clicked or dragged inside a frame in a section the same way', async () => {
    for (const drag of [false, true]) {
      const section = createNode('section', {
        transform: { x: 0, y: 0, width: 600, height: 600, rotation: 0 },
      });
      h.graph.addNode(section);
      const frame = createNode('frame', {
        transform: { x: 20, y: 20, width: 400, height: 400, rotation: 0 },
      });
      h.graph.addNode(frame, section.id);
      h.setTool('frame', 'section');
      h.handler.onPointerDown(down(100, 100), canvas);
      if (drag) await h.handler.onPointerMove(move(200, 200), canvas);
      await h.handler.onPointerUp(
        up(drag ? 200 : 100, drag ? 200 : 100),
        canvas,
      );
      const created = [...h.graph.getAllNodes().values()].find(
        (node) => node.id !== section.id && node.id !== frame.id,
      )!;
      expect(created.type).toBe('section');
      expect(created.parentId).toBe(section.id);
      clearSettledCreation(h, created.id);
      h.graph.removeNode(section.id);
    }
  });

  it('withholds insertion chrome and children for both a locked frame and an instance', async () => {
    for (const restriction of ['lock', 'instance'] as const) {
      const parent = createNode('frame', {
        transform: { width: 300, height: 200 },
        children: { flexLayout: DEFAULT_FLEX_LAYOUT },
        ...(restriction === 'lock'
          ? { appearance: { locked: true } }
          : { instance: { componentSetId: 'set', variantId: 'variant' } }),
      });
      h.graph.addNode(parent);
      h.handler.onPointerDown(down(50, 50), canvas);
      expect(readAutoLayoutInsertion(h.context)).toBeNull();
      h.handler.onPointerMove(move(70, 70), canvas);
      expect(readAutoLayoutInsertion(h.context)).toBeNull();
      await h.handler.onPointerUp(up(70, 70), canvas);
      expect(h.graph.getChildIds(parent.id)).toEqual([]);
      const outside = [...h.graph.getAllNodes().keys()].filter(
        (id) => id !== parent.id,
      );
      clearSettledCreation(h, ...outside);
      h.graph.removeNode(parent.id);
    }
  });

  it('creates at the page root while a duplicate frame at the click awaits commit', async () => {
    const source = createNode('frame', {
      transform: { x: 400, y: 10, width: 300, height: 200 },
      children: { flexLayout: DEFAULT_FLEX_LAYOUT },
    });
    h.graph.addNode(source);
    const duplicate = prepareDuplicateForest(h.graph, [source.id]);
    if (!duplicate.ok) throw new Error('Failed to prepare frame duplicate');
    const { resultId } = duplicate.prepared.roots[0]!;
    const projected = duplicate.prepared.project(
      h.localScene.forOwner('node-drag-duplicate'),
      new Map([[resultId, { parentId: null, transform: { x: 10, y: 10 } }]]),
    );
    expect(projected.ok).toBe(true);

    h.handler.onPointerDown(down(50, 50), canvas);
    const preview = readAutoLayoutInsertion(h.context);
    await h.handler.onPointerUp(up(50, 50), canvas);

    expect(
      [...h.graph.getAllNodes().values()].filter(
        (node) => node.id !== source.id,
      ),
    ).toMatchObject([{ type: 'rect', parentId: null }]);
    expect(preview).toBeNull();
  });

  it('prefers ordinary nested and foreground frames for both click and drag', async () => {
    for (const { placement, drag } of [
      { placement: 'nested', drag: false },
      { placement: 'nested', drag: true },
      { placement: 'foreground', drag: false },
      { placement: 'foreground', drag: true },
    ]) {
      const parent = createNode('frame', {
        transform: { width: 400, height: 300 },
        children: {
          flexLayout: {
            ...DEFAULT_FLEX_LAYOUT,
            sizing: { horizontal: 'fixed', vertical: 'fixed' },
          },
        },
      });
      const ordinary = createNode('frame', {
        transform: { x: 30, y: 30, width: 200, height: 200 },
      });
      h.graph.addNode(parent);
      h.graph.addNode(ordinary, placement === 'nested' ? parent.id : undefined);
      h.handler.onPointerDown(down(80, 80), canvas);
      expect(readAutoLayoutInsertion(h.context)).toBeNull();
      if (drag) h.handler.onPointerMove(move(110, 110), canvas);
      await h.handler.onPointerUp(up(drag ? 110 : 80, drag ? 110 : 80), canvas);
      expect(h.graph.getChildren(ordinary.id)).toHaveLength(1);
      expect(readAutoLayoutInsertion(h.context)).toBeNull();
      clearSettledCreation(h, ...h.graph.getChildIds(ordinary.id));
      h.graph.removeNode(ordinary.id);
      h.graph.removeNode(parent.id);
    }
  });

  function createStagedFlowRow() {
    h.graph.addNode({
      ...createNode('frame', {
        transform: { x: 0, y: 0, width: 400, height: 200 },
        children: {
          flexLayout: {
            ...DEFAULT_FLEX_LAYOUT,
            distribution: { mode: 'packed', gap: 10 },
            sizing: { horizontal: 'fixed', vertical: 'fixed' },
          },
        },
      }),
      id: 'target',
    });
    for (const [i, id] of ['first', 'middle', 'last'].entries())
      h.graph.addNode(
        {
          ...createNode('rect', {
            transform: { x: i * 110, y: 0, width: 100, height: 100 },
          }),
          id,
        },
        'target',
      );
    h.setTool('shapes', 'rect');
    const staging = createStagingHarness(h.graph, {
      host: { getActivePageId: () => 'page-1' },
    });
    h.context.staging = staging.staging;
    return staging;
  }

  it('keeps the click creation marker and structural slot current while a flow sibling departs', async () => {
    const staging = createStagedFlowRow();
    try {
      h.handler.onPointerDown(down(150, 50), canvas);
      expect(readAutoLayoutInsertion(h.context)?.structuralIndex).toBe(1);
      const departure = staging.staging.beginDeparture({
        pageId: 'page-1',
        rootIds: ['middle'],
      });
      expect(readAutoLayoutInsertion(h.context)?.structuralIndex).toBe(2);
      await h.handler.onPointerUp(up(150, 50), canvas);
      expect(h.graph.getChildIds('target')).toEqual([
        'first',
        'middle',
        expect.any(String),
        'last',
      ]);
      departure.end();
      expect(readAutoLayoutInsertion(h.context)).toBeNull();
    } finally {
      staging.dispose();
    }
  });

  it('inserts before the shown sibling after the departing node is removed', async () => {
    const staging = createStagedFlowRow();
    try {
      h.handler.onPointerDown(down(150, 50), canvas);
      const departure = staging.staging.beginDeparture({
        pageId: 'page-1',
        rootIds: ['middle'],
      });
      expect(readAutoLayoutInsertion(h.context)?.structuralIndex).toBe(2);
      h.graph.removeNode('middle');
      departure.end();
      await h.handler.onPointerUp(up(150, 50), canvas);
      expect(h.graph.getChildIds('target')).toEqual([
        'first',
        expect.any(String),
        'last',
      ]);
    } finally {
      staging.dispose();
    }
  });

  it('keeps the last shown sibling boundary for a drawn creation admitted after release', async () => {
    const pending = deferred();
    h = makeHarness({
      commitImplementation: async (_label, apply, graph) => {
        await pending.promise;
        apply(graph);
      },
    });
    const staging = createStagedFlowRow();
    try {
      h.handler.onPointerDown(down(150, 50), canvas);
      const drawing = h.handler.onPointerMove(move(180, 90), canvas);
      const departure = staging.staging.beginDeparture({
        pageId: 'page-1',
        rootIds: ['middle'],
      });
      expect(readAutoLayoutInsertion(h.context)?.structuralIndex).toBe(2);
      const release = h.handler.onPointerUp(up(180, 90), canvas);
      expect(readAutoLayoutInsertion(h.context)).toBeNull();
      // A new gesture may publish another insertion while the old one is queued.
      h.handler.onPointerDown(down(5, 50), canvas);
      expect(readAutoLayoutInsertion(h.context)?.structuralIndex).toBe(0);
      pending.resolve();
      await Promise.all([drawing, release]);
      expect(h.graph.getChildIds('target')).toEqual([
        'first',
        'middle',
        expect.any(String),
        'last',
      ]);
      expect(readAutoLayoutInsertion(h.context)?.structuralIndex).toBe(0);
      await h.handler.onCancel('context-changed', cancel(5, 50), canvas);
      departure.end();
    } finally {
      staging.dispose();
    }
  });

  it('does not create into a parent that began departing while the creation was queued', async () => {
    for (const drag of [false, true]) {
      const pending = deferred();
      // Like the workspace: an action that writes nothing has no undo item.
      h = makeHarness({
        commitImplementation: async (_label, apply, graph) => {
          await pending.promise;
          const version = graph.getVersion();
          apply(graph);
          if (graph.getVersion() === version)
            throw new Error('Expected exactly one undo item, found 0');
        },
      });
      const staging = createStagedFlowRow();
      const error = vi.spyOn(console, 'error');
      try {
        h.handler.onPointerDown(down(150, 50), canvas);
        const drawing = drag
          ? h.handler.onPointerMove(move(180, 90), canvas)
          : undefined;
        const release = h.handler.onPointerUp(
          up(drag ? 180 : 150, drag ? 90 : 50),
          canvas,
        );
        const departure = staging.staging.beginDeparture({
          pageId: 'page-1',
          rootIds: ['target'],
        });
        pending.resolve();
        await Promise.all([drawing, release]);
        expect(h.graph.getChildIds('target')).toEqual([
          'first',
          'middle',
          'last',
        ]);
        expect(error).not.toHaveBeenCalled();
        expect(h.setActiveTool).toHaveBeenCalledWith('move');
        expect(readAutoLayoutInsertion(h.context)).toBeNull();
        departure.end();
      } finally {
        error.mockRestore();
        staging.dispose();
      }
    }
  });

  it('applies a queued click to the page captured by its command after navigation', async () => {
    const pending = deferred();
    h = makeHarness({
      commitImplementation: async (_label, apply, graph) => {
        await pending.promise;
        apply(graph);
      },
    });
    const staging = createStagedFlowRow();
    try {
      h.handler.onPointerDown(down(150, 50), canvas);
      const release = h.handler.onPointerUp(up(150, 50), canvas);
      const other = createStandaloneSceneGraph();
      h.setGraph(other);
      pending.resolve();
      await release;
      expect(h.graph.getChildIds('target')).toEqual([
        'first',
        expect.any(String),
        'middle',
        'last',
      ]);
      expect(other.getAllNodes().size).toBe(0);
      expect(h.select).not.toHaveBeenCalled();
    } finally {
      staging.dispose();
    }
  });

  it('uses normal auto-layout insertion without fill suppression or sibling capture', async () => {
    const autoLayout = {
      ...createNode('frame', {
        transform: { x: 0, y: 0, width: 300, height: 300, rotation: 0 },
        children: { clipContent: true, flexLayout: DEFAULT_FLEX_LAYOUT },
      }),
      id: 'auto-layout-parent',
    };
    const sibling = {
      ...createNode('rect', {
        transform: { x: 20, y: 20, width: 40, height: 40, rotation: 0 },
      }),
      id: 'flow-sibling',
    };
    h.graph.addNode(autoLayout);
    h.graph.addNode(sibling, autoLayout.id);
    h.setTool('frame');

    h.handler.onPointerDown(down(10, 10), canvas);
    const marker = readAutoLayoutInsertion(h.context);
    expect(marker).toMatchObject({
      parentId: autoLayout.id,
      flowSlot: 0,
      structuralIndex: 0,
    });
    expect(
      collectAutoLayoutCanvasChrome({ context: h.context, pointer: null })
        .marks,
    ).toContainEqual(expect.objectContaining({ kind: 'insertion-slot' }));
    h.handler.onPointerMove(move(100, 100), canvas);

    const created = h.graph
      .getChildren(autoLayout.id)
      .find((node) => node.id !== sibling.id)!;
    expect(created.type).toBe('frame');
    expect(h.graph.getChildIds(autoLayout.id)[marker!.structuralIndex]).toBe(
      created.id,
    );
    // The node itself now shows the slot; the pre-placement line is withdrawn.
    expect(readAutoLayoutInsertion(h.context)).toBeNull();
    expect(
      h.localScene.getEffectiveNode(created.id)?.components.fills?.fills,
    ).toEqual([]);

    await h.handler.onPointerUp(up(100, 100), canvas);

    expect(readAutoLayoutInsertion(h.context)).toBeNull();

    // Pointer-down was before the first child's midpoint, so the new child is
    // inserted at the spatial slot rather than appended.
    expect(h.graph.getChildIds(autoLayout.id)).toEqual([
      created.id,
      sibling.id,
    ]);
    expect(h.graph.getNode(sibling.id)?.parentId).toBe(autoLayout.id);
    expect(h.graph.getChildren(created.id)).toEqual([]);
  });

  it('withdraws a center-aligned insertion line once the drawn node is in flow', async () => {
    const parent = {
      ...createNode('frame', {
        transform: { x: 0, y: 0, width: 300, height: 100, rotation: 0 },
        children: {
          flexLayout: {
            ...DEFAULT_FLEX_LAYOUT,
            sizing: { horizontal: 'fixed', vertical: 'fixed' },
            alignment: { horizontal: 'center', vertical: 'center' },
          },
        },
      }),
      id: 'centered-parent',
    };
    const sibling = {
      ...createNode('rect', {
        transform: { x: 130, y: 30, width: 40, height: 40, rotation: 0 },
      }),
      id: 'centered-sibling',
    };
    h.graph.addNode(parent);
    h.graph.addNode(sibling, parent.id);
    h.setTool('frame');

    h.handler.onPointerDown(down(200, 50), canvas);
    expect(readAutoLayoutInsertion(h.context)).toMatchObject({
      parentId: parent.id,
      flowSlot: 1,
    });
    h.handler.onPointerMove(move(240, 80), canvas);

    const created = h.graph
      .getChildren(parent.id)
      .find((node) => node.id !== sibling.id)!;
    expect(h.graph.getChildIds(parent.id)).toEqual([sibling.id, created.id]);
    expect(readAutoLayoutInsertion(h.context)).toBeNull();
    expect(
      collectAutoLayoutCanvasChrome({ context: h.context, pointer: null })
        .marks,
    ).not.toContainEqual(expect.objectContaining({ kind: 'insertion-slot' }));

    await h.handler.onPointerUp(up(240, 80), canvas);
    expect(readAutoLayoutInsertion(h.context)).toBeNull();
  });

  it('maps before, between and after flow slots to exact structural positions in the same frame', async () => {
    const parent = {
      ...createNode('frame', {
        transform: { x: 0, y: 0, width: 300, height: 300, rotation: 0 },
        children: { clipContent: true, flexLayout: DEFAULT_FLEX_LAYOUT },
      }),
      id: 'auto-layout-parent',
    };
    const child = (
      id: string,
      x: number,
      options: { absolute?: boolean; visible?: boolean } = {},
    ) => ({
      ...createNode('rect', {
        transform: { x, y: 20, width: 40, height: 40, rotation: 0 },
        layoutChild: options.absolute
          ? {
              ...DEFAULT_FLEX_ITEM_LAYOUT,
              participation: 'absolute' as const,
            }
          : DEFAULT_FLEX_ITEM_LAYOUT,
        appearance: { visible: options.visible ?? true },
      }),
      id,
    });
    h.graph.addNode(parent);
    h.graph.addNode(
      child('absolute-before', 240, { absolute: true }),
      parent.id,
    );
    h.graph.addNode(child('flow-a', 20), parent.id);
    h.graph.addNode(child('hidden-between', 70, { visible: false }), parent.id);
    h.graph.addNode(child('flow-b', 120), parent.id);
    h.graph.addNode(
      child('absolute-after', 260, { absolute: true }),
      parent.id,
    );
    const initialBoxes = [
      h.graph.getNode(parent.id)!,
      ...h.graph.getChildren(parent.id),
    ].map((node) => [node.id, { ...node.components.transform }] as const);
    h.setTool('frame');
    for (const { name, pointerX, expected } of [
      {
        name: 'before',
        pointerX: 10,
        expected: [
          'absolute-before',
          'created',
          'flow-a',
          'hidden-between',
          'flow-b',
          'absolute-after',
        ],
      },
      {
        name: 'between',
        pointerX: 90,
        expected: [
          'absolute-before',
          'flow-a',
          'hidden-between',
          'created',
          'flow-b',
          'absolute-after',
        ],
      },
      {
        name: 'after',
        pointerX: 220,
        expected: [
          'absolute-before',
          'flow-a',
          'hidden-between',
          'flow-b',
          'created',
          'absolute-after',
        ],
      },
    ]) {
      h.handler.onPointerDown(down(pointerX, 100), canvas);
      const marker = readAutoLayoutInsertion(h.context)!;
      h.handler.onPointerMove(move(pointerX + 20, 120), canvas);

      const created = h.graph
        .getChildren(parent.id)
        .find((node) => !expected.includes(node.id))!;
      expect(created).toBeDefined();
      expect(marker.structuralIndex, name).toBe(expected.indexOf('created'));
      await h.handler.onPointerUp(up(pointerX + 20, 120), canvas);
      expect(h.graph.getChildIds(parent.id)[marker.structuralIndex]).toBe(
        created.id,
      );
      expect(h.graph.getChildIds(parent.id)).toEqual(
        expected.map((id) => (id === 'created' ? created.id : id)),
      );
      clearSettledCreation(h, created.id);
      h.graph.batchUpdate(() => {
        for (const [id, transform] of initialBoxes)
          h.graph.updateComponent(id, 'transform', transform);
      });
    }
  });

  it('appends creation after excluded children when no visible flow child exists', async () => {
    const parent = {
      ...createNode('frame', {
        transform: { x: 0, y: 0, width: 300, height: 300, rotation: 0 },
        children: { clipContent: true, flexLayout: DEFAULT_FLEX_LAYOUT },
      }),
      id: 'auto-layout-parent',
    };
    h.graph.addNode(parent);
    h.graph.addNode(
      {
        ...createNode('rect', {
          transform: { x: 20, y: 20, width: 40, height: 40, rotation: 0 },
          appearance: { visible: false },
        }),
        id: 'hidden-only',
      },
      parent.id,
    );
    h.graph.addNode(
      {
        ...createNode('rect', {
          transform: { x: 80, y: 20, width: 40, height: 40, rotation: 0 },
          layoutChild: {
            ...DEFAULT_FLEX_ITEM_LAYOUT,
            participation: 'absolute',
          },
        }),
        id: 'absolute-only',
      },
      parent.id,
    );
    h.setTool('frame');

    h.handler.onPointerDown(down(10, 100), canvas);
    h.handler.onPointerMove(move(30, 120), canvas);
    const created = h.graph
      .getChildren(parent.id)
      .find((node) => !['hidden-only', 'absolute-only'].includes(node.id))!;
    await h.handler.onPointerUp(up(30, 120), canvas);

    expect(h.graph.getChildIds(parent.id)).toEqual([
      'hidden-only',
      'absolute-only',
      created.id,
    ]);
  });

  it('settles into the graph captured at threshold when active context changes', async () => {
    const pending = deferred();
    h = makeHarness({
      commitImplementation: async (_label, action, graph) => {
        await pending.promise;
        action(graph);
      },
    });
    h.setTool('shapes', 'arrow');
    h.handler.onPointerDown(down(10, 10), canvas);
    h.handler.onPointerMove(move(60, 80), canvas);
    h.handler.onPointerMove(move(110, 130), canvas);
    const otherGraph = createStandaloneSceneGraph();
    h.setGraph(otherGraph);

    const terminal = h.handler.onCancel(
      'context-changed',
      cancel(110, 130),
      canvas,
    );
    pending.resolve();
    await terminal;

    const node = [...h.graph.getAllNodes().values()][0]!;
    expectCanonicalSegment(node, { x: 10, y: 10 }, { x: 110, y: 130 });
    expect(otherGraph.getAllNodes().size).toBe(0);
    otherGraph.destroy();
    expect(h.select).not.toHaveBeenCalled();
    expect(h.amendHistory).toHaveBeenCalledTimes(1);
  });

  it('coalesces racing release, Escape, cancellation, and destruction into one settle', async () => {
    const pending = deferred();
    h = makeHarness({
      commitImplementation: async (_label, action, graph) => {
        await pending.promise;
        action(graph);
      },
    });
    h.setTool('shapes', 'line');
    h.handler.onPointerDown(down(10, 10), canvas);
    h.handler.onPointerMove(move(60, 80), canvas);
    h.handler.onPointerMove(move(110, 130), canvas);

    const release = h.handler.onPointerUp(up(110, 130), canvas);
    const escape = h.handler.onEscape(escapeContext(canvas, 110, 130)).task;
    const cancelTask = h.handler.onCancel(
      'window-blur',
      cancel(110, 130),
      canvas,
    );
    h.handler.destroy();
    pending.resolve();
    await Promise.all([release, escape, cancelTask]);

    expect(h.commit).toHaveBeenCalledTimes(1);
    expect(h.amendHistory).toHaveBeenCalledTimes(1);
    expect(h.graph.getAllNodes().size).toBe(1);
    expect(h.presence.getLocalPresence()).toBeNull();
    expect(h.localScene.isEmpty()).toBe(true);
  });

  it('settles an authored node when the handler itself is destroyed', async () => {
    h.handler.onPointerDown(down(10, 10), canvas);
    h.handler.onPointerMove(move(60, 80), canvas);
    h.handler.onPointerMove(move(110, 130), canvas);

    h.handler.destroy();
    await vi.waitFor(() => expect(h.amendHistory).toHaveBeenCalledTimes(1));

    const node = [...h.graph.getAllNodes().values()][0]!;
    expect(node.components.transform).toMatchObject({
      x: 10,
      y: 10,
      width: 100,
      height: 120,
    });
    expect(h.presence.getLocalPresence()).toBeNull();
  });

  it('a rejected Escape commit cleans the ghost and cannot be duplicated by pointerup', async () => {
    const failure = new Error('creation commit rejected');
    h = makeHarness({
      commitImplementation: async () => {
        throw failure;
      },
    });
    h.setTool('shapes', 'line');
    h.handler.onPointerDown(down(10, 10), canvas);
    const thresholdMove = h.handler.onPointerMove(move(60, 80), canvas);

    const resolution = h.handler.onEscape(escapeContext(canvas, 60, 80));
    await expect(resolution.task).rejects.toBe(failure);
    await expect(thresholdMove).rejects.toBe(failure);
    await h.handler.onPointerUp(up(60, 80), canvas);

    expect(h.commit).toHaveBeenCalledTimes(1);
    expect(h.graph.getAllNodes().size).toBe(0);
    expect(h.localScene.isEmpty()).toBe(true);
  });

  it('releases an unstarted projection when authored insertion rejects without a terminal signal', async () => {
    h = makeHarness({
      commitImplementation: async () => {
        throw new Error('creation commit rejected');
      },
    });
    const releaseOwner = vi.spyOn(h.localScene, 'releaseOwner');
    h.handler.onPointerDown(down(10, 10), canvas);
    const thresholdMove = h.handler.onPointerMove(move(60, 80), canvas);
    await expect(thresholdMove).rejects.toThrow('creation commit rejected');

    await vi.waitFor(() => expect(h.commit).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(releaseOwner).toHaveBeenCalledTimes(1));

    expect(h.graph.getAllNodes().size).toBe(0);
  });

  it('pointercancel preserves the authored node at its latest valid geometry', async () => {
    h.setTool('shapes', 'line');
    h.handler.onPointerDown(down(10, 10), canvas);
    h.handler.onPointerMove(move(60, 80), canvas);

    await h.handler.onPointerUp(cancel(60, 80), canvas);

    expect(h.localScene.isEmpty()).toBe(true);
    const node = [...h.graph.getAllNodes().values()][0]!;
    expect(h.graph.getAllNodes().size).toBe(1);
    expect(h.commit).toHaveBeenCalledTimes(1);
    expect(h.amendHistory).toHaveBeenCalledTimes(1);
    expectCanonicalSegment(node, { x: 10, y: 10 }, { x: 60, y: 80 });
    // Settling the node is not finishing the gesture: the tool stays put.
    expect(h.setActiveTool).not.toHaveBeenCalled();
  });

  it('a cancelled text drag settles exactly as Escape does', async () => {
    const h = makeHarness();
    h.setTool('text');
    const canvas = canvasWithRect();

    h.handler.onPointerDown(down(10, 10), canvas);
    h.handler.onPointerMove(move(110, 60), canvas);
    const authored = [...h.graph.getAllNodes().values()][0]!;

    await h.handler.onPointerUp(cancel(110, 60), canvas);

    // The node crossed the threshold, so it is already in the document and
    // stays, and the editor opens on it, exactly as Escape would leave it.
    expect(h.graph.getNode(authored.id)).toBeDefined();
    expect(h.localScene.isEmpty()).toBe(true);
    expect(h.enterEditing).toHaveBeenCalledWith(
      authored.id,
      DEFAULT_TEXT_CREATION_PROPERTIES,
    );
    // Only handing the tool back is withheld: that belongs to finishing a
    // stroke on purpose, and this pointer was taken away.
    expect(h.setActiveTool).not.toHaveBeenCalled();
  });

  it('treats a zoomed-out twitch under the screen threshold as a click', async () => {
    const plain = makeHarness();
    plain.setTool('shapes', 'rect');
    plain.setViewport({ x: 0, y: 0, scale: 0.1 });
    plain.handler.onPointerDown(down(10, 10), canvas);
    await plain.handler.onPointerUp(up(10, 10), canvas);
    const clicked = [...plain.graph.getAllNodes().values()][0]!;

    h.setViewport({ x: 0, y: 0, scale: 0.1 });
    h.handler.onPointerDown(down(10, 10), canvas);
    // 3 screen px: 30 world units at 10%, far past the old one-unit threshold.
    h.handler.onPointerMove(move(13, 10), canvas);
    await h.handler.onPointerUp(up(13, 10), canvas);

    const nodes = [...h.graph.getAllNodes().values()];
    expect(nodes).toHaveLength(1);
    expect(nodes[0]!.components.transform).toMatchObject({
      width: clicked.components.transform.width,
      height: clicked.components.transform.height,
    });
  });

  it('a plain rectangle click commits a centered dynamic box', async () => {
    h.handler.onPointerDown(down(10, 10), canvas);
    await h.handler.onPointerUp(up(10, 10), canvas);

    expect(h.localScene.isEmpty()).toBe(true);
    expect(h.commit).toHaveBeenCalledTimes(1);
    const nodes = [...h.graph.getAllNodes().values()];
    expect(nodes).toHaveLength(1);
    expect(nodes[0]!.components.transform).toMatchObject({
      x: -40,
      y: -40,
      width: 100,
      height: 100,
    });
    expect(h.select).toHaveBeenCalledWith([nodeSceneTarget(nodes[0]!.id)]);
  });
});

describe('CreationHandler: point-to-point (line)', () => {
  it('clicks center a canonical 100-unit line and arrow under different viewport transforms', async () => {
    const h = makeHarness();
    const canvas = canvasWithRect();
    for (const { subTool, viewport, screenPoint, clickedWorldPoint } of [
      {
        subTool: 'line' as const,
        viewport: { x: 13, y: -17, scale: 2 },
        screenPoint: { x: 213.5, y: 64.5 },
        clickedWorldPoint: { x: 100.25, y: 40.75 },
      },
      {
        subTool: 'arrow' as const,
        viewport: { x: 20, y: 30, scale: 0.5 },
        screenPoint: { x: 170.25, y: 110.125 },
        clickedWorldPoint: { x: 300.5, y: 160.25 },
      },
    ]) {
      h.setTool('shapes', subTool);
      h.setViewport(viewport);

      h.handler.onPointerDown(down(screenPoint.x, screenPoint.y), canvas);
      await h.handler.onPointerUp(up(screenPoint.x, screenPoint.y), canvas);

      expect(h.commit).toHaveBeenCalledTimes(1);
      expect(h.commit).toHaveBeenCalledWith(
        `Create ${subTool}`,
        expect.any(Function),
      );
      const nodes = [...h.graph.getAllNodes().values()];
      expect(nodes).toHaveLength(1);
      const node = nodes[0]!;
      expect(node.type).toBe(subTool);

      expectCanonicalSegment(
        node,
        { x: clickedWorldPoint.x - 50, y: clickedWorldPoint.y },
        { x: clickedWorldPoint.x + 50, y: clickedWorldPoint.y },
      );
      expect(Number.isInteger(node.components.transform.x)).toBe(false);
      expect(Number.isInteger(node.components.transform.y)).toBe(false);
      expect(node.components.strokes?.strokes[0]?.weight).toEqual(
        uniformValue(1),
      );

      expect(h.select).toHaveBeenCalledTimes(1);
      expect(h.select).toHaveBeenCalledWith([nodeSceneTarget(node.id)]);
      expect(h.setActiveTool).toHaveBeenCalledTimes(1);
      expect(h.setActiveTool).toHaveBeenCalledWith('move');
      expect(h.localScene.isEmpty()).toBe(true);
      clearSettledCreation(h, node.id);
    }
  });

  it('keeps one authored line or arrow through preview, final geometry and history amendment', async () => {
    const h = makeHarness();
    const canvas = canvasWithRect();
    for (const { subTool, start, end } of [
      {
        name: 'vertical line',
        subTool: 'line' as const,
        start: { x: 10, y: 10 },
        end: { x: 10, y: 70 },
      },
      {
        name: 'diagonal line',
        subTool: 'line' as const,
        start: { x: 10, y: 10 },
        end: { x: 50, y: 30 },
      },
      {
        name: 'reverse-direction arrow',
        subTool: 'arrow' as const,
        start: { x: 80, y: 70 },
        end: { x: 20, y: 10 },
      },
    ]) {
      h.setTool('shapes', subTool);

      h.handler.onPointerDown(down(start.x, start.y), canvas);
      h.handler.onPointerMove(move(end.x, end.y), canvas);

      expect(h.graph.getAllNodes().size).toBe(1);
      expect(h.commit).toHaveBeenCalledTimes(1);
      const node = [...h.graph.getAllNodes().values()][0]!;
      expect(node.type).toBe(subTool);
      expectCanonicalSegment(node, start, end);
      expect(h.select).toHaveBeenLastCalledWith([nodeSceneTarget(node.id)]);
      expect(h.localScene.isEmpty()).toBe(true);

      const laterEnd = { x: end.x + 30, y: end.y + 20 };
      h.handler.onPointerMove(move(laterEnd.x, laterEnd.y), canvas);

      expect(h.commit).toHaveBeenCalledTimes(1);
      expect(h.commitEphemeral).not.toHaveBeenCalled();
      expectCanonicalSegment(h.graph.getNode(node.id)!, start, end);
      const effective = h.presence.getLocalPresence()?.overrides.get(node.id);
      expect(effective?.points?.points).toEqual(
        canonicalLinearSegment(start, laterEnd).points,
      );
      expect(effective?.transform).toMatchObject(
        canonicalLinearSegment(start, laterEnd).transform,
      );

      await h.handler.onPointerUp(up(laterEnd.x, laterEnd.y), canvas);

      expect(h.commit).toHaveBeenCalledTimes(1);
      expect(h.commitEphemeral).not.toHaveBeenCalled();
      expect(h.amendHistory).toHaveBeenCalledTimes(1);
      const nodes = [...h.graph.getAllNodes().values()];
      expect(nodes).toHaveLength(1);
      expectCanonicalSegment(nodes[0]!, start, laterEnd);
      if (subTool === 'arrow') {
        expect(nodes[0]!.components.endpoints).toEqual({
          start: 'none',
          end: 'arrow',
        });
      }
      expect(h.setActiveTool).toHaveBeenCalledWith('move');
      expect(h.localScene.isEmpty()).toBe(true);
      clearSettledCreation(h, node.id);
    }
  });
});

describe('CreationHandler: text tool', () => {
  it('creates clicked text through the interaction-scoped node factory', async () => {
    const nodeFactory = vi.fn<typeof createNode>((type, init, options = {}) =>
      createNode(type, init, options),
    );
    const h = makeHarness({ nodeFactory });
    h.setTool('text');
    const canvas = canvasWithRect();

    h.handler.onPointerDown(down(70, 45), canvas);
    await h.handler.onPointerUp(up(70, 45), canvas);

    expect(nodeFactory).toHaveBeenCalledTimes(1);
    expect(nodeFactory.mock.calls[0]?.[0]).toBe('text');
    expect(nodeFactory.mock.calls[0]?.[2]?.creationProperties).toEqual(
      DEFAULT_TEXT_CREATION_PROPERTIES,
    );
  });

  it('a click on existing text enters it at the clicked point and returns to Move', async () => {
    const h = makeHarness();
    h.setTool('text');
    const existing = h.seedText();
    const canvas = canvasWithRect();

    h.handler.onPointerDown(down(70, 45), canvas);
    await h.handler.onPointerUp(up(70, 45), canvas);

    expect(h.graph.getAllNodes().size).toBe(1);
    expect(h.commit).not.toHaveBeenCalled();
    expect(h.select).toHaveBeenCalledWith([nodeSceneTarget(existing.id)]);
    expect(h.setActiveTool).toHaveBeenCalledWith('move');
    expect(h.enterEditing).toHaveBeenCalledWith(existing.id, undefined, {
      kind: 'screen-point',
      x: 70,
      y: 45,
    });
  });

  /**
   * Entering existing text is gated ON the block: the grab resolver's small
   * accessibility halo must not turn an empty-canvas creation click into
   * editing. The gate and the grab therefore have to describe the SAME block,
   * and once the grab learned to turn, a gate that stayed upright would enter
   * text that is not under the pointer and refuse text that is.
   *
   * 160 × 60 at (20, 20) turned 45° is drawn at (64.64, -27.78) (177.78, 85.36)
   * (135.36, 127.78) (22.22, 14.64); its upright rectangle is (20, 20)–(180, 80).
   */
  it('enters a turned text block where it is drawn, not in the upright rectangle beside it', async () => {
    const onBlockOutsideUprightBox = { x: 40, y: 10 };
    const inUprightBoxOffBlock = { x: 175, y: 25 };

    const entering = makeHarness();
    entering.setTool('text');
    const turned = entering.seedText(45);
    entering.handler.onPointerDown(
      down(onBlockOutsideUprightBox.x, onBlockOutsideUprightBox.y),
      canvasWithRect(),
    );
    await entering.handler.onPointerUp(
      up(onBlockOutsideUprightBox.x, onBlockOutsideUprightBox.y),
      canvasWithRect(),
    );
    expect(entering.graph.getAllNodes().size).toBe(1);
    expect(entering.enterEditing).toHaveBeenCalledWith(
      turned.id,
      undefined,
      expect.objectContaining({ kind: 'screen-point' }),
    );

    const creating = makeHarness();
    creating.setTool('text');
    creating.seedText(45);
    creating.handler.onPointerDown(
      down(inUprightBoxOffBlock.x, inUprightBoxOffBlock.y),
      canvasWithRect(),
    );
    await creating.handler.onPointerUp(
      up(inUprightBoxOffBlock.x, inUprightBoxOffBlock.y),
      canvasWithRect(),
    );
    // Nothing is drawn there, so this is an ordinary empty-canvas text create.
    expect(creating.graph.getAllNodes().size).toBe(2);
    expect(creating.enterEditing).not.toHaveBeenCalledWith(
      'existing-text',
      undefined,
      expect.anything(),
    );
  });

  it('a drag beginning on existing text still creates a new fixed text frame', async () => {
    const h = makeHarness();
    h.setTool('text');
    h.seedText();
    const canvas = canvasWithRect();

    h.handler.onPointerDown(down(70, 45), canvas);
    h.handler.onPointerMove(move(220, 145), canvas);
    await h.handler.onPointerUp(up(220, 145), canvas);

    expect(h.graph.getAllNodes().size).toBe(2);
    const created = [...h.graph.getAllNodes().values()].find(
      (node) => node.id !== 'existing-text',
    );
    expect(created?.components.text?.autoResize).toBe('fixed');
    expect(h.enterEditing).toHaveBeenCalledWith(
      created?.id,
      DEFAULT_TEXT_CREATION_PROPERTIES,
    );
  });

  it('drag-create commits a fixed-size text node and enters editing', async () => {
    const h = makeHarness();
    h.setTool('text');
    const canvas = canvasWithRect();

    h.handler.onPointerDown(down(10, 10), canvas);
    h.handler.onPointerMove(move(60, 80), canvas);
    const authored = [...h.graph.getAllNodes().values()];
    expect(authored).toHaveLength(1);
    expect(authored[0]!.type).toBe('text');
    expect(authored[0]!.components.transform).toMatchObject({
      x: 10,
      y: 10,
      width: 50,
      height: 70,
    });
    expect(h.select).toHaveBeenLastCalledWith([
      nodeSceneTarget(authored[0]!.id),
    ]);

    h.handler.onPointerMove(move(110, 60), canvas);
    expect(h.graph.getAllNodes().size).toBe(1);
    await h.handler.onPointerUp(up(110, 60), canvas);

    const nodes = [...h.graph.getAllNodes().values()];
    expect(nodes).toHaveLength(1);
    const text = nodes[0]!;
    expect(text.type).toBe('text');
    expect(text.components.text!.autoResize).toBe('fixed');
    expect(text.components.transform).toMatchObject({
      x: 10,
      y: 10,
      width: 100,
      height: 50,
    });
    expect(h.enterEditing).toHaveBeenCalledWith(
      text.id,
      DEFAULT_TEXT_CREATION_PROPERTIES,
    );
    expect(h.localScene.isEmpty()).toBe(true);
  });

  it('samples one snapshot at pointer-down and reuses it for the click node and editor handoff', async () => {
    const h = makeHarness();
    h.setTool('text');
    const canvas = canvasWithRect();
    const sampledProperties: TextCreationProperties = {
      fontFamily: 'Roboto',
      fontWeight: 700,
      fontSize: 30,
      lineHeight: { unit: 'px', value: 24 },
      letterSpacing: { unit: 'percent', value: 5 },
      horizontalAlignment: 'right',
      verticalAlignment: 'bottom',
    };
    h.setTextCreationProperties(sampledProperties);

    h.handler.onPointerDown(down(40, 40), canvas);
    expect(h.getCreationProperties).toHaveBeenCalledTimes(1);
    expect(h.getCreationProperties).toHaveBeenCalledWith('text');
    h.setTextCreationProperties(DEFAULT_TEXT_CREATION_PROPERTIES);
    await h.handler.onPointerUp(up(40, 40), canvas);

    // Never staged a ghost (no drag), but committed a discrete text node.
    expect(h.localScene.isEmpty()).toBe(true);
    expect(h.commit).toHaveBeenCalledTimes(1);
    const nodes = [...h.graph.getAllNodes().values()];
    expect(nodes).toHaveLength(1);
    const text = nodes[0]!;
    expect(text.type).toBe('text');
    expect(text.components.text!.autoResize).toBe('auto-both');
    expect(text.components.text!.verticalAlign).toBe('bottom');
    expect(text.components.transform).toMatchObject({
      x: 40,
      y: 40,
      width: 0,
      height: 24,
    });
    expect(textFragmentToPmJson(text.components.text!.doc)).toMatchObject({
      content: [{ attrs: { textAlign: 'right' } }],
    });
    expect(h.getCreationProperties).toHaveBeenCalledTimes(1);
    expect(h.enterEditing).toHaveBeenCalledWith(text.id, sampledProperties);
  });

  it('ceils the baseline click seed so its integer box cannot clip the line', async () => {
    const h = makeHarness();
    h.setTool('text');
    const canvas = canvasWithRect();

    h.handler.onPointerDown(down(40, 40), canvas);
    await h.handler.onPointerUp(up(40, 40), canvas);

    const text = [...h.graph.getAllNodes().values()][0]!;
    expect(text.components.transform).toMatchObject({
      x: 40,
      y: 40,
      width: 0,
      height: 20,
    });
  });

  it('reuses the pointer-down snapshot for authored drag, final node, and editor handoff', async () => {
    const h = makeHarness();
    h.setTool('text');
    const canvas = canvasWithRect();
    const sampledProperties: TextCreationProperties = {
      ...DEFAULT_TEXT_CREATION_PROPERTIES,
      fontSize: 30,
      horizontalAlignment: 'right',
      verticalAlignment: 'bottom',
    };
    h.setTextCreationProperties(sampledProperties);

    h.handler.onPointerDown(down(10, 10), canvas);
    h.setTextCreationProperties(DEFAULT_TEXT_CREATION_PROPERTIES);
    h.handler.onPointerMove(move(110, 60), canvas);

    const authored = [...h.graph.getAllNodes().values()][0]!;
    expect(authored.components.text?.verticalAlign).toBe('bottom');
    expect(textFragmentToPmJson(authored.components.text!.doc)).toMatchObject({
      content: [{ attrs: { textAlign: 'right' } }],
    });

    await h.handler.onPointerUp(up(110, 60), canvas);

    const text = h.graph.getNode(authored.id)!;
    expect(text.components.text?.autoResize).toBe('fixed');
    expect(text.components.text?.verticalAlign).toBe('bottom');
    expect(h.getCreationProperties).toHaveBeenCalledTimes(1);
    expect(h.enterEditing).toHaveBeenCalledWith(text.id, sampledProperties);
  });

  it('settling an earlier click commit does not tear down a newer drag gesture', async () => {
    const firstCommit = deferred();
    let commitCount = 0;
    const h = makeHarness({
      commitImplementation: async (_label, action, graph) => {
        commitCount += 1;
        if (commitCount === 1) await firstCommit.promise;
        action(graph);
      },
    });
    h.setTool('text');
    const canvas = canvasWithRect();

    h.handler.onPointerDown(down(40, 40), canvas);
    const firstRelease = h.handler.onPointerUp(up(40, 40), canvas);
    expect(h.commit).toHaveBeenCalledTimes(1);

    h.handler.onPointerDown(down(10, 10), canvas);
    h.handler.onPointerMove(move(110, 60), canvas);
    const newerNodeId = [...h.graph.getAllNodes().keys()][0]!;

    firstCommit.resolve();
    await firstRelease;

    expect(h.select).toHaveBeenCalledTimes(1);
    expect(h.select).toHaveBeenCalledWith([nodeSceneTarget(newerNodeId)]);
    expect(h.setActiveTool).not.toHaveBeenCalled();
    expect(h.enterEditing).not.toHaveBeenCalled();
    h.handler.onPointerMove(move(130, 80), canvas);
    expect(
      h.presence.getLocalPresence()?.overrides.get(newerNodeId)?.transform,
    ).toMatchObject({ x: 10, y: 10, width: 120, height: 70 });

    await h.handler.onPointerUp(up(130, 80), canvas);

    expect(h.commit).toHaveBeenCalledTimes(2);
    expect(h.graph.getAllNodes().size).toBe(2);
    expect(h.localScene.isEmpty()).toBe(true);
    expect(h.select).toHaveBeenCalledTimes(1);
    expect(h.select).toHaveBeenCalledWith([nodeSceneTarget(newerNodeId)]);
    expect(h.setActiveTool).toHaveBeenCalledTimes(1);
    expect(h.setActiveTool).toHaveBeenCalledWith('move');
    expect(h.enterEditing).toHaveBeenCalledTimes(1);
    expect(h.enterEditing).toHaveBeenCalledWith(
      newerNodeId,
      DEFAULT_TEXT_CREATION_PROPERTIES,
    );
  });

  it('a rejected click commit cleans tracker state before the next gesture', async () => {
    const failure = new Error('text commit rejected');
    let commitCount = 0;
    const h = makeHarness({
      commitImplementation: async (_label, action, graph) => {
        commitCount += 1;
        if (commitCount === 1) throw failure;
        action(graph);
      },
    });
    h.setTool('text');
    const canvas = canvasWithRect();

    h.handler.onPointerDown(down(40, 40), canvas);
    await expect(h.handler.onPointerUp(up(40, 40), canvas)).rejects.toBe(
      failure,
    );

    expect(h.commit).toHaveBeenCalledTimes(1);
    h.handler.onPointerMove(move(100, 100), canvas);
    expect(h.localScene.isEmpty()).toBe(true);

    h.handler.onPointerDown(down(10, 10), canvas);
    h.handler.onPointerMove(move(110, 60), canvas);
    await h.handler.onPointerUp(up(110, 60), canvas);

    expect(h.commit).toHaveBeenCalledTimes(2);
    expect(h.graph.getAllNodes().size).toBe(1);
    expect(h.localScene.isEmpty()).toBe(true);
  });
});

describe('CreationHandler: shape click creation', () => {
  it('settles a current-only Hug parent inside the discrete create receipt', async () => {
    const h = makeHarness();
    const parent = {
      ...createNode('frame', {
        transform: {
          x: 250,
          y: 200,
          width: 300,
          height: 200,
          rotation: 0,
        },
        children: {
          clipContent: false,
          flexLayout: {
            mode: 'flex',
            direction: 'horizontal',
            sizing: { horizontal: 'hug', vertical: 'hug' },
            alignment: { horizontal: 'start', vertical: 'start' },
            distribution: { mode: 'packed', gap: 0 },
            wrap: false,
            counterAxis: { mode: 'auto' },
            stacking: 'last-on-top',
            padding: { top: 10, right: 10, bottom: 10, left: 10 },
            strokesIncludedInLayout: true,
          },
        },
      }),
      id: 'current-only-parent',
    };
    h.graph.addNode(parent);
    h.setTool('shapes', 'rect');
    const canvas = canvasWithRect();

    h.handler.onPointerDown(down(400, 300), canvas);
    await h.handler.onPointerUp(up(400, 300), canvas);

    const created = h.graph
      .getChildren(parent.id)
      .find((node) => node.id !== parent.id);
    expect(created).toBeDefined();
    expect(h.commit).toHaveBeenCalledTimes(1);
    expect(h.graph.getNode(parent.id)?.components.transform).toMatchObject({
      width: 120,
      height: 120,
    });
  });

  it('click-creates each viewport container without capturing its overlapping sibling', async () => {
    const h = makeHarness();
    const canvas = canvasWithRect();
    for (const [type, subTool] of [
      ['frame', undefined],
      ['section', 'section'],
    ] as const) {
      const sibling = {
        ...createNode('rect', {
          transform: {
            x: 390,
            y: 290,
            width: 20,
            height: 20,
            rotation: 0,
          },
        }),
        id: 'overlapping-sibling',
      };
      h.graph.addNode(sibling);
      h.setTool('frame', subTool);

      h.handler.onPointerDown(down(400, 300), canvas);
      await h.handler.onPointerUp(up(400, 300), canvas);

      const created = [...h.graph.getAllNodes().values()].find(
        (node) => node.id !== sibling.id,
      )!;
      expect(created.type).toBe(type);
      expect(created.parentId).toBeNull();
      expect(h.graph.getNode(sibling.id)?.parentId).toBeNull();
      expect(h.graph.getChildren(created.id)).toEqual([]);
      clearSettledCreation(h, created.id);
      h.graph.removeNode(sibling.id);
    }
  });

  it('keeps click placement discrete independently of the drag interaction config', async () => {
    const nodeFactory: typeof createNode = (type, init, options = {}) =>
      type === 'rect'
        ? createNode('section', init)
        : createNode(type, init, options);
    const h = makeHarness({ nodeFactory });
    const sibling = {
      ...createNode('rect', {
        transform: {
          x: 390,
          y: 290,
          width: 20,
          height: 20,
          rotation: 0,
        },
      }),
      id: 'overlapping-sibling',
    };
    h.graph.addNode(sibling);
    h.setTool('shapes', 'rect');
    const canvas = canvasWithRect();

    h.handler.onPointerDown(down(400, 300), canvas);
    await h.handler.onPointerUp(up(400, 300), canvas);

    const created = [...h.graph.getAllNodes().values()].find(
      (node) => node.id !== sibling.id,
    )!;
    expect(created.type).toBe('section');
    expect(h.graph.getNode(sibling.id)?.parentId).toBeNull();
    expect(h.graph.getChildren(created.id)).toEqual([]);
  });

  it('click-creates a frame at the exact sampled remembered size', async () => {
    const h = makeHarness();
    h.setTool('frame');
    h.setViewport({ x: 0, y: 0, scale: 8 });
    h.setFrameCreationProperties({ width: 240, height: 160 });
    const canvas = canvasWithRect();

    h.handler.onPointerDown(down(3200, 2400), canvas);
    await h.handler.onPointerUp(up(3200, 2400), canvas);

    const frame = [...h.graph.getAllNodes().values()][0]!;
    expect(frame.components.transform).toMatchObject({
      x: 280,
      y: 220,
      width: 240,
      height: 160,
    });
  });

  it('canonicalizes fractional remembered size before centering the persisted frame', async () => {
    const remembered = { width: 240.5, height: 160.25 };
    expect(
      resolveViewportBoxClickSize(
        1000,
        8,
        { kind: 'creation-properties' },
        remembered,
      ),
    ).toEqual({ width: 240.5, height: 160.25 });

    const h = makeHarness();
    h.setTool('frame');
    h.setFrameCreationProperties(remembered);
    const canvas = canvasWithRect();
    const clickedWorldPoint = { x: 400, y: 300 };

    h.handler.onPointerDown(
      down(clickedWorldPoint.x, clickedWorldPoint.y),
      canvas,
    );
    await h.handler.onPointerUp(
      up(clickedWorldPoint.x, clickedWorldPoint.y),
      canvas,
    );

    const frame = [...h.graph.getAllNodes().values()][0]!;
    expect(frame.components.transform).toMatchObject({
      x: 279.5,
      y: 220,
      width: 241,
      height: 160,
    });
    expect({
      x: frame.components.transform.x + frame.components.transform.width / 2,
      y: frame.components.transform.y + frame.components.transform.height / 2,
    }).toEqual(clickedWorldPoint);
  });

  it('owns the frame property snapshot captured at pointer-down', async () => {
    const h = makeHarness();
    h.setTool('frame');
    const source = { width: 240, height: 160 };
    h.setFrameCreationProperties(source);
    const canvas = canvasWithRect();

    h.handler.onPointerDown(down(400, 300), canvas);
    source.width = 320;
    source.height = 180;
    await h.handler.onPointerUp(up(400, 300), canvas);

    const frame = [...h.graph.getAllNodes().values()][0]!;
    expect(frame.components.transform).toMatchObject({
      x: 280,
      y: 220,
      width: 240,
      height: 160,
    });
  });

  it('drag-creates a frame at the pointer-sized bounds despite remembered size', async () => {
    const h = makeHarness();
    h.setTool('frame');
    h.setFrameCreationProperties({ width: 240, height: 160 });
    const canvas = canvasWithRect();

    h.handler.onPointerDown(down(10, 10), canvas);
    h.handler.onPointerMove(move(90, 70), canvas);
    await h.handler.onPointerUp(up(90, 70), canvas);

    const frame = [...h.graph.getAllNodes().values()][0]!;
    expect(frame.components.transform).toMatchObject({
      x: 10,
      y: 10,
      width: 80,
      height: 60,
    });
  });

  it('clamps and rounds viewport click sizes and centers the authored section', async () => {
    const maxSize = { width: 500, height: 300 };
    expect(calculateViewportBoxClickSize(1000, 1, maxSize)).toEqual({
      width: 500,
      height: 300,
    });
    expect(calculateViewportBoxClickSize(1003, 2, maxSize)).toEqual({
      width: 251,
      height: 251,
    });
    expect(calculateViewportBoxClickSize(1, 1, maxSize)).toEqual({
      width: 4,
      height: 4,
    });

    const widthSpy = vi
      .spyOn(window, 'innerWidth', 'get')
      .mockReturnValue(1200);
    const heightSpy = vi
      .spyOn(window, 'innerHeight', 'get')
      .mockReturnValue(1000);
    try {
      const h = makeHarness();
      h.setTool('frame', 'section');
      h.setViewport({ x: 0, y: 0, scale: 1 });
      const canvas = canvasWithRect();
      const clickedWorldPoint = { x: 400, y: 300 };

      h.handler.onPointerDown(
        down(clickedWorldPoint.x, clickedWorldPoint.y),
        canvas,
      );
      await h.handler.onPointerUp(
        up(clickedWorldPoint.x, clickedWorldPoint.y),
        canvas,
      );

      const nodes = [...h.graph.getAllNodes().values()];
      expect(nodes).toHaveLength(1);
      const transform = nodes[0]!.components.transform;
      expect(transform).toMatchObject({
        x: 150,
        y: 50,
        width: 500,
        height: 500,
      });
      expect({
        x: transform.x + transform.width / 2,
        y: transform.y + transform.height / 2,
      }).toEqual(clickedWorldPoint);
    } finally {
      widthSpy.mockRestore();
      heightSpy.mockRestore();
    }
  });

  it('preserves the fractional world position needed to center the node on the click', async () => {
    const h = makeHarness();
    h.setTool('shapes', 'rect');
    h.setViewport({ x: 0, y: 0, scale: 8 });
    const canvas = canvasWithRect();

    h.handler.onPointerDown(down(101, 113), canvas);
    await h.handler.onPointerUp(up(101, 113), canvas);

    const nodes = [...h.graph.getAllNodes().values()];
    expect(nodes).toHaveLength(1);
    expect(nodes[0]!.components.transform).toMatchObject({
      x: -11.375,
      y: -9.875,
      width: 48,
      height: 48,
    });
  });
});

it('draws a triangle and a five-point star with their exact default radial properties', async () => {
  const h = makeHarness();
  const canvas = canvasWithRect();
  for (const [type, radialShape] of [
    ['polygon', { pointCount: 3 }],
    ['star', { pointCount: 5, innerRatio: 0.382 }],
  ] as const) {
    h.setTool('shapes', type);
    h.handler.onPointerDown(down(10, 10), canvas);
    await h.handler.onPointerMove(move(60, 80), canvas);
    const authored = [...h.graph.getAllNodes().values()];
    expect(authored, type).toHaveLength(1);
    const node = authored[0]!;
    expect(node.type).toBe(type);
    expect(node.components.transform).toMatchObject({
      x: 10,
      y: 10,
      width: 50,
      height: 70,
    });
    expect(h.select).toHaveBeenLastCalledWith([nodeSceneTarget(node.id)]);
    await h.handler.onPointerMove(move(90, 70), canvas);
    expect(h.graph.getNode(node.id)?.type).toBe(type);
    await h.handler.onPointerUp(up(90, 70), canvas);

    expect(h.commit).toHaveBeenCalledExactlyOnceWith(
      `Create ${type}`,
      expect.any(Function),
    );
    const committed = h.graph.getNode(node.id);
    expect(h.graph.getAllNodes().size).toBe(1);
    expect(committed?.type).toBe(type);
    expect(committed?.components.radialShape).toEqual(radialShape);
    expect(committed?.components.transform).toMatchObject({
      x: 10,
      y: 10,
      width: 80,
      height: 60,
    });
    clearSettledCreation(h, node.id);
  }
});

describe('CreationHandler: alignment while drawing', () => {
  it('snaps the growing edges and publishes guides, then settles the same geometry', async () => {
    const h = makeHarness();
    const target = createNode('rect', {
      transform: { x: 100, y: 100, width: 100, height: 100, rotation: 0 },
    });
    h.graph.addNode(target);
    const canvas = canvasWithRect();

    h.handler.onPointerDown(down(10, 10), canvas);
    await h.handler.onPointerMove(move(197, 98), canvas);
    const created = [...h.graph.getAllNodes().values()].find(
      (node) => node.id !== target.id,
    )!;
    expect(
      h.presence.getLocalPresence()?.overrides.get(created.id)?.transform,
    ).toMatchObject({
      x: 10,
      y: 10,
      width: 190,
      height: 90,
    });
    expect(h.snapGuideStore.getGuides()).toMatchObject(
      expect.arrayContaining([
        expect.objectContaining({ axis: 'x', value: 200, sourceId: target.id }),
        expect.objectContaining({ axis: 'y', value: 100, sourceId: target.id }),
      ]),
    );

    await h.handler.onPointerUp(up(197, 98), canvas);
    expect(h.graph.getNode(created.id)?.components.transform).toMatchObject({
      x: 10,
      y: 10,
      width: 190,
      height: 90,
    });
    expect(h.snapGuideStore.getGuides()).toMatchObject([]);
  });

  it('keeps the guide when the snapped edge sits on a half pixel the write rounds', async () => {
    // The growing edge snaps onto an odd-width target's centre (150.5); the
    // size is written in whole pixels, so the edge ends half a pixel off it.
    const h = makeHarness();
    const target = createNode('rect', {
      transform: { x: 100, y: 300, width: 101, height: 100, rotation: 0 },
    });
    h.graph.addNode(target);
    const canvas = canvasWithRect();

    h.handler.onPointerDown(down(10, 10), canvas);
    await h.handler.onPointerMove(move(150.2, 98), canvas);
    const created = [...h.graph.getAllNodes().values()].find(
      (node) => node.id !== target.id,
    )!;
    const width = h.presence.getLocalPresence()?.overrides.get(created.id)
      ?.transform?.width;
    expect(Number.isInteger(width)).toBe(true);
    expect(h.snapGuideStore.getGuides()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          axis: 'x',
          value: 150.5,
          sourceId: target.id,
        }),
      ]),
    );
    await h.handler.onPointerUp(up(150.2, 98), canvas);
  });
});

describe('CreationHandler: drawing alignment boundaries', () => {
  function setup() {
    const h = makeHarness();
    const target = createNode('rect', {
      transform: { x: 100, y: 100, width: 100, height: 100, rotation: 0 },
    });
    h.graph.addNode(target);
    return { ...h, target, canvas: canvasWithRect() };
  }

  it('aligns ellipse, polygon, star, frame and text to the same authored rectangle', async () => {
    const h = setup();
    for (const [tool, subTool] of [
      ['shapes', 'ellipse'],
      ['shapes', 'polygon'],
      ['shapes', 'star'],
      ['frame', ''],
      ['text', ''],
    ] as const) {
      h.setTool(tool, subTool);
      h.handler.onPointerDown(down(10, 10), h.canvas);
      await h.handler.onPointerMove(move(197, 98), h.canvas);
      await h.handler.onPointerUp(up(197, 98), h.canvas);
      const created = [...h.graph.getAllNodes().values()].find(
        (node) => node.id !== h.target.id,
      )!;
      expect(created.components.transform).toMatchObject({
        x: 10,
        y: 10,
        width: 190,
        height: 90,
      });
      clearSettledCreation(h, created.id);
    }
  });

  it('aligns the moving corner when drawing upwards and leftwards', async () => {
    const h = setup();
    h.handler.onPointerDown(down(300, 300), h.canvas);
    await h.handler.onPointerMove(move(102, 103), h.canvas);
    await h.handler.onPointerUp(up(102, 103), h.canvas);
    const created = [...h.graph.getAllNodes().values()].find(
      (node) => node.id !== h.target.id,
    )!;
    expect(created.components.transform).toMatchObject({
      x: 100,
      y: 100,
      width: 200,
      height: 200,
    });
  });

  it('snaps line and arrow endpoints rather than rotated boxes', async () => {
    const h = setup();
    for (const subTool of ['line', 'arrow']) {
      h.setTool('shapes', subTool);
      h.handler.onPointerDown(down(10, 10), h.canvas);
      await h.handler.onPointerMove(move(197, 98), h.canvas);
      await h.handler.onPointerUp(up(197, 98), h.canvas);
      const created = [...h.graph.getAllNodes().values()].find(
        (node) => node.id !== h.target.id,
      )!;
      const point = created.components.points!.points[1]!;
      const end = mapAffinePoint(nodeLocalAffine(created), {
        x: point[0],
        y: point[1],
      });
      expect(end.x).toBeCloseTo(200, 10);
      expect(end.y).toBeCloseTo(100, 10);
      clearSettledCreation(h, created.id);
    }
  });

  it('settles both stationary Control release and held bypass without retaining keyboard listeners', async () => {
    const h = setup();
    for (const bypass of [true, false]) {
      h.handler.onPointerDown(down(10, 10), h.canvas);
      await h.handler.onPointerMove(move(197, 98), h.canvas);
      h.emitKey('keydown', true);
      const created = [...h.graph.getAllNodes().values()].find(
        (n) => n.id !== h.target.id,
      )!;
      expect(h.snapGuideStore.getGuides()).toEqual([]);
      expect(
        h.presence.getLocalPresence()?.overrides.get(created.id)?.transform,
      ).toMatchObject({ width: 187, height: 88 });
      if (!bypass) {
        h.emitKey('keyup', false);
        expect(h.snapGuideStore.getGuides()).not.toEqual([]);
      }
      await h.handler.onPointerUp(up(197, 98), h.canvas);
      expect(h.graph.getNode(created.id)?.components.transform).toMatchObject({
        width: bypass ? 187 : 190,
        height: bypass ? 88 : 90,
      });
      expect(h.keydowns.size).toBe(0);
      expect(h.keyups.size).toBe(0);
      clearSettledCreation(h, created.id);
    }
  });

  it.each(['remove', 'move'] as const)(
    'invalidates stationary feedback when a target changes: %s',
    async (change) => {
      const h = setup();
      h.handler.onPointerDown(down(10, 10), h.canvas);
      await h.handler.onPointerMove(move(197, 98), h.canvas);
      expect(h.snapGuideStore.getGuides()).not.toEqual([]);
      if (change === 'remove') h.graph.removeNode(h.target.id);
      else h.graph.updateComponent(h.target.id, 'transform', { x: 400 });
      h.snapGuideStore.update();
      expect(h.snapGuideStore.getGuides()).toEqual([]);
      await h.handler.onPointerUp(up(197, 98), h.canvas);
    },
  );

  it('clears guides and uses raw geometry with Control, then resumes snapping', async () => {
    const h = setup();
    h.handler.onPointerDown(down(10, 10), h.canvas);
    await h.handler.onPointerMove(move(197, 98), h.canvas);
    expect(h.snapGuideStore.getGuides()).not.toEqual([]);
    await h.handler.onPointerMove(
      new PointerEvent('pointermove', {
        clientX: 197,
        clientY: 98,
        ctrlKey: true,
      }),
      h.canvas,
    );
    expect(h.snapGuideStore.getGuides()).toMatchObject([]);
    const created = [...h.graph.getAllNodes().values()].find(
      (node) => node.id !== h.target.id,
    )!;
    expect(
      h.presence.getLocalPresence()?.overrides.get(created.id)?.transform,
    ).toMatchObject({ width: 187, height: 88 });
    await h.handler.onPointerMove(move(197, 98), h.canvas);
    expect(
      h.presence.getLocalPresence()?.overrides.get(created.id)?.transform,
    ).toMatchObject({ width: 190, height: 90 });
    await h.handler.onCancel('lost-capture', up(197, 98), h.canvas);
    expect(h.snapGuideStore.getGuides()).toMatchObject([]);
  });

  it('uses the screen-space threshold at high zoom and never snaps to itself', async () => {
    const h = setup();
    h.setViewport({ x: 0, y: 0, scale: 4 });
    h.handler.onPointerDown(down(40, 40), h.canvas);
    await h.handler.onPointerMove(move(788, 391), h.canvas);
    expect(h.snapGuideStore.getGuides()).toMatchObject([]);
    await h.handler.onPointerMove(move(796, 396), h.canvas);
    expect(h.snapGuideStore.getGuides()).toMatchObject(
      expect.arrayContaining([
        expect.objectContaining({
          axis: 'x',
          value: 200,
          sourceId: h.target.id,
        }),
        expect.objectContaining({
          axis: 'y',
          value: 100,
          sourceId: h.target.id,
        }),
      ]),
    );
    await h.handler.onPointerMove(move(720, 320), h.canvas);
    expect(h.snapGuideStore.getGuides()).toMatchObject([]);
    await h.handler.onPointerUp(up(720, 320), h.canvas);
  });

  it('refreshes targets when a sibling changes during drawing', async () => {
    const h = setup();
    h.handler.onPointerDown(down(10, 10), h.canvas);
    await h.handler.onPointerMove(move(197, 98), h.canvas);
    h.graph.updateComponent(h.target.id, 'transform', { x: 300, y: 300 });
    await h.handler.onPointerMove(move(197, 98), h.canvas);
    expect(h.snapGuideStore.getGuides()).toMatchObject([]);
    await h.handler.onPointerMove(move(397, 298), h.canvas);
    expect(h.snapGuideStore.getGuides()).toMatchObject(
      expect.arrayContaining([
        expect.objectContaining({
          axis: 'x',
          value: 400,
          sourceId: h.target.id,
        }),
        expect.objectContaining({
          axis: 'y',
          value: 300,
          sourceId: h.target.id,
        }),
      ]),
    );
    await h.handler.onPointerUp(up(397, 298), h.canvas);
  });

  it('aligns to a parent frame in world coordinates while committing parent-local coordinates', async () => {
    const h = makeHarness();
    const parent = createNode('frame', {
      transform: { x: 300, y: 200, width: 400, height: 300, rotation: 0 },
    });
    h.graph.addNode(parent);
    reconcileSpatialIndex(
      h.graph,
      h.context.spatialIndex,
      new Set(['__all__']),
    );
    const canvas = canvasWithRect();
    h.handler.onPointerDown(down(350, 250), canvas);
    await h.handler.onPointerMove(move(497, 348), canvas);
    expect(h.snapGuideStore.getGuides()).toMatchObject(
      expect.arrayContaining([
        expect.objectContaining({ axis: 'x', value: 500, sourceId: parent.id }),
        expect.objectContaining({ axis: 'y', value: 350, sourceId: parent.id }),
      ]),
    );
    await h.handler.onPointerUp(up(497, 348), canvas);
    expect(
      h.graph.getChildren(parent.id)[0]?.components.transform,
    ).toMatchObject({
      x: 50,
      y: 50,
      width: 150,
      height: 100,
    });
  });
});

describe('creation start snapping', () => {
  it('qualifies both an outside edge and a corner above the protruding child', () => {
    const h = makeHarness();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 800, height: 500, rotation: 0 },
    });
    h.graph.addNode(frame);
    for (const [startY, expectedY] of [
      [100, 100],
      [3, 0],
    ] as const) {
      const sibling = createNode('rect', {
        transform: { x: -4, y: startY, width: 30, height: 30, rotation: 0 },
      });
      h.graph.addNode(sibling, frame.id);
      expect(
        resolveCreationStart(
          h.context,
          { x: -4, y: startY },
          createNode('rect'),
          false,
        ),
      ).toMatchObject({
        anchor: { x: 0, y: expectedY },
        parentId: frame.id,
        guides: expect.arrayContaining([
          expect.objectContaining({ axis: 'x', value: 0, sourceId: frame.id }),
        ]),
      });
      h.graph.removeNode(sibling.id);
    }
  });

  it('changes parent eligibility at the raw and zoomed start boundaries', async () => {
    const h = makeHarness();
    const canvas = canvasWithRect();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 800, height: 500, rotation: 0 },
    });
    h.graph.addNode(frame);
    for (const [scale, x, y, expectedX, expectedY, child] of [
      [1, -4, -3, 0, 0, true],
      [1, -4, 100, 0, 100, true],
      [1, -6, 100, -6, 100, false],
      [4, -2, 100, 0, 100, true],
      [4, -2.01, 100, -2.01, 100, false],
    ] as const) {
      h.setViewport({ x: 0, y: 0, scale });
      h.handler.onPointerDown(down(x * scale, y * scale), canvas);
      expect(h.snapGuideStore.getGuides()).toEqual([]);
      await h.handler.onPointerMove(move(200 * scale, 150 * scale), canvas);
      const created = [...h.graph.getAllNodes().values()].find(
        (n) => n.id !== frame.id,
      )!;
      expect(created.parentId).toBe(child ? frame.id : null);
      const live = h.presence
        .getLocalPresence()
        ?.overrides.get(created.id)?.transform;
      expect(live?.x).toBeCloseTo(Math.round(expectedX), 8);
      expect(live?.y).toBeCloseTo(expectedY, 8);
      expect(h.commit).toHaveBeenCalledTimes(1);
      await h.handler.onPointerUp(up(200 * scale, 150 * scale), canvas);
      expect(created.components.transform.x).toBeCloseTo(
        Math.round(expectedX),
        8,
      );
      expect(h.snapGuideStore.getGuides()).toEqual([]);
      clearSettledCreation(h, created.id);
    }
  });
  it('does not adopt the same frame while hidden or locked', async () => {
    const h = makeHarness();
    const canvas = canvasWithRect();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 800, height: 500, rotation: 0 },
    });
    h.graph.addNode(frame);
    for (const state of ['hidden', 'locked']) {
      h.graph.updateComponent(frame.id, 'appearance', {
        visible: state !== 'hidden',
        locked: state === 'locked',
      });
      h.handler.onPointerDown(down(-4, 100), canvas);
      await h.handler.onPointerMove(move(200, 150), canvas);
      const created = [...h.graph.getAllNodes().values()].find(
        (n) => n.id !== frame.id,
      )!;
      expect(created.parentId).toBe(null);
      await h.handler.onPointerUp(up(200, 150), canvas);
      clearSettledCreation(h, created.id);
    }
  });
  it('retains anchored guides through reverse drawing and clears on release', async () => {
    const h = makeHarness(),
      canvas = canvasWithRect();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 800, height: 500, rotation: 0 },
    });
    h.graph.addNode(frame);
    h.handler.onPointerDown(down(-4, -3), canvas);
    await h.handler.onPointerMove(move(-100, -80), canvas);
    expect(h.snapGuideStore.getGuides()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ axis: 'x', value: 0 }),
        expect.objectContaining({ axis: 'y', value: 0 }),
      ]),
    );
    await h.handler.onPointerUp(up(-100, -80), canvas);
    expect(h.snapGuideStore.getGuides()).toEqual([]);
  });
});

describe('resolveCreationStart eligibility', () => {
  it('preserves a raw outside anchor before the node write policy rounds it', () => {
    const h = makeHarness();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 800, height: 500, rotation: 0 },
    });
    h.graph.addNode(frame);
    h.setViewport({ x: 0, y: 0, scale: 4 });
    expect(
      resolveCreationStart(
        h.context,
        { x: -2.01, y: 100 },
        createNode('rect'),
        false,
      ),
    ).toMatchObject({ anchor: { x: -2.01, y: 100 }, parentId: null });
  });
  it('preserves root-only insertion and bypass', () => {
    const h = makeHarness();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 800, height: 500, rotation: 0 },
    });
    h.graph.addNode(frame);
    expect(
      resolveCreationStart(
        h.context,
        { x: -4, y: 100 },
        createNode('rect'),
        true,
      ),
    ).toMatchObject({ anchor: { x: -4, y: 100 }, parentId: null, guides: [] });
    expect(
      resolveCreationStart(
        h.context,
        { x: -4, y: 100 },
        createNode('slice'),
        false,
      ).parentId,
    ).toBe(null);
  });
});

describe('CreationHandler: Shift proportions', () => {
  it('keeps rectangles and slices square when Shift is held from pointer down', async () => {
    const h = makeHarness();
    const canvas = canvasWithRect();
    for (const [tool, subTool] of [
      ['shapes', 'rect'],
      ['frame', 'slice'],
    ] as const) {
      h.setTool(tool, subTool);
      h.handler.onPointerDown(down(100, 100, { shiftKey: true }), canvas);
      await h.handler.onPointerMove(move(190, 135, { shiftKey: true }), canvas);
      await h.handler.onPointerUp(up(190, 135), canvas);
      const nodes = [...h.graph.getAllNodes().values()];
      expect(nodes).toHaveLength(1);
      expect(nodes[0]!.components.transform).toMatchObject({
        x: 100,
        y: 100,
        width: 90,
        height: 90,
      });
      expect(h.commit).toHaveBeenCalledTimes(1);
      clearSettledCreation(h, nodes[0]!.id);
    }
  });

  it('keeps the exact anchor in all four draw directions when Shift starts mid-gesture', async () => {
    const h = makeHarness();
    const canvas = canvasWithRect();
    for (const [x, y, left, top] of [
      [190, 135, 100, 100],
      [10, 135, 10, 100],
      [135, 10, 100, 10],
      [65, 10, 10, 10],
    ] as const) {
      h.handler.onPointerDown(down(100, 100), canvas);
      await h.handler.onPointerMove(move(x, y, { shiftKey: true }), canvas);
      await h.handler.onPointerUp(up(x, y), canvas);
      const drawn = [...h.graph.getAllNodes().values()][0]!;
      expect(drawn.components.transform).toMatchObject({
        x: left,
        y: top,
        width: 90,
        height: 90,
      });
      clearSettledCreation(h, drawn.id);
    }
  });
});

describe('CreationHandler: live Shift changes', () => {
  it('updates and releases square proportions without pointer travel', async () => {
    const h = makeHarness();
    const canvas = canvasWithRect();
    h.handler.onPointerDown(down(100, 100), canvas);
    await h.handler.onPointerMove(move(190, 135), canvas);
    const node = [...h.graph.getAllNodes().values()][0]!;
    h.emitKey('keydown', false, { key: 'Shift', shiftKey: true });
    expect(
      h.presence.getLocalPresence()?.overrides.get(node.id)?.transform,
    ).toMatchObject({ width: 90, height: 90 });
    h.emitKey('keyup', false, { key: 'Shift', shiftKey: false });
    expect(
      h.presence.getLocalPresence()?.overrides.get(node.id)?.transform,
    ).toMatchObject({ width: 90, height: 35 });
    await h.handler.onPointerUp(up(190, 135), canvas);
    expect(h.graph.getNode(node.id)?.components.transform).toMatchObject({
      width: 90,
      height: 35,
    });
    expect(h.keydowns.size).toBe(0);
    expect(h.keyups.size).toBe(0);
  });

  it('retains square proportions for a tiny shape at high zoom', async () => {
    const h = makeHarness();
    const canvas = canvasWithRect();
    h.setViewport({ x: 0, y: 0, scale: 10 });
    h.handler.onPointerDown(down(100, 100), canvas);
    await h.handler.onPointerMove(move(118, 100, { shiftKey: true }), canvas);
    await h.handler.onPointerUp(up(118, 100), canvas);
    expect(
      [...h.graph.getAllNodes().values()][0]!.components.transform,
    ).toMatchObject({
      x: 10,
      y: 10,
      width: 2,
      height: 2,
    });
  });
});

describe('CreationHandler: Shift line angles', () => {
  it('chooses the exact Shift line and arrow angles from the same world anchor', async () => {
    const h = makeHarness();
    const canvas = canvasWithRect();
    for (const { type, rawAngle, angle } of [
      { type: 'line', rawAngle: 168, angle: -180 },
      { type: 'arrow', rawAngle: -33, angle: -45 },
    ] as const) {
      const x = 100 + 100 * Math.cos((rawAngle * Math.PI) / 180);
      const y = 100 + 100 * Math.sin((rawAngle * Math.PI) / 180);
      h.setTool('shapes', type);
      h.handler.onPointerDown(down(100, 100), canvas);
      await h.handler.onPointerMove(move(x, y, { shiftKey: true }), canvas);
      await h.handler.onPointerUp(up(x, y), canvas);
      const node = [...h.graph.getAllNodes().values()][0]!;
      expect(node.components.transform.rotation).toBeCloseTo(angle, 10);
      expect(node.components.transform.width).toBeCloseTo(100, 10);
      const points = node.components.points!.points;
      const start = mapAffinePoint(nodeLocalAffine(node), {
        x: points[0]![0],
        y: points[0]![1],
      });
      expect(start.x).toBeCloseTo(100, 10);
      expect(start.y).toBeCloseTo(100, 10);
      clearSettledCreation(h, node.id);
    }
  });

  it('toggles the line angle live without moving the pointer', async () => {
    const h = makeHarness();
    const canvas = canvasWithRect();
    h.setTool('shapes', 'arrow');
    h.handler.onPointerDown(down(100, 100), canvas);
    await h.handler.onPointerMove(move(180, 160), canvas);
    const node = [...h.graph.getAllNodes().values()][0]!;
    h.emitKey('keydown', false, { key: 'Shift', shiftKey: true });
    expect(
      h.presence.getLocalPresence()?.overrides.get(node.id)?.transform
        ?.rotation,
    ).toBeCloseTo(45, 10);
    h.emitKey('keyup', false, { key: 'Shift', shiftKey: false });
    expect(
      h.presence.getLocalPresence()?.overrides.get(node.id)?.transform
        ?.rotation,
    ).toBeCloseTo(36.86989764584402, 10);
    h.emitKey('keydown', false, { key: 'Shift', shiftKey: true });
    await h.handler.onPointerUp(up(180, 160), canvas);
    expect(h.graph.getNode(node.id)?.components.transform.rotation).toBeCloseTo(
      45,
      10,
    );
  });
});

it('reconciles live alignment guides for a rectangle and line on Shift transitions', async () => {
  const h = makeHarness();
  const canvas = canvasWithRect();
  const target = createNode('rect', {
    transform: { x: 100, y: 100, width: 100, height: 100, rotation: 0 },
  });
  h.graph.addNode(target);
  for (const type of ['rect', 'line'] as const) {
    h.setTool('shapes', type);
    h.handler.onPointerDown(down(10, 10), canvas);
    await h.handler.onPointerMove(move(197, 98), canvas);
    expect(
      h.snapGuideStore
        .getGuides()
        .some((g) => g.axis === 'y' && g.value === 100),
    ).toBe(true);
    h.emitKey('keydown', false, { key: 'Shift', shiftKey: true });
    expect(
      h.snapGuideStore
        .getGuides()
        .some((g) => g.axis === 'y' && g.value === 100),
    ).toBe(false);
    h.emitKey('keyup', false, { key: 'Shift', shiftKey: false });
    expect(
      h.snapGuideStore
        .getGuides()
        .some((g) => g.axis === 'y' && g.value === 100),
    ).toBe(true);
    await h.handler.onPointerUp(up(197, 98), canvas);
    const created = [...h.graph.getAllNodes().keys()].filter(
      (id) => id !== target.id,
    );
    expect(created).toHaveLength(1);
    clearSettledCreation(h, ...created);
  }
});

it('keeps Shift line and arrow endpoints in world coordinates through an affine parent', async () => {
  const h = makeHarness();
  const canvas = canvasWithRect();
  const parent = createNode('frame', {
    transform: {
      x: 0,
      y: 0,
      width: 400,
      height: 400,
      rotation: 30,
      skew: 20,
    },
  });
  h.graph.addNode(parent);
  for (const type of ['line', 'arrow'] as const) {
    h.setTool('shapes', type);
    h.handler.onPointerDown(down(200, 200, { ctrlKey: true }), canvas);
    await h.handler.onPointerMove(
      move(280, 260, { ctrlKey: true, shiftKey: true }),
      canvas,
    );
    await h.handler.onPointerUp(up(280, 260), canvas);
    const node = [...h.graph.getAllNodes().values()].find(
      (node) => node.id !== parent.id,
    )!;
    expect(node.parentId).toBe(parent.id);
    const points = node.components.points!.points.map(([x, y]) =>
      mapAffinePoint(nodeWorldAffine(h.graph, node.id), { x, y }),
    );
    expect(points[0]!.x).toBeCloseTo(200, 8);
    expect(points[0]!.y).toBeCloseTo(200, 8);
    expect(points[1]!.x).toBeCloseTo(270.71067811865476, 8);
    expect(points[1]!.y).toBeCloseTo(270.71067811865476, 8);
    clearSettledCreation(h, node.id);
  }
});

it('keeps the Hug parent current throughout drawing a new rect', async () => {
  const h = makeHarness();
  const parent = createNode('frame', {
    transform: { x: 0, y: 0, width: 400, height: 300 },
    children: { clipContent: false, flexLayout: DEFAULT_FLEX_LAYOUT },
  });
  h.graph.addNode(parent);
  const canvas = canvasWithRect();
  const system = new SceneGeometrySystem();
  system.init(h.context);
  const dirty = {
    isEmpty: true,
    nodes: new Set<string>(),
    nodeTouches: new Map(),
    viewport: false,
    selection: false,
    background: false,
    cursor: false,
    editing: false,
    tokens: false,
    presence: false,
  };
  try {
    h.handler.onPointerDown(down(100, 100), canvas);
    await h.handler.onPointerMove(move(140, 130), canvas);
    expect(h.graph.getChildren(parent.id)).toHaveLength(1);
    await h.handler.onPointerMove(move(240, 180), canvas);
    system.update({ ...dirty, isEmpty: false, presence: true });
    const drawn = presenceSceneGraph(
      effectiveSceneGraph(h.graph, h.localScene),
      h.context.worldTransformCache,
      h.presence.getLocalPresence(),
      h.graph,
    );
    const previewSize = drawn.getNode(parent.id)!.components.transform;
    await h.handler.onPointerUp(up(240, 180), canvas);
    expect(h.graph.getNode(parent.id)!.components.transform).toMatchObject({
      width: 160,
      height: 100,
    });
    expect(previewSize).toMatchObject({ width: 160, height: 100 });
  } finally {
    system.destroy();
    h.graph.destroy();
  }
});

it('routes Pen and Pencil separately and retains ownership of an active Pen draft', async () => {
  const h = makeHarness();
  const canvas = canvasWithRect();
  const pen = new PenCreationHandler();
  const pencil = new PencilCreationHandler();
  const layer = new InteractionLayer();
  layer.register(pen);
  layer.register(pencil);
  layer.initAll(h.context);

  try {
    for (const handler of [pen, pencil]) {
      expect(handler.isActiveInMode('draw')).toBe(true);
      expect(handler.isActiveInMode('select')).toBe(true);
      expect(handler.isActiveInMode('pan')).toBe(false);
    }

    h.setTool('move');
    expect(pen.canHandle(down(10, 10), canvas)).toBe(false);
    h.setTool('pen', 'pencil');
    layer.route(down(10, 10), canvas);
    expect(pencil.isInteractionActive()).toBe(true);
    expect(pen.isInteractionActive()).toBe(false);
    layer.route(up(10, 10), canvas);
    await h.context.interactionTasks.awaitCurrentTasks();

    h.setTool('pen', 'pen');
    expect(pencil.canHandle(down(40, 40), canvas)).toBe(false);
    layer.route(down(40, 40), canvas);
    layer.route(up(40, 40), canvas);
    expect(pen.isInteractionActive()).toBe(true);

    h.setTool('move');
    expect(pen.canHandle(down(70, 70), canvas)).toBe(true);
  } finally {
    layer.destroy();
  }
});

describe('input-dismissal creation policy with real tools', () => {
  it('keeps a composer-dismissal click from creating with any supported tool', async () => {
    const h = makeHarness();
    const layer = new InteractionLayer();
    const pen = new PenCreationHandler();
    const pencil = new PencilCreationHandler();
    layer.register(h.handler);
    layer.register(pen);
    layer.register(pencil);
    layer.initAll(h.context);
    const canvas = canvasWithRect();
    try {
      for (const [tool, subTool] of [
        ['shapes', 'rect'],
        ['shapes', 'line'],
        ['frame', ''],
        ['frame', 'section'],
        ['text', ''],
        ['pen', 'pen'],
        ['pen', 'pencil'],
      ] as const) {
        h.setTool(tool, subTool);
        const press = down(10, 10);
        markInputDismissal(press);
        layer.route(press, canvas);
        layer.route(up(10, 10), canvas);
        await h.context.interactionTasks.awaitCurrentTasks();
        expect(h.graph.getAllNodes().size, subTool || tool).toBe(0);
        expect(h.localScene.isEmpty(), subTool || tool).toBe(true);
        expect(pen.isInteractionActive(), subTool || tool).toBe(false);
        expect(pencil.isInteractionActive(), subTool || tool).toBe(false);
        expect(h.setActiveTool, subTool || tool).not.toHaveBeenCalled();
      }
    } finally {
      layer.destroy();
    }
  });

  it('routes the first drag that dismisses the composer to each real creation handler', async () => {
    const h = makeHarness();
    const layer = new InteractionLayer();
    const pencil = new PencilCreationHandler();
    layer.register(h.handler);
    layer.register(pencil);
    layer.initAll(h.context);
    // The router owns a keydown listener for its lifetime, outside each gesture.
    const layerKeydowns = new Set(h.keydowns);
    const layerKeyups = new Set(h.keyups);
    const canvas = canvasWithRect();
    try {
      for (const [tool, subTool] of [
        ['shapes', 'rect'],
        ['frame', ''],
        ['text', ''],
        ['pen', 'pencil'],
      ] as const) {
        h.setTool(tool, subTool);
        const press = down(10, 10);
        markInputDismissal(press);
        layer.route(press, canvas);
        layer.route(move(70, 90, { buttons: 1 }), canvas);
        layer.route(up(70, 90), canvas);
        await h.context.interactionTasks.awaitCurrentTasks();
        const created = [...h.graph.getAllNodes().keys()];
        expect(created, subTool || tool).toHaveLength(1);
        expect(pencil.isInteractionActive()).toBe(false);
        expect(h.keydowns).toEqual(layerKeydowns);
        expect(h.keyups).toEqual(layerKeyups);
        clearSettledCreationState(h, created[0]!);
      }
    } finally {
      layer.destroy();
    }
    expect(h.keydowns.size).toBe(0);
    expect(h.keyups.size).toBe(0);
  });

  it('keeps clicking existing text available while the text tool dismisses the composer', async () => {
    const h = makeHarness();
    h.seedText();
    h.setTool('text');
    const layer = new InteractionLayer();
    layer.register(h.handler);
    layer.initAll(h.context);
    const canvas = canvasWithRect();
    try {
      const press = down(40, 40);
      markInputDismissal(press);
      layer.route(press, canvas);
      layer.route(up(40, 40), canvas);
      await h.context.interactionTasks.awaitCurrentTasks();
      expect(h.graph.getAllNodes().size).toBe(1);
      expect(h.enterEditing).toHaveBeenCalledWith(
        'existing-text',
        undefined,
        expect.anything(),
      );
      expect(h.commit).not.toHaveBeenCalled();
    } finally {
      layer.destroy();
    }
  });
});

it('keeps an existing pen path intact when a click only dismisses the composer', () => {
  const h = makeHarness();
  h.setTool('pen', 'pen');
  const layer = new InteractionLayer();
  const pen = new PenCreationHandler();
  layer.register(pen);
  layer.initAll(h.context);
  const canvas = canvasWithRect();
  try {
    layer.route(down(10, 10), canvas);
    layer.route(up(10, 10), canvas);
    expect(pen.getPenPreviewState()?.vertices).toHaveLength(1);
    const press = down(50, 50);
    markInputDismissal(press);
    layer.route(press, canvas);
    layer.route(up(50, 50), canvas);
    expect(pen.getPenPreviewState()?.vertices).toHaveLength(1);
    layer.route(down(90, 90), canvas);
    layer.route(up(90, 90), canvas);
    expect(pen.getPenPreviewState()?.vertices).toHaveLength(2);
  } finally {
    layer.destroy();
  }
});
