import { isApplePlatformUA } from '@repo/shared';
import { canvasStateFixture } from '../_canvasStateFixture';
import { TransformInteraction } from '../../src/interactions/gestures/TransformInteraction';
import { resolveEditDecision } from '@repo/engine/nodes';
import { mapAffinePoint, transformAffine } from '@repo/engine/geometry';
import {
  resolveAutoLayoutCanvasState,
  resolveSelectedAutoLayoutCanvasState,
} from '../../src/render-core/chrome/autoLayoutCanvasState';
import { targetSelection } from '../_sceneSelection';
import { resolveSceneTarget } from '@repo/engine/scene';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  DEFAULT_FLEX_LAYOUT,
} from '@repo/engine/layout';
import { materializeSceneGeometry } from '../../src/systems/SceneGeometryProjection';
/**
 * SelectionHandler: the shift / Option / shift-drag state machine.
 *
 * Verifies the discrete behaviours wired into SelectionHandler:
 *   - shift-click on a hit node defers the toggle to pointerup, and a no-move
 *     pointerup calls toggleSelect (NOT select).
 *   - shift-click + drag past MIN_DRAG_THRESHOLD on an unselected hit cancels
 *     the toggle and hands off to MarqueeInteraction with the current selection
 *     preserved as the previousSelection snapshot.
 *   - shift-drag on an already-selected node hands off to NodeDragInteraction,
 *     preserving selection and applying the dominant-axis lock.
 *   - shift-click + pointercancel (instead of pointerup) clears the pending
 *     state without firing the toggle.
 *   - Option-click on a hit node behaves as an ordinary click and leaves no
 *     copy behind.
 */
import { describe, it, expect, vi } from 'vitest';
import * as Y from 'yjs';
import {
  createStandaloneSceneGraph,
  createTestSceneGraphsByPage,
} from '@repo/engine/testing';
import {
  buildTextDocFragment,
  createNode,
  textFragmentToPmJson,
} from '@repo/engine/nodes';
import {
  affineBoxCenter,
  WorldTransformCache,
  SpatialIndex,
} from '@repo/engine/geometry';
import {
  EditIntentRejectedError,
  planEditIntents,
  type EditIntent,
} from '@repo/engine/operations';
import {
  componentLayerId,
  LocalScene,
  nodeSceneTarget,
  SceneGraph,
  type ComponentIndexReader,
} from '@repo/engine/scene';
import type { CanvasStateProvider } from '../../src/types';
import type { SharedEngineContext } from '../../src/core/EnginePlugin';
import { SelectionHandler } from '../../src/interactions/handlers/SelectionHandler';
import { AutoLayoutSpacingInteraction } from '../../src/interactions/gestures/AutoLayoutSpacingInteraction';
import { SelectionRotationSession } from '../../src/interactions/SelectionRotationSession';
import { buildSelectionHitGeometry } from '../../src/interactions/helpers/selectionHitGeometry';
import { rotationControlScreenPoint } from '../../src/interactions/helpers/chromeHitTest';
import { resizeCursorValue } from '../../src/interactions/cursors/arrowPairGlyph';
import { rotateCursorForWorldBox } from '../../src/interactions/cursors/rotateCursor';
import { selectionScopeBoxes } from '../../src/rendering/helpers/selectionScopeBoxes';
import { reconcileSpatialIndex } from '../../src/systems/SpatialIndexSystem';
import {
  InteractionLayer,
  type EscapeContext,
  type InteractionCancelReason,
} from '../../src/interactions/InteractionLayer';
import { InteractionTaskScope } from '../../src/interactions/InteractionTaskScope';
import { uniformValue } from '@repo/shared';
import type { NodeDragOrigin } from '../../src/interactions/gestures/NodeDragInteraction/NodeDragOrigin';
import {
  emptyComponentIndex,
  nodeIdsFromTargets,
  nodeSelection,
} from '../_sceneSelection';
import {
  beginInteractionOps,
  drainInteractionOps,
  setInteractionCostRecording,
} from '../../src/interactions/interactionCost';

function makeProvider(
  graph: SceneGraph,
  selectedIds: Set<string>,
  getEditingPathId: () => string | null = () => null,
  undo: Y.UndoManager | null = null,
) {
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of [...listeners]) listener();
  };
  // Production reaches CanvasStateProvider subscribers through
  // attachSceneGraph's synchronous graph.subscribeAll -> scene-store update.
  // Mirror that ordering so interaction commits, remote edits, topology, and
  // undo/redo all exercise SelectionHandler's real continuous observer.
  graph.subscribeAll(notify);
  const commit: CanvasStateProvider['commit'] = vi.fn((_label, fn) => {
    // WorkspaceActionRunner groups synchronous transactions into one undo
    // action via the UndoManager capture window, but it does not batch graph
    // notifications. Mirror both facts: keep the real per-write observer
    // ordering while preserving one fake-provider action in undo history.
    undo?.stopCapturing();
    const captureTimeout = undo?.captureTimeout;
    if (undo) undo.captureTimeout = Number.POSITIVE_INFINITY;
    try {
      fn(graph, createTestSceneGraphsByPage(graph, 'page-1'));
    } finally {
      if (undo && captureTimeout !== undefined) {
        undo.captureTimeout = captureTimeout;
        undo.stopCapturing();
      }
    }
    return Promise.resolve();
  });
  const provider: CanvasStateProvider = canvasStateFixture({
    getScene: () => ({
      nodes: graph.getAllNodes(),
      rootIds: graph.getRootIds(),
    }),
    isEditable: () => true,
    getGraph: () => graph,
    getSelection: () => nodeSelection(selectedIds),
    getActiveTool: () => ({ activeTool: 'move', activeSubTool: 'move' }),
    getTheme: () => ({
      theme: 'light',
      dotColor: 0,
      background: 0,
      selectionColor: 0x0066ff,
      backgroundPattern: 'dots',
      canvasColor: '#fff',
    }),
    getEditingPathId,
    getPages: () => [{ id: 'page-1', name: 'Page 1' }],
    getActivePageId: () => 'page-1',
    addNode: (n, p) => graph.addNode(n, p),
    removeNode: (id) => graph.removeNode(id),
    moveNode: (id, p, i) => graph.moveNode(id, p, i),
    reorderChildren: (p, o) => graph.reorderChildren(p, o),
    updateNode: (id, partial) => graph.updateNode(id, partial),
    updateComponent: (id, k, partial) => graph.updateComponent(id, k, partial),
    updateCollectionItem: (id, c, i, partial) =>
      graph.updateCollectionItem(id, c, i, partial),
    insertCollectionItem: (id, c, item, i) =>
      graph.insertCollectionItem(id, c, item, i),
    removeCollectionItem: (id, c, i) => graph.removeCollectionItem(id, c, i),
    commit,
    commitEditIntents: (label, intents) =>
      commit(label, () => applySemanticNodeEdits(graph, intents)),
    commitEphemeral: (fn) => fn(),
    select: vi.fn((targets) => {
      selectedIds.clear();
      for (const id of nodeIdsFromTargets(targets)) selectedIds.add(id);
      notify();
    }),
    deselect: vi.fn((target) => {
      if (target.kind === 'node') selectedIds.delete(target.nodeId);
      notify();
    }),
    toggleSelect: vi.fn((target) => {
      if (target.kind !== 'node') return;
      if (selectedIds.has(target.nodeId)) selectedIds.delete(target.nodeId);
      else selectedIds.add(target.nodeId);
      notify();
    }),
    clearSelection: vi.fn(() => {
      selectedIds.clear();
      notify();
    }),
    createInstance: vi.fn(() => null),
    getEditingState: () => ({
      nodeId: null,
      cursorPos: 0,
      selectionStart: null,
      selectionEnd: null,
      cursorVisible: true,
    }),
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  });
  return {
    provider,
    subscriberCount: () => listeners.size,
  };
}

/**
 * Renderer tests own no WorkspaceDoc, so their provider applies the Engine's
 * already-planned node writes through the same fake transaction as legacy
 * gesture commits. Planning first keeps rejection and no-op behavior aligned
 * with production instead of teaching the harness individual gestures.
 */
function applySemanticNodeEdits(
  graph: SceneGraph,
  intents: readonly EditIntent[],
): void {
  const result = planEditIntents(
    { pageId: 'page-1', graph, components: emptyComponentIndex },
    intents,
  );
  if (!result.ok) {
    throw new EditIntentRejectedError(result.intent, result.decision);
  }
  for (const plan of result.plans) {
    if (
      plan.write.kind !== 'node-property' &&
      plan.write.kind !== 'node-structure'
    ) {
      throw new Error(
        'SelectionHandler test provider only owns concrete nodes',
      );
    }
    if (plan.property.kind === 'node-field') {
      graph.updateNode(plan.write.nodeId, { name: plan.effectiveNode.name });
      continue;
    }
    if (plan.property.kind !== 'component-field') {
      throw new Error(
        'SelectionHandler test provider cannot write this property',
      );
    }
    const component = plan.effectiveNode.components[plan.property.component];
    if (component === undefined) continue;
    graph.updateComponent(
      plan.write.nodeId,
      plan.property.component as never,
      component as never,
    );
  }
}

interface Setup {
  graph: SceneGraph;
  handler: SelectionHandler;
  state: CanvasStateProvider;
  selectedIds: Set<string>;
  canvas: HTMLCanvasElement;
  presence: {
    getLocalPresence(): unknown;
    setLocalPresence: ReturnType<typeof vi.fn>;
  };
  ctx: SharedEngineContext;
  ydoc: Y.Doc | null;
  undo: Y.UndoManager | null;
  stateSubscriberCount(): number;
  pressKeydown(event: KeyboardEvent): void;
  pressKeyup(event: KeyboardEvent): void;
}

function addSelectionSceneNodes(graph: SceneGraph): void {
  // Two well-separated rects so a click on (50, 50) hits 'a' and a click on
  // (220, 220) hits 'b'. The marquee handoff in test 2 stays inside 'a'.
  graph.addNode({
    ...createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    }),
    id: 'a',
  });
  graph.addNode({
    ...createNode('rect', {
      transform: { x: 200, y: 200, width: 50, height: 50, rotation: 0 },
    }),
    id: 'b',
  });
  // A frame far from a/b for the label-drag tests. Its name label is painted
  // ABOVE the body, so a grab there (mocked via `opts.hitTestLabel`) never
  // overlaps a/b: the body hit-test at the label point returns null.
  graph.addNode({
    ...createNode('frame', {
      transform: { x: 400, y: 400, width: 100, height: 100, rotation: 0 },
    }),
    id: 'f',
  });
}

function setup(
  initialSelection: string[] = [],
  opts: {
    hitTestLabel?: (x: number, y: number) => string | null;
    hitTestWorkingIndicator?: (x: number, y: number) => string | null;
    editingPath?: boolean;
    initializeHandler?: boolean;
    undoable?: boolean;
    graph?: SceneGraph;
  } = {},
): Setup {
  const ydoc = opts.undoable ? new Y.Doc() : null;
  const yNodes = ydoc?.getMap<Y.Map<unknown>>('nodes') ?? null;
  const graphOrigin = { kind: 'selection-handler-test' };
  const graph =
    ydoc && yNodes
      ? new SceneGraph(ydoc, yNodes, graphOrigin)
      : (opts.graph ?? createStandaloneSceneGraph());
  const undo = yNodes
    ? new Y.UndoManager(yNodes, {
        trackedOrigins: new Set([graphOrigin]),
        captureTimeout: 0,
      })
    : null;
  if (!opts.graph) addSelectionSceneNodes(graph);
  if (opts.editingPath) {
    graph.addNode({
      ...createNode('path', {
        transform: { x: 300, y: 0, width: 100, height: 100, rotation: 0 },
        path: {
          subPaths: [
            {
              vertices: [
                {
                  x: 0,
                  y: 0,
                  handleIn: null,
                  handleOut: null,
                  vertexType: 'straight',
                },
                {
                  x: 50,
                  y: 50,
                  handleIn: null,
                  handleOut: null,
                  vertexType: 'straight',
                },
                {
                  x: 100,
                  y: 0,
                  handleIn: null,
                  handleOut: null,
                  vertexType: 'straight',
                },
              ],
              closed: false,
            },
          ],
          fillRule: 'nonzero',
        },
      }),
      id: 'path-1',
    });
  }

  undo?.clear();

  const selectedIds = new Set<string>(initialSelection);
  const providerHarness = makeProvider(
    graph,
    selectedIds,
    () => (opts.editingPath ? 'path-1' : null),
    undo,
  );
  const state = providerHarness.provider;

  // Real spatial index populated from the graph, exactly as production does:
  // the handler's hit-test candidate filter searches it on every pointer event.
  const spatialIndex = new SpatialIndex();
  reconcileSpatialIndex(graph, spatialIndex, new Set(['__all__']));

  let localPresence: unknown = null;
  const presence = {
    getLocalPresence: () => localPresence,
    setLocalPresence: vi.fn((next: unknown) => {
      localPresence = next;
    }),
    getRemotePresences: () => new Map(),
    subscribe: () => () => {},
    setLocalKey: () => {},
    setSharedKey: () => {},
    getKeyedPresences: () => new Map(),
    subscribeKeyed: () => () => {},
  };

  const canvas = document.createElement('canvas');
  // jsdom returns zero-sized rects by default; stub getBoundingClientRect so
  // clientX/Y in the test events map 1:1 onto world coords at scale 1.
  canvas.getBoundingClientRect = () =>
    ({
      left: 0,
      top: 0,
      right: 800,
      bottom: 600,
      width: 800,
      height: 600,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    }) as DOMRect;

  const keydownListeners = new Set<(event: KeyboardEvent) => void>();
  const keyupListeners = new Set<(event: KeyboardEvent) => void>();
  const ctx = {
    app: {} as unknown,
    canvas,
    layers: {
      background: {},
      content: {},
      ui: { addChild: vi.fn() },
    } as unknown,
    state,
    presence,
    keyboard: {
      onKeydown: vi.fn((listener: (event: KeyboardEvent) => void) => {
        keydownListeners.add(listener);
        return () => keydownListeners.delete(listener);
      }),
      onKeyup: vi.fn((listener: (event: KeyboardEvent) => void) => {
        keyupListeners.add(listener);
        return () => keyupListeners.delete(listener);
      }),
    } as unknown,
    dirtyTracker: { flush: vi.fn(), markAll: vi.fn(), markNode: vi.fn() },
    getPlugin: (name: string) =>
      name === 'containerLabels' &&
      (opts.hitTestLabel || opts.hitTestWorkingIndicator)
        ? {
            hitTestLabel: (x: number, y: number) => {
              const nodeId = opts.hitTestLabel?.(x, y);
              return nodeId ? { nodeId, distancePx: 0 } : null;
            },
            hitTestWorkingIndicator: opts.hitTestWorkingIndicator,
          }
        : undefined,
    requestRender: vi.fn(),
    textEditing: null,
    worldTransformCache: new WorldTransformCache(),
    spatialIndex,
    localScene: new LocalScene(graph),
    interactionTasks: new InteractionTaskScope(),
  } as unknown as SharedEngineContext;

  const handler = new SelectionHandler();
  if (opts.initializeHandler !== false) handler.init(ctx);

  return {
    graph,
    handler,
    state,
    selectedIds,
    canvas,
    presence,
    ctx,
    ydoc,
    undo,
    stateSubscriberCount: providerHarness.subscriberCount,
    pressKeydown: (event) => {
      for (const listener of keydownListeners) listener(event);
    },
    pressKeyup: (event) => {
      for (const listener of keyupListeners) listener(event);
    },
  };
}

function pointerEvent(
  type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel',
  opts: {
    clientX: number;
    clientY: number;
    shiftKey?: boolean;
    altKey?: boolean;
    metaKey?: boolean;
    ctrlKey?: boolean;
    pointerId?: number;
  },
): PointerEvent {
  return new PointerEvent(type, {
    clientX: opts.clientX,
    clientY: opts.clientY,
    shiftKey: opts.shiftKey ?? false,
    altKey: opts.altKey ?? false,
    metaKey: opts.metaKey ?? false,
    ctrlKey: opts.ctrlKey ?? false,
    button: 0,
    pointerId: opts.pointerId ?? 1,
    bubbles: true,
  });
}

function escapeContext(
  canvas: HTMLCanvasElement,
  clientX: number,
  clientY: number,
): EscapeContext {
  return {
    canvas,
    pointerEvent: pointerEvent('pointerup', { clientX, clientY }),
  };
}

function rotationSessionOf(
  handler: SelectionHandler,
): SelectionRotationSession {
  return (handler as unknown as { rotationSession: SelectionRotationSession })
    .rotationSession;
}

function cursorAfterRotation(
  grab: { readonly x: number; readonly y: number },
  pivot: { readonly x: number; readonly y: number },
  deltaDeg: number,
): { readonly x: number; readonly y: number } {
  const radius = Math.hypot(grab.x - pivot.x, grab.y - pivot.y);
  const startAngle = Math.atan2(grab.y - pivot.y, grab.x - pivot.x);
  const targetAngle = startAngle + (deltaDeg * Math.PI) / 180;
  return {
    x: pivot.x + Math.cos(targetAngle) * radius,
    y: pivot.y + Math.sin(targetAngle) * radius,
  };
}

async function rotateThroughHandler(
  harness: Setup,
  deltaDeg: number,
): Promise<{ readonly x: number; readonly y: number }> {
  const { handler, graph, selectedIds, ctx, canvas } = harness;
  const geometry = buildSelectionHitGeometry({
    selectedIds,
    graph,
    presence: ctx.presence,
    worldTransformCache: ctx.worldTransformCache,
    viewport: ctx.state.getViewport(),
    editingNodeId: null,
    hoveredId: null,
  });
  const own = geometry.corners.filter(({ scopeIndex }) => scopeIndex === 0);
  const corner = own[0];
  if (!corner) throw new Error('selection advertises no rotation control');
  const grab = rotationControlScreenPoint(corner);
  const start = rotationSessionOf(handler).beginRotation(geometry.scopes, 0);
  if (!start) throw new Error('rotation session rejected current geometry');
  const target = cursorAfterRotation(grab, start.anchorWorldPivot, deltaDeg);

  handler.onPointerDown(
    pointerEvent('pointerdown', { clientX: grab.x, clientY: grab.y }),
    canvas,
  );
  handler.onPointerMove(
    pointerEvent('pointermove', { clientX: target.x, clientY: target.y }),
    canvas,
  );
  await handler.onPointerUp(
    pointerEvent('pointerup', { clientX: target.x, clientY: target.y }),
    canvas,
  );
  return start.anchorWorldPivot;
}

function currentRotationStart(harness: Setup) {
  const boxes = selectionScopeBoxes({
    selectedIds: harness.selectedIds,
    graph: harness.graph,
    presence: harness.ctx.presence,
    worldTransformCache: harness.ctx.worldTransformCache,
  });
  const start = rotationSessionOf(harness.handler).beginRotation(boxes, 0);
  if (!start || !boxes[0]) throw new Error('selection has no current rotation');
  return { start, publishedCenter: affineBoxCenter(boxes[0].box) };
}

function snapshotGraph(graph: SceneGraph) {
  return new Map(
    [...graph.getAllNodes()].map(([id, node]) => [id, structuredClone(node)]),
  );
}

function findHierarchyCycle(graph: SceneGraph): string[] | null {
  for (const startId of graph.getAllNodes().keys()) {
    const path: string[] = [];
    const pathIndex = new Map<string, number>();
    let currentId: string | null = startId;
    while (currentId !== null) {
      const cycleStart = pathIndex.get(currentId);
      if (cycleStart !== undefined) {
        return [...path.slice(cycleStart), currentId];
      }
      pathIndex.set(currentId, path.length);
      path.push(currentId);
      currentId = graph.getNode(currentId)?.parentId ?? null;
    }
  }
  return null;
}

async function drainInteractionTasks(ctx: SharedEngineContext): Promise<void> {
  await ctx.interactionTasks.beginReset();
  ctx.interactionTasks.endReset();
}

/**
 * The drag module's arming entry, driven directly with a resolved origin: these
 * cases are about the gesture's terminal behaviour, not what a press picks.
 */
interface DirectNodeDrag {
  beginDragFor(origin: NodeDragOrigin): boolean;
  onPointerMove(
    event: PointerEvent,
    point: { x: number; y: number },
    canvasRect: DOMRect,
  ): void;
}

function seizeNodeDrag(handler: SelectionHandler): DirectNodeDrag {
  const nodeDrag = (handler as unknown as { nodeDrag: DirectNodeDrag })
    .nodeDrag;
  (handler as unknown as { activeInteraction: unknown }).activeInteraction =
    nodeDrag;
  return nodeDrag;
}

/**
 * A resolved press, as `SelectionHandler` hands one to the drag. Modifiers are
 * read per sample, so Option is set on the pointer events fed in afterwards.
 */
function dragOrigin(
  primaryId: string,
  anchorWorld: { x: number; y: number },
  rootIds: readonly string[],
): NodeDragOrigin {
  return {
    primaryId,
    rootIds,
    anchorWorld,
  };
}

describe('SelectionHandler: rotation session ownership', () => {
  it('keeps the rotate cursor after releasing at the same off-corner point', async () => {
    const t = setup(['a']);
    let cursor: string | null = null;
    const originalPlugin = t.ctx.getPlugin;
    t.ctx.getPlugin = (name) =>
      name === 'cursorManager'
        ? ({
            setTemporary: (value: string) => {
              cursor = value;
            },
            setHoverCursor: (value: string | null) => {
              cursor = value;
            },
            resetTemporary: () => {
              cursor = null;
            },
          } as never)
        : originalPlugin(name);
    const geometry = buildSelectionHitGeometry({
      selectedIds: t.selectedIds,
      graph: t.graph,
      presence: t.ctx.presence,
      worldTransformCache: t.ctx.worldTransformCache,
      viewport: t.ctx.state.getViewport(),
      editingNodeId: null,
      hoveredId: null,
    });
    const point = rotationControlScreenPoint(geometry.corners[0]!);
    const expectedCursor = rotateCursorForWorldBox(
      geometry.corners[0]!.position,
      geometry.scopes[0]!.box,
      t.ctx.state.getViewport(),
    );
    const event = (type: 'pointermove' | 'pointerdown' | 'pointerup') =>
      pointerEvent(type, { clientX: point.x, clientY: point.y });

    t.handler.onPointerMove(event('pointermove'), t.canvas);
    expect(cursor).toBe(expectedCursor);
    t.handler.onPointerDown(event('pointerdown'), t.canvas);
    await t.handler.onPointerUp(event('pointerup'), t.canvas);
    expect(cursor).toBe(expectedCursor);
    t.handler.destroy();
  });

  it('also restores the resize cursor after releasing a side handle', async () => {
    const t = setup(['a']);
    let cursor: string | null = null;
    const originalPlugin = t.ctx.getPlugin;
    t.ctx.getPlugin = (name) =>
      name === 'cursorManager'
        ? ({
            setTemporary: (value: string) => {
              cursor = value;
            },
            setHoverCursor: (value: string | null) => {
              cursor = value;
            },
            resetTemporary: () => {
              cursor = null;
            },
          } as never)
        : originalPlugin(name);
    const event = (type: 'pointermove' | 'pointerdown' | 'pointerup') =>
      pointerEvent(type, { clientX: 100, clientY: 50 });

    t.handler.onPointerMove(event('pointermove'), t.canvas);
    expect(cursor).toMatch(/^image-set\(/);
    t.handler.onPointerDown(event('pointerdown'), t.canvas);
    await t.handler.onPointerUp(event('pointerup'), t.canvas);
    expect(cursor).toMatch(/^image-set\(/);
    t.handler.destroy();
  });

  it('does not restore a stale rotate cursor if the pointer moves while rotation settles', async () => {
    const t = setup(['a']);
    let cursor: string | null = null;
    const originalPlugin = t.ctx.getPlugin;
    t.ctx.getPlugin = (name) =>
      name === 'cursorManager'
        ? ({
            setTemporary: (value: string) => {
              cursor = value;
            },
            setHoverCursor: (value: string | null) => {
              cursor = value;
            },
            resetTemporary: () => {
              cursor = null;
            },
          } as never)
        : originalPlugin(name);
    const geometry = buildSelectionHitGeometry({
      selectedIds: t.selectedIds,
      graph: t.graph,
      presence: t.ctx.presence,
      worldTransformCache: t.ctx.worldTransformCache,
      viewport: t.ctx.state.getViewport(),
      editingNodeId: null,
      hoveredId: null,
    });
    const point = rotationControlScreenPoint(geometry.corners[0]!);
    let releaseCommit!: () => void;
    const pending = new Promise<void>((resolve) => {
      releaseCommit = resolve;
    });
    const commit = t.state.commit;
    t.state.commit = async (label, finalize) => {
      await commit(label, finalize);
      await pending;
    };
    const event = (
      type: 'pointermove' | 'pointerdown' | 'pointerup',
      x: number,
      y: number,
    ) => pointerEvent(type, { clientX: x, clientY: y });

    t.handler.onPointerMove(event('pointermove', point.x, point.y), t.canvas);
    t.handler.onPointerDown(event('pointerdown', point.x, point.y), t.canvas);
    t.handler.onPointerMove(
      event('pointermove', point.x + 16, point.y),
      t.canvas,
    );
    const settled = t.handler.onPointerUp(
      event('pointerup', point.x + 16, point.y),
      t.canvas,
    );
    t.handler.onPointerMove(event('pointermove', 300, 300), t.canvas);
    releaseCommit();
    await settled;
    expect(cursor).toBeNull();
    t.handler.destroy();
  });
  it('subscribes once for its lifetime and releases the observer on destroy', () => {
    const { handler, stateSubscriberCount } = setup(['a', 'b']);

    expect(stateSubscriberCount()).toBe(1);
    handler.destroy();
    expect(stateSubscriberCount()).toBe(0);
  });

  it('does not resurrect a pivot after geometry moves out and back', async () => {
    const harness = setup(['a', 'b']);
    const storedPivot = await rotateThroughHandler(harness, 37);
    const originalX = harness.graph.getNode('a')!.components.transform.x;

    await harness.state.commit('External move out', (graph) => {
      graph.updateComponent('a', 'transform', { x: originalX + 20 });
    });
    await harness.state.commit('External move back', (graph) => {
      graph.updateComponent('a', 'transform', { x: originalX });
    });

    const { start, publishedCenter } = currentRotationStart(harness);
    expect(
      Math.hypot(
        storedPivot.x - publishedCenter.x,
        storedPivot.y - publishedCenter.y,
      ),
    ).toBeGreaterThan(5);
    expect(start.anchorWorldPivot.x).toBeCloseTo(publishedCenter.x, 9);
    expect(start.anchorWorldPivot.y).toBeCloseTo(publishedCenter.y, 9);
  });

  it('does not resurrect through move undo redo history', async () => {
    const harness = setup(['a', 'b'], { undoable: true });
    await rotateThroughHandler(harness, 37);
    harness.undo!.clear();
    const originalX = harness.graph.getNode('a')!.components.transform.x;

    harness.graph.updateComponent('a', 'transform', { x: originalX + 20 });
    harness.undo!.undo();
    const afterUndo = currentRotationStart(harness);
    expect(afterUndo.start.anchorWorldPivot.x).toBeCloseTo(
      afterUndo.publishedCenter.x,
      9,
    );
    expect(afterUndo.start.anchorWorldPivot.y).toBeCloseTo(
      afterUndo.publishedCenter.y,
      9,
    );

    harness.undo!.redo();
    harness.undo!.undo();
    const afterRedoUndo = currentRotationStart(harness);
    expect(afterRedoUndo.start.anchorWorldPivot.x).toBeCloseTo(
      afterRedoUndo.publishedCenter.x,
      9,
    );
    expect(afterRedoUndo.start.anchorWorldPivot.y).toBeCloseTo(
      afterRedoUndo.publishedCenter.y,
      9,
    );

    harness.undo?.destroy();
    harness.ydoc?.destroy();
  });

  it('does not resurrect through topology out and back', async () => {
    const harness = setup(['a', 'b']);
    await rotateThroughHandler(harness, 37);

    harness.graph.moveNode('b', 'f');
    harness.graph.moveNode('b', null);

    const { start, publishedCenter } = currentRotationStart(harness);
    expect(start.anchorWorldPivot.x).toBeCloseTo(publishedCenter.x, 9);
    expect(start.anchorWorldPivot.y).toBeCloseTo(publishedCenter.y, 9);
  });

  it('does not resurrect after selected geometry is missing or non-finite', async () => {
    for (const invalid of ['missing', 'non-finite'] as const) {
      const harness = setup(['a', 'b']);
      await rotateThroughHandler(harness, 37);
      const original = structuredClone(harness.graph.getNode('b')!);

      if (invalid === 'missing') {
        harness.graph.removeNode('b');
        harness.graph.addNode(original);
      } else {
        harness.graph.updateComponent('b', 'transform', { x: Number.NaN });
        harness.graph.updateComponent('b', 'transform', {
          x: original.components.transform.x,
        });
      }

      const { start, publishedCenter } = currentRotationStart(harness);
      expect(start.anchorWorldPivot.x, invalid).toBeCloseTo(
        publishedCenter.x,
        9,
      );
      expect(start.anchorWorldPivot.y, invalid).toBeCloseTo(
        publishedCenter.y,
        9,
      );
    }
  });

  it('does not resurrect after a remote ancestor transform returns', async () => {
    const harness = setup(['a', 'b'], { initializeHandler: false });
    harness.graph.moveNode('a', 'f');
    harness.graph.moveNode('b', 'f');
    harness.handler.init(harness.ctx);
    await rotateThroughHandler(harness, 37);
    const parentX = harness.graph.getNode('f')!.components.transform.x;

    harness.graph.updateComponent('f', 'transform', { x: parentX + 31 });
    harness.graph.updateComponent('f', 'transform', { x: parentX });

    const { start, publishedCenter } = currentRotationStart(harness);
    expect(start.anchorWorldPivot.x).toBeCloseTo(publishedCenter.x, 9);
    expect(start.anchorWorldPivot.y).toBeCloseTo(publishedCenter.y, 9);
  });

  it('accepts the synchronous graph notification from its own rotation', async () => {
    const harness = setup(['a', 'b']);
    const storedPivot = await rotateThroughHandler(harness, 37);
    const { start, publishedCenter } = currentRotationStart(harness);

    expect(
      Math.hypot(
        storedPivot.x - publishedCenter.x,
        storedPivot.y - publishedCenter.y,
      ),
    ).toBeGreaterThan(5);
    expect(start.anchorWorldPivot.x).toBeCloseTo(storedPivot.x, 9);
    expect(start.anchorWorldPivot.y).toBeCloseTo(storedPivot.y, 9);
  });

  it('batches a nested multi-scope rotation into one final observer snapshot', async () => {
    const harness = setup(['f', 'a', 'b'], { initializeHandler: false });
    harness.graph.moveNode('a', 'f');
    harness.graph.moveNode('b', 'f');
    harness.handler.init(harness.ctx);
    const initial = new Map(
      ['f', 'a', 'b'].map((id) => [
        id,
        structuredClone(harness.graph.getNode(id)!.components.transform),
      ]),
    );

    await rotateThroughHandler(harness, 37);
    await rotateThroughHandler(harness, -37);

    for (const [id, before] of initial) {
      const after = harness.graph.getNode(id)!.components.transform;
      expect(after.x, id).toBeCloseTo(before.x, 0);
      expect(after.y, id).toBeCloseTo(before.y, 0);
      expect(after.rotation, id).toBeCloseTo(before.rotation, 9);
    }
  });

  it('clears an armed receipt when a rotation write throws', async () => {
    const harness = setup(['a', 'b']);
    const updateComponent = harness.graph.updateComponent.bind(harness.graph);
    let transformWrites = 0;
    const updateSpy = vi
      .spyOn(harness.graph, 'updateComponent')
      .mockImplementation((id, key, partial) => {
        if (key === 'transform' && ++transformWrites === 1) {
          throw new Error('write failed after receipt');
        }
        updateComponent(id, key, partial);
      });

    await expect(rotateThroughHandler(harness, 37)).rejects.toThrow(
      'write failed after receipt',
    );
    updateSpy.mockRestore();

    const { start, publishedCenter } = currentRotationStart(harness);
    expect(start.anchorWorldPivot.x).toBeCloseTo(publishedCenter.x, 9);
    expect(start.anchorWorldPivot.y).toBeCloseTo(publishedCenter.y, 9);
  });

  it('clears an armed receipt when the transaction rejects after writing', async () => {
    const harness = setup(['a', 'b']);
    harness.state.commit = async (_label, finalize) => {
      finalize(
        harness.graph,
        createTestSceneGraphsByPage(harness.graph, 'page-1'),
      );
      throw new Error('commit rejected after write');
    };

    await expect(rotateThroughHandler(harness, 37)).rejects.toThrow(
      'commit rejected after write',
    );

    const { start, publishedCenter } = currentRotationStart(harness);
    expect(start.anchorWorldPivot.x).toBeCloseTo(publishedCenter.x, 9);
    expect(start.anchorWorldPivot.y).toBeCloseTo(publishedCenter.y, 9);
  });
});

describe('SelectionHandler: async transform terminal serialization', () => {
  it.each(['pointerup', 'pointercancel'] as const)(
    'does not let a second %s stream replace a transform whose commit is pending',
    async (secondTerminal) => {
      const { graph, handler, state, canvas, presence, ctx } = setup(['a'], {
        initializeHandler: false,
      });
      const layer = new InteractionLayer();
      layer.register(handler);
      layer.initAll(ctx);
      let firstApplied!: () => void;
      let releaseFirst!: () => void;
      const applied = new Promise<void>((resolve) => {
        firstApplied = resolve;
      });
      const gate = new Promise<void>((resolve) => {
        releaseFirst = resolve;
      });
      const finishSelection = vi.fn();
      const beginSelection = vi.fn(() => finishSelection);
      Object.assign(state, { beginSelectionInteraction: beginSelection });
      let commitCount = 0;
      const commit: CanvasStateProvider['commit'] = vi.fn(
        async (_label, finalize) => {
          commitCount += 1;
          graph.batchUpdate(() =>
            finalize(graph, createTestSceneGraphsByPage(graph, 'page-1')),
          );
          if (commitCount === 1) {
            firstApplied();
            await gate;
          }
        },
      );
      Object.assign(state, { commit });

      try {
        layer.route(
          pointerEvent('pointerdown', {
            clientX: 100,
            clientY: 50,
            pointerId: 1,
          }),
          canvas,
        );
        layer.route(
          pointerEvent('pointermove', {
            clientX: 150,
            clientY: 50,
            pointerId: 1,
          }),
          canvas,
        );
        layer.route(
          pointerEvent('pointerup', {
            clientX: 150,
            clientY: 50,
            pointerId: 1,
          }),
          canvas,
        );
        await applied;
        expect(beginSelection).toHaveBeenCalledTimes(1);
        expect(finishSelection).not.toHaveBeenCalled();
        expect(graph.getNode('a')!.components.transform.width).toBe(150);

        layer.route(
          pointerEvent('pointerdown', {
            clientX: 150,
            clientY: 50,
            pointerId: 2,
          }),
          canvas,
        );
        layer.route(
          pointerEvent('pointermove', {
            clientX: 190,
            clientY: 50,
            pointerId: 2,
          }),
          canvas,
        );

        expect(beginSelection).toHaveBeenCalledTimes(1);
        releaseFirst();
        await vi.waitFor(() => expect(handler.isTransforming).toBe(false));
        layer.route(
          pointerEvent(secondTerminal, {
            clientX: 190,
            clientY: 50,
            pointerId: 2,
          }),
          canvas,
        );

        expect(commit).toHaveBeenCalledTimes(1);
        expect(finishSelection).toHaveBeenCalledExactlyOnceWith(true);
        expect(graph.getNode('a')!.components.transform.width).toBe(150);
        expect(presence.getLocalPresence()).toBeNull();

        layer.route(
          pointerEvent('pointerdown', {
            clientX: 150,
            clientY: 50,
            pointerId: 3,
          }),
          canvas,
        );
        layer.route(
          pointerEvent('pointermove', {
            clientX: 180,
            clientY: 50,
            pointerId: 3,
          }),
          canvas,
        );
        layer.route(
          pointerEvent('pointerup', {
            clientX: 180,
            clientY: 50,
            pointerId: 3,
          }),
          canvas,
        );
        await drainInteractionTasks(ctx);

        expect(commit).toHaveBeenCalledTimes(2);
        expect(graph.getNode('a')!.components.transform.width).toBe(180);
        expect(presence.getLocalPresence()).toBeNull();
      } finally {
        layer.destroy();
      }
    },
  );

  it('allows a fresh pointer stream after Escape cancels the active transform', async () => {
    const { graph, handler, selectedIds, canvas, presence, ctx, pressKeydown } =
      setup(['a'], { initializeHandler: false });
    const layer = new InteractionLayer();
    layer.register(handler);
    layer.initAll(ctx);
    try {
      layer.route(
        pointerEvent('pointerdown', {
          clientX: 50,
          clientY: 50,
          pointerId: 1,
        }),
        canvas,
      );
      layer.route(
        pointerEvent('pointermove', {
          clientX: 100,
          clientY: 50,
          pointerId: 1,
        }),
        canvas,
      );
      pressKeydown(
        new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }),
      );
      await drainInteractionTasks(ctx);
      expect(graph.getNode('a')!.components.transform.x).toBe(0);
      expect(selectedIds).toEqual(new Set(['a']));

      layer.route(
        pointerEvent('pointerdown', {
          clientX: 220,
          clientY: 220,
          pointerId: 2,
        }),
        canvas,
      );
      layer.route(
        pointerEvent('pointermove', {
          clientX: 260,
          clientY: 220,
          pointerId: 2,
        }),
        canvas,
      );
      layer.route(
        pointerEvent('pointerup', {
          clientX: 260,
          clientY: 220,
          pointerId: 2,
        }),
        canvas,
      );
      await drainInteractionTasks(ctx);

      expect(graph.getNode('b')!.components.transform.x).toBe(240);
      expect(presence.getLocalPresence()).toBeNull();
    } finally {
      layer.destroy();
    }
  });

  it('releases the terminal barrier after a transaction failure', async () => {
    const { graph, handler, state, canvas, presence } = setup(['a']);
    let releaseFailure!: () => void;
    const failureGate = new Promise<void>((resolve) => {
      releaseFailure = resolve;
    });
    const failedCommit: CanvasStateProvider['commit'] = async () => {
      await failureGate;
      throw new Error('transaction failed');
    };
    Object.assign(state, { commit: failedCommit });

    handler.onPointerDown(
      pointerEvent('pointerdown', { clientX: 100, clientY: 50 }),
      canvas,
    );
    handler.onPointerMove(
      pointerEvent('pointermove', { clientX: 150, clientY: 50 }),
      canvas,
    );
    const failedTerminal = handler.onPointerUp(
      pointerEvent('pointerup', { clientX: 150, clientY: 50 }),
      canvas,
    );
    releaseFailure();
    await expect(failedTerminal).rejects.toThrow('transaction failed');

    expect(graph.getNode('a')!.components.transform.width).toBe(100);
    expect(presence.getLocalPresence()).toBeNull();

    const successfulCommit: CanvasStateProvider['commit'] = async (
      _label,
      finalize,
    ) => {
      graph.batchUpdate(() =>
        finalize(graph, createTestSceneGraphsByPage(graph, 'page-1')),
      );
    };
    Object.assign(state, { commit: successfulCommit });
    handler.onPointerDown(
      pointerEvent('pointerdown', { clientX: 100, clientY: 50 }),
      canvas,
    );
    handler.onPointerMove(
      pointerEvent('pointermove', { clientX: 130, clientY: 50 }),
      canvas,
    );
    await handler.onPointerUp(
      pointerEvent('pointerup', { clientX: 130, clientY: 50 }),
      canvas,
    );

    expect(graph.getNode('a')!.components.transform.width).toBe(130);
    expect(presence.getLocalPresence()).toBeNull();
  });

  it('dispose during a pending terminal releases presence and stays inert on late completion', async () => {
    const { graph, handler, state, canvas, presence, stateSubscriberCount } =
      setup(['a']);
    let commitApplied!: () => void;
    let releaseCommit!: () => void;
    const applied = new Promise<void>((resolve) => {
      commitApplied = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      releaseCommit = resolve;
    });
    const commit: CanvasStateProvider['commit'] = async (_label, finalize) => {
      graph.batchUpdate(() =>
        finalize(graph, createTestSceneGraphsByPage(graph, 'page-1')),
      );
      commitApplied();
      await gate;
    };
    Object.assign(state, { commit });

    handler.onPointerDown(
      pointerEvent('pointerdown', { clientX: 100, clientY: 50 }),
      canvas,
    );
    handler.onPointerMove(
      pointerEvent('pointermove', { clientX: 150, clientY: 50 }),
      canvas,
    );
    const pendingTerminal = handler.onPointerUp(
      pointerEvent('pointerup', { clientX: 150, clientY: 50 }),
      canvas,
    );
    await applied;

    handler.destroy();
    expect(stateSubscriberCount()).toBe(0);
    expect(presence.getLocalPresence()).toBeNull();
    expect(handler.isTransforming).toBe(false);

    releaseCommit();
    await pendingTerminal;

    expect(presence.getLocalPresence()).toBeNull();
    expect(handler.isTransforming).toBe(false);
  });
});

async function withColdShiftHandler(
  graph: SceneGraph,
  selectedIds: string[],
  action: (fixture: Setup) => Promise<void>,
): Promise<void> {
  const fixture = setup(selectedIds, { graph });
  try {
    await action(fixture);
  } finally {
    fixture.handler.destroy();
  }
}

describe('SelectionHandler: shift/alt/shift-drag state machine', () => {
  it('shift-click selects on release and toggles only that member back out', async () => {
    const graph = createStandaloneSceneGraph();
    addSelectionSceneNodes(graph);
    try {
      await withColdShiftHandler(
        graph,
        [],
        async ({ handler, state, canvas, selectedIds }) => {
          handler.onPointerDown(
            pointerEvent('pointerdown', {
              clientX: 50,
              clientY: 50,
              shiftKey: true,
            }),
            canvas,
          );
          expect(state.toggleSelect).not.toHaveBeenCalled();
          expect(state.select).not.toHaveBeenCalled();

          await handler.onPointerUp(
            pointerEvent('pointerup', {
              clientX: 50,
              clientY: 50,
              shiftKey: true,
            }),
            canvas,
          );

          expect(state.toggleSelect).toHaveBeenCalledTimes(1);
          expect(state.toggleSelect).toHaveBeenCalledWith(
            nodeSceneTarget('a'),
            'preview',
          );
          expect(selectedIds.has('a')).toBe(true);
        },
      );

      await withColdShiftHandler(
        graph,
        ['a', 'b'],
        async ({ handler, state, canvas, selectedIds }) => {
          handler.onPointerDown(
            pointerEvent('pointerdown', {
              clientX: 50,
              clientY: 50,
              shiftKey: true,
            }),
            canvas,
          );
          await handler.onPointerUp(
            pointerEvent('pointerup', {
              clientX: 50,
              clientY: 50,
              shiftKey: true,
            }),
            canvas,
          );

          expect(state.toggleSelect).toHaveBeenCalledWith(
            nodeSceneTarget('a'),
            'preview',
          );
          expect(selectedIds.has('a')).toBe(false);
          expect(selectedIds.has('b')).toBe(true);
        },
      );
    } finally {
      graph.destroy();
    }
  });

  it('leaves selection alone on Shift cancellation and extends it after real marquee travel', async () => {
    const graph = createStandaloneSceneGraph();
    addSelectionSceneNodes(graph);
    try {
      await withColdShiftHandler(
        graph,
        ['b'],
        async ({ handler, state, canvas, selectedIds }) => {
          handler.onPointerDown(
            pointerEvent('pointerdown', {
              clientX: 50,
              clientY: 50,
              shiftKey: true,
            }),
            canvas,
          );
          await handler.onPointerUp(
            pointerEvent('pointercancel', {
              clientX: 50,
              clientY: 50,
              shiftKey: true,
            }),
            canvas,
          );

          expect(state.toggleSelect).not.toHaveBeenCalled();
          // Selection should be untouched (no select calls either)
          expect(selectedIds.has('b')).toBe(true);
          expect(selectedIds.has('a')).toBe(false);
        },
      );

      await withColdShiftHandler(
        graph,
        ['b'],
        async ({ handler, state, canvas, selectedIds }) => {
          handler.onPointerDown(
            pointerEvent('pointerdown', {
              clientX: 50,
              clientY: 50,
              shiftKey: true,
            }),
            canvas,
          );
          // Move past MIN_DRAG_THRESHOLD (1 world unit at viewport scale 1): still
          // inside node 'a' (40x40 movement keeps us at (90, 90), well inside the
          // 100x100 rect). MarqueeInteraction should activate.
          handler.onPointerMove(
            pointerEvent('pointermove', {
              clientX: 90,
              clientY: 90,
              shiftKey: true,
            }),
            canvas,
          );
          await handler.onPointerUp(
            pointerEvent('pointerup', {
              clientX: 90,
              clientY: 90,
              shiftKey: true,
            }),
            canvas,
          );

          // toggle was NOT fired (the marquee handoff cancels it)
          expect(state.toggleSelect).not.toHaveBeenCalled();
          // Marquee called select() with the union: the previously-selected 'b'
          // (preserved via MarqueeInteraction.previousSelection on shift) is still
          // there, plus 'a' which intersects the marquee rect (0,0)-(40,40).
          expect(state.select).toHaveBeenCalled();
          expect(selectedIds.has('b')).toBe(true);
          expect(selectedIds.has('a')).toBe(true);
        },
      );
    } finally {
      graph.destroy();
    }
  });

  it('shift-drag on an already-selected node → node drag with dominant-axis lock', () => {
    const { graph, handler, state, canvas, selectedIds } = setup(['a']);

    handler.onPointerDown(
      pointerEvent('pointerdown', { clientX: 50, clientY: 50, shiftKey: true }),
      canvas,
    );
    handler.onPointerMove(
      pointerEvent('pointermove', { clientX: 90, clientY: 80, shiftKey: true }),
      canvas,
    );
    handler.onPointerUp(
      pointerEvent('pointerup', { clientX: 90, clientY: 80, shiftKey: true }),
      canvas,
    );

    expect(state.toggleSelect).not.toHaveBeenCalled();
    expect(selectedIds).toEqual(new Set(['a']));
    expect(graph.getNode('a')?.components.transform).toMatchObject({
      x: 40,
      y: 0,
    });
  });

  it('handles Option and plain clicks without toggling or making a copy', async () => {
    // Option changes what a drag does, not what a press picks, so a press
    // that never travels is an ordinary click.
    const { graph, handler, state, canvas, selectedIds } = setup(['b']);
    const before = new Set(graph.getAllNodes().keys());

    handler.onPointerDown(
      pointerEvent('pointerdown', { clientX: 50, clientY: 50, altKey: true }),
      canvas,
    );

    expect(state.select).toHaveBeenCalledWith(
      [nodeSceneTarget('a')],
      'preview',
    );
    expect(state.toggleSelect).not.toHaveBeenCalled();
    expect(selectedIds.has('a')).toBe(true);
    expect(selectedIds.has('b')).toBe(false);

    await handler.onPointerUp(
      pointerEvent('pointerup', { clientX: 50, clientY: 50, altKey: true }),
      canvas,
    );

    // The copy is created by crossing the drag threshold; this press never did.
    expect(state.toggleSelect).not.toHaveBeenCalled();
    expect(new Set(graph.getAllNodes().keys())).toEqual(before);

    selectedIds.clear();
    handler.onPointerDown(
      pointerEvent('pointerdown', { clientX: 50, clientY: 50 }),
      canvas,
    );
    await handler.onPointerUp(
      pointerEvent('pointerup', { clientX: 50, clientY: 50 }),
      canvas,
    );

    // No toggle: this path goes through the interaction loop (NodeDrag, etc.)
    expect(state.toggleSelect).not.toHaveBeenCalled();
    handler.destroy();
  });

  it('passes a click and hover on a locked layer through to the layer beneath', async () => {
    const graph = createStandaloneSceneGraph();
    addSelectionSceneNodes(graph);
    graph.addNode({
      ...createNode('rect', {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      }),
      id: 'cover',
    });
    graph.updateComponent('cover', 'appearance', { locked: true });
    const { handler, state, canvas, selectedIds } = setup([], { graph });

    handler.onPointerMove(
      pointerEvent('pointermove', { clientX: 50, clientY: 50 }),
      canvas,
    );
    expect(state.setHovered).toHaveBeenLastCalledWith(nodeSceneTarget('a'));

    handler.onPointerDown(
      pointerEvent('pointerdown', { clientX: 50, clientY: 50 }),
      canvas,
    );
    await handler.onPointerUp(
      pointerEvent('pointerup', { clientX: 50, clientY: 50 }),
      canvas,
    );
    expect([...selectedIds]).toEqual(['a']);
    handler.destroy();
    graph.destroy();
  });
});

describe('SelectionHandler: container label is a grab surface', () => {
  it('highlights the indicator frame without selecting it', () => {
    const point = { clientX: 410, clientY: 385 };
    const { handler, state, canvas } = setup([], {
      hitTestWorkingIndicator: (x, y) => (x === 410 && y === 385 ? 'f' : null),
    });
    handler.onPointerMove(pointerEvent('pointermove', point), canvas);
    expect(state.setHovered).toHaveBeenLastCalledWith(nodeSceneTarget('f'));
    expect(state.select).not.toHaveBeenCalled();
    handler.destroy();
  });

  // Frame 'f' lives at (400,400)-(500,500). Its name label is painted ABOVE the
  // body; the mock reports a label hit for points just above/around the frame
  // top (y < 400), where the body hit-test itself returns null.
  const labelPoint = { clientX: 410, clientY: 385 };
  const hitTestLabel = (x: number, y: number): string | null =>
    y < 400 && x > 380 && x < 520 ? 'f' : null;

  it('selects by a stationary label press and previews movement only after travel', async () => {
    const { handler, state, canvas, graph, presence, selectedIds } = setup([], {
      hitTestLabel,
    });

    handler.onPointerDown(pointerEvent('pointerdown', labelPoint), canvas);
    await handler.onPointerUp(pointerEvent('pointerup', labelPoint), canvas);

    expect(state.select).toHaveBeenCalledWith(
      [nodeSceneTarget('f')],
      'preview',
    );
    // a click that never moved leaves the frame exactly where it was
    expect(graph.getNode('f')!.components.transform.x).toBe(400);
    expect(graph.getNode('f')!.components.transform.y).toBe(400);

    selectedIds.clear();
    vi.mocked(state.select).mockClear();

    // grab the label...
    handler.onPointerDown(pointerEvent('pointerdown', labelPoint), canvas);
    expect(state.select).toHaveBeenCalledWith(
      [nodeSceneTarget('f')],
      'preview',
    );

    // ...and drag +50,+50 (well past MIN_DRAG_THRESHOLD)
    handler.onPointerMove(
      pointerEvent('pointermove', { clientX: 460, clientY: 435 }),
      canvas,
    );

    // the move gesture wrote a presence override that shifted 'f' right + down
    expect(presence.setLocalPresence).toHaveBeenCalled();
    const last = presence.setLocalPresence.mock.calls.at(-1)?.[0] as {
      overrides: Map<string, { transform?: { x: number; y: number } }>;
    };
    const override = last.overrides.get('f');
    expect(override).toBeDefined();
    // A drag override carries the FULL transform; its x/y are WORLD.
    expect(override!.transform!.x).toBeGreaterThan(400);
    expect(override!.transform!.y).toBeGreaterThan(400);
    await handler.onPointerUp(
      pointerEvent('pointercancel', { clientX: 460, clientY: 435 }),
      canvas,
    );
    handler.destroy();
  });

  it('is no surface on a locked frame, nor on a frame inside a locked one', async () => {
    for (const lockedId of ['f', 'outer']) {
      const graph = createStandaloneSceneGraph();
      addSelectionSceneNodes(graph);
      graph.addNode({
        ...createNode('section', {
          transform: { x: 300, y: 300, width: 300, height: 300, rotation: 0 },
        }),
        id: 'outer',
      });
      graph.moveNode('f', 'outer');
      graph.updateComponent('f', 'transform', { x: 100, y: 100 });
      graph.updateComponent(lockedId, 'appearance', { locked: true });
      const { handler, state, canvas, selectedIds } = setup([], {
        graph,
        hitTestLabel,
      });

      handler.onPointerMove(pointerEvent('pointermove', labelPoint), canvas);
      expect(state.setHovered).not.toHaveBeenCalledWith(nodeSceneTarget('f'));
      handler.onPointerDown(pointerEvent('pointerdown', labelPoint), canvas);
      handler.onPointerMove(
        pointerEvent('pointermove', { clientX: 460, clientY: 435 }),
        canvas,
      );
      await handler.onPointerUp(
        pointerEvent('pointerup', { clientX: 460, clientY: 435 }),
        canvas,
      );

      expect(state.select).not.toHaveBeenCalledWith(
        [nodeSceneTarget('f')],
        'preview',
      );
      expect(selectedIds.has('f')).toBe(false);
      expect(graph.getNode('f')!.components.transform).toMatchObject({
        x: 100,
        y: 100,
      });
      handler.destroy();
      graph.destroy();
    }
  });
});

describe('SelectionHandler: Escape cancels visible gestures', () => {
  it('cancels an Alt-dragged rich-text duplicate without changing its source or undo history', async () => {
    const sourceId = 'source-text';
    const { graph, handler, state, selectedIds, canvas, ctx, ydoc, undo } =
      setup([sourceId], { initializeHandler: false, undoable: true });
    const source = createNode('text', {
      transform: {
        x: 300,
        y: 100,
        width: 180,
        height: 60,
        rotation: 0,
      },
    });
    source.components.text!.doc = buildTextDocFragment([
      {
        attrs: {
          textAlign: 'center',
          paragraphSpacing: 8,
          paragraphIndent: 12,
        },
        runs: [
          {
            text: 'Escape keeps me bold',
            marks: [
              {
                type: 'fontWeight',
                attrs: { value: 700, tokenRef: null },
              },
            ],
          },
        ],
      },
    ]);
    graph.addNode({ ...source, id: sourceId });
    reconcileSpatialIndex(graph, ctx.spatialIndex, new Set(['__all__']));
    undo!.clear();

    const expectedTextJson = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          attrs: {
            textAlign: 'center',
            paragraphSpacing: 8,
            paragraphIndent: 12,
          },
          content: [
            {
              type: 'text',
              marks: [
                {
                  type: 'fontWeight',
                  attrs: { value: 700, tokenRef: null },
                },
              ],
              text: 'Escape keeps me bold',
            },
          ],
        },
      ],
    } as const;
    const undoBefore = undo!.undoStack.length;
    const layer = new InteractionLayer();
    layer.register(handler);
    layer.initAll(ctx);

    const nodeDrag = seizeNodeDrag(handler);

    try {
      nodeDrag.beginDragFor(
        dragOrigin(sourceId, { x: 330, y: 120 }, [sourceId]),
      );
      nodeDrag.onPointerMove(
        pointerEvent('pointermove', {
          clientX: 350,
          clientY: 140,
          altKey: true,
        }),
        { x: 350, y: 140 },
        canvas.getBoundingClientRect(),
      );
      nodeDrag.onPointerMove(
        pointerEvent('pointermove', {
          clientX: 430,
          clientY: 220,
          altKey: true,
        }),
        { x: 430, y: 220 },
        canvas.getBoundingClientRect(),
      );

      const copyId = [...selectedIds][0]!;
      expect(copyId).not.toBe(sourceId);
      expect(graph.getNode(copyId)).toBeUndefined();

      await handler.onEscape(escapeContext(canvas, 430, 220)).task;

      const original = graph.getNode(sourceId)!;
      expect(graph.getNode(copyId)).toBeUndefined();
      expect(textFragmentToPmJson(original.components.text!.doc)).toEqual(
        expectedTextJson,
      );
      expect(selectedIds).toEqual(new Set([sourceId]));
      expect(state.commit).not.toHaveBeenCalled();
      expect(undo!.undoStack.length).toBe(undoBefore);

      await handler.onPointerUp(
        pointerEvent('pointerup', { clientX: 430, clientY: 220 }),
        canvas,
      );
      expect(graph.getNode(copyId)).toBeUndefined();
      expect(state.commit).not.toHaveBeenCalled();
      expect(undo!.undoStack.length).toBe(undoBefore);
      expect(
        textFragmentToPmJson(graph.getNode(sourceId)!.components.text!.doc),
      ).toEqual(expectedTextJson);
    } finally {
      layer.destroy();
      undo?.destroy();
      ydoc?.destroy();
    }
  });

  it('cancels overlapping staged Alt-drag absorbers without mutating hierarchy', async () => {
    const sourceIds = ['source-section-a', 'source-section-b'];
    const ordinaryTargetId = 'ordinary-target';
    const { graph, handler, state, selectedIds, canvas, ctx, ydoc, undo } =
      setup(sourceIds, { initializeHandler: false, undoable: true });
    graph.addNode({
      ...createNode('section', {
        transform: {
          x: 800,
          y: 100,
          width: 200,
          height: 200,
          rotation: 0,
        },
      }),
      id: sourceIds[0]!,
    });
    graph.addNode({
      ...createNode('section', {
        transform: {
          x: 850,
          y: 120,
          width: 200,
          height: 200,
          rotation: 0,
        },
      }),
      id: sourceIds[1]!,
    });
    graph.addNode({
      ...createNode('rect', {
        transform: {
          x: 1300,
          y: 180,
          width: 30,
          height: 30,
          rotation: 0,
        },
      }),
      id: ordinaryTargetId,
    });
    reconcileSpatialIndex(graph, ctx.spatialIndex, new Set(['__all__']));
    undo!.clear();

    const layer = new InteractionLayer();
    layer.register(handler);
    layer.initAll(ctx);
    const nodeDrag = seizeNodeDrag(handler);
    const beforeGesture = snapshotGraph(graph);
    const sourceBefore = sourceIds.map((id) =>
      structuredClone(graph.getNode(id)),
    );
    const undoBefore = undo!.undoStack.length;
    const moveNodeSpy = vi.spyOn(graph, 'moveNode');

    try {
      nodeDrag.beginDragFor(
        dragOrigin(sourceIds[0]!, { x: 810, y: 150 }, sourceIds),
      );
      nodeDrag.onPointerMove(
        pointerEvent('pointermove', {
          clientX: 830,
          clientY: 170,
          altKey: true,
        }),
        { x: 830, y: 170 },
        canvas.getBoundingClientRect(),
      );

      const copyIds = [...selectedIds];
      expect(copyIds).toHaveLength(2);
      expect(copyIds.every((id) => graph.getNode(id) === undefined)).toBe(true);

      nodeDrag.onPointerMove(
        pointerEvent('pointermove', {
          clientX: 1210,
          clientY: 150,
          altKey: true,
        }),
        { x: 1210, y: 150 },
        canvas.getBoundingClientRect(),
      );
      await handler.onEscape(escapeContext(canvas, 1210, 150)).task;

      expect(findHierarchyCycle(graph)).toBeNull();
      for (const [index, sourceId] of sourceIds.entries()) {
        expect(graph.getNode(sourceId)).toEqual(sourceBefore[index]);
      }
      for (const copyId of copyIds) {
        expect(graph.getNode(copyId)).toBeUndefined();
      }
      expect(graph.getNode(ordinaryTargetId)?.parentId).toBeNull();
      expect(
        moveNodeSpy.mock.calls.filter(
          ([movedId, parentId]) =>
            movedId === ordinaryTargetId &&
            copyIds.includes(parentId as string),
        ),
      ).toHaveLength(0);
      expect(snapshotGraph(graph)).toEqual(beforeGesture);
      expect(undo!.undoStack.length).toBe(undoBefore);

      const afterTerminal = snapshotGraph(graph);
      await handler.onPointerUp(
        pointerEvent('pointerup', {
          clientX: 1210,
          clientY: 150,
          altKey: true,
        }),
        canvas,
      );
      expect(snapshotGraph(graph)).toEqual(afterTerminal);
      expect(state.commit).not.toHaveBeenCalled();
      expect(undo!.undoStack.length).toBe(undoBefore);
      expect(snapshotGraph(graph)).toEqual(beforeGesture);
    } finally {
      moveNodeSpy.mockRestore();
      layer.destroy();
      undo?.destroy();
      ydoc?.destroy();
    }
  });

  it('cancels Alt-drag absorption and ignores its late pointerup', async () => {
    const sectionLabelPoint = { clientX: 100, clientY: 340 };
    const hitTestLabel = (x: number, y: number) =>
      x === sectionLabelPoint.clientX && y === sectionLabelPoint.clientY
        ? 'source-section'
        : null;
    const {
      graph,
      handler,
      state,
      selectedIds,
      canvas,
      ctx,
      pressKeydown,
      ydoc,
      undo,
    } = setup(['source-section'], {
      hitTestLabel,
      initializeHandler: false,
      undoable: true,
    });
    const sourceSection = {
      ...createNode('section', {
        transform: {
          x: 50,
          y: 350,
          width: 200,
          height: 200,
          rotation: 0,
        },
      }),
      id: 'source-section',
    };
    const target = {
      ...createNode('rect', {
        transform: {
          x: 600,
          y: 110,
          width: 40,
          height: 40,
          rotation: 0,
        },
      }),
      id: 'absorption-target',
    };
    graph.addNode(sourceSection);
    graph.addNode(target);
    undo!.clear();

    const layer = new InteractionLayer();
    layer.register(handler);
    layer.initAll(ctx);
    const beforeGesture = snapshotGraph(graph);
    const undoBefore = undo!.undoStack.length;

    try {
      layer.route(
        pointerEvent('pointerdown', {
          ...sectionLabelPoint,
          altKey: true,
        }),
        canvas,
      );
      layer.route(
        pointerEvent('pointermove', {
          clientX: 120,
          clientY: 360,
          altKey: true,
        }),
        canvas,
      );

      const copyId = [...selectedIds][0]!;
      expect(copyId).not.toBe(sourceSection.id);
      expect(graph.getNode(copyId)).toBeUndefined();

      layer.route(
        pointerEvent('pointermove', {
          clientX: 620,
          clientY: 60,
          altKey: true,
        }),
        canvas,
      );

      pressKeydown(
        new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }),
      );
      await drainInteractionTasks(ctx);

      expect(graph.getNode(copyId)).toBeUndefined();
      expect(graph.getNode(target.id)?.parentId).toBeNull();
      expect(snapshotGraph(graph)).toEqual(beforeGesture);
      expect(undo!.undoStack.length).toBe(undoBefore);

      const afterTerminal = snapshotGraph(graph);
      layer.route(
        pointerEvent('pointerup', {
          clientX: 620,
          clientY: 60,
          altKey: true,
        }),
        canvas,
      );
      await Promise.resolve();
      expect(snapshotGraph(graph)).toEqual(afterTerminal);
      expect(state.commit).not.toHaveBeenCalled();
      expect(undo!.undoStack.length).toBe(undoBefore);
      expect(snapshotGraph(graph)).toEqual(beforeGesture);
    } finally {
      layer.destroy();
      undo?.destroy();
      ydoc?.destroy();
    }
  });

  it('cancels Alt-drag without creating an undo action and ignores late pointerup', async () => {
    const labelPoint = { clientX: 450, clientY: 390 };
    const hitTestLabel = (x: number, y: number) =>
      x === labelPoint.clientX && y === labelPoint.clientY ? 'f' : null;
    const {
      graph,
      handler,
      state,
      selectedIds,
      canvas,
      presence,
      ctx,
      pressKeydown,
      ydoc,
      undo,
    } = setup(['f'], {
      hitTestLabel,
      initializeHandler: false,
      undoable: true,
    });
    const layer = new InteractionLayer();
    layer.register(handler);
    layer.initAll(ctx);

    const before = snapshotGraph(graph);

    try {
      layer.route(
        pointerEvent('pointerdown', { ...labelPoint, altKey: true }),
        canvas,
      );
      layer.route(
        pointerEvent('pointermove', {
          clientX: 470,
          clientY: 410,
          altKey: true,
        }),
        canvas,
      );
      layer.route(
        pointerEvent('pointermove', {
          clientX: 650,
          clientY: 650,
          altKey: true,
        }),
        canvas,
      );

      const stagedCopyId = [...selectedIds][0]!;
      const preview = vi
        .mocked(presence.setLocalPresence)
        .mock.calls.at(-1)?.[0];
      // Pressed at (450,390), released at (650,650): the copy travels
      // +200/+260 from the frame's (400,400), measured from the press.
      expect(preview?.overrides.get(stagedCopyId)?.transform).toMatchObject({
        x: 600,
        y: 660,
      });

      undo!.stopCapturing();
      pressKeydown(
        new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }),
      );
      await drainInteractionTasks(ctx);
      expect(graph.getNode(stagedCopyId)).toBeUndefined();

      layer.route(
        pointerEvent('pointerup', { clientX: 650, clientY: 650, altKey: true }),
        canvas,
      );
      await Promise.resolve();

      expect(state.commit).not.toHaveBeenCalled();
      expect(graph.getAllNodes()).toEqual(before);
    } finally {
      layer.destroy();
      undo?.destroy();
      ydoc?.destroy();
    }
  });

  it('routes Escape through InteractionLayer and cancels a path vertex drag', async () => {
    const { graph, handler, state, canvas, ctx, pressKeydown } = setup(
      ['path-1'],
      { editingPath: true, initializeHandler: false },
    );
    const layer = new InteractionLayer();
    layer.register(handler);
    layer.initAll(ctx);

    try {
      layer.route(
        pointerEvent('pointerdown', { clientX: 302, clientY: 2 }),
        canvas,
      );
      layer.route(
        pointerEvent('pointermove', { clientX: 322, clientY: 12 }),
        canvas,
      );

      pressKeydown(
        new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }),
      );
      await drainInteractionTasks(ctx);

      layer.route(
        pointerEvent('pointerup', { clientX: 322, clientY: 12 }),
        canvas,
      );

      expect(state.commit).not.toHaveBeenCalled();
      expect(
        graph.getNode('path-1')?.components.path?.subPaths[0]?.vertices[0],
      ).toMatchObject({ x: 0, y: 0 });
    } finally {
      layer.destroy();
    }
  });

  it('routes Escape through InteractionLayer and cancels scale', async () => {
    const { graph, handler, state, canvas, ctx, pressKeydown } = setup(['a'], {
      initializeHandler: false,
    });
    const layer = new InteractionLayer();
    layer.register(handler);
    layer.initAll(ctx);

    try {
      layer.route(
        pointerEvent('pointerdown', {
          clientX: 100,
          clientY: 50,
          metaKey: true,
        }),
        canvas,
      );
      layer.route(
        pointerEvent('pointermove', {
          clientX: 120,
          clientY: 50,
          metaKey: true,
        }),
        canvas,
      );

      pressKeydown(
        new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }),
      );
      await drainInteractionTasks(ctx);

      expect(state.commit).not.toHaveBeenCalled();
      expect(graph.getNode('a')?.components.transform.width).toBe(100);
    } finally {
      layer.destroy();
    }
  });

  it('cancels a node drag and restores committed geometry', async () => {
    const { graph, handler, canvas, state } = setup(['a']);

    handler.onPointerDown(
      pointerEvent('pointerdown', { clientX: 50, clientY: 50 }),
      canvas,
    );
    handler.onPointerMove(
      pointerEvent('pointermove', { clientX: 90, clientY: 70 }),
      canvas,
    );

    const resolution = handler.onEscape(escapeContext(canvas, 90, 70));
    await resolution.task;

    expect(graph.getNode('a')?.components.transform).toMatchObject({
      x: 0,
      y: 0,
    });
    expect(state.commit).not.toHaveBeenCalled();
    expect(resolution.releasePointer).toBe(true);
  });

  it('cancels resize and rotate gestures', async () => {
    const resize = setup(['a']);
    resize.handler.onPointerDown(
      pointerEvent('pointerdown', { clientX: 100, clientY: 50 }),
      resize.canvas,
    );
    resize.handler.onPointerMove(
      pointerEvent('pointermove', { clientX: 120, clientY: 50 }),
      resize.canvas,
    );
    await resize.handler.onEscape(escapeContext(resize.canvas, 120, 50)).task;
    expect(resize.graph.getNode('a')?.components.transform.width).toBe(100);
    expect(resize.state.commit).not.toHaveBeenCalled();

    const rotate = setup(['a']);
    rotate.handler.onPointerDown(
      pointerEvent('pointerdown', { clientX: -6, clientY: -6 }),
      rotate.canvas,
    );
    rotate.handler.onPointerMove(
      pointerEvent('pointermove', { clientX: 50, clientY: -50 }),
      rotate.canvas,
    );
    await rotate.handler.onEscape(escapeContext(rotate.canvas, 50, -50)).task;
    expect(rotate.graph.getNode('a')?.components.transform.rotation).toBe(0);
    expect(rotate.state.commit).not.toHaveBeenCalled();
  });

  it('cancels a corner-radius adjustment', async () => {
    const { graph, handler, canvas, state } = setup(['a']);
    graph.updateComponent('a', 'cornerRadius', {
      cornerRadius: uniformValue(0),
    });

    handler.onPointerDown(
      pointerEvent('pointerdown', { clientX: 16, clientY: 16 }),
      canvas,
    );
    handler.onPointerMove(
      pointerEvent('pointermove', { clientX: 36, clientY: 36 }),
      canvas,
    );
    await handler.onEscape(escapeContext(canvas, 36, 36)).task;

    expect(graph.getNode('a')?.components.cornerRadius?.cornerRadius).toEqual(
      uniformValue(0),
    );
    expect(state.commit).not.toHaveBeenCalled();
  });

  it('consumes Escape without ending an active marquee', () => {
    const { handler, canvas } = setup();
    handler.onPointerDown(
      pointerEvent('pointerdown', { clientX: 700, clientY: 500 }),
      canvas,
    );
    handler.onPointerMove(
      pointerEvent('pointermove', { clientX: 750, clientY: 550 }),
      canvas,
    );

    const resolution = handler.onEscape(escapeContext(canvas, 750, 550));

    expect(resolution).toEqual({ handled: true, releasePointer: false });
    expect(handler.marquee).not.toBeNull();
  });

  it('clears a pending Shift-toggle without changing selection', () => {
    const { handler, selectedIds, canvas } = setup(['b']);
    handler.onPointerDown(
      pointerEvent('pointerdown', { clientX: 50, clientY: 50, shiftKey: true }),
      canvas,
    );

    const resolution = handler.onEscape(escapeContext(canvas, 50, 50));

    expect(resolution).toEqual({ handled: true, releasePointer: true });
    expect(selectedIds).toEqual(new Set(['b']));
    handler.onPointerUp(
      pointerEvent('pointerup', { clientX: 50, clientY: 50 }),
      canvas,
    );
    expect(selectedIds).toEqual(new Set(['b']));
  });

  it('opens concrete parents, the instance root, and a logical child one level at a time', async () => {
    const harness = setup();
    const { graph, handler, state, canvas, ctx } = harness;
    const layerId = componentLayerId('label');
    const set = {
      ...createNode('frame', {
        transform: {
          x: 1000,
          y: 1000,
          width: 100,
          height: 100,
          rotation: 0,
        },
        componentSet: {
          defaultVariantId: 'component-variant',
          variantAxes: [],
        },
      }),
      id: 'component-set',
    };
    const variant = {
      ...createNode('frame', {
        transform: {
          x: 1000,
          y: 1000,
          width: 100,
          height: 100,
          rotation: 0,
        },
        componentVariant: { coordinates: {} },
      }),
      id: 'component-variant',
    };
    const source = {
      ...createNode('rect', {
        transform: { x: 10, y: 10, width: 40, height: 40, rotation: 0 },
        componentLayer: { id: layerId },
      }),
      id: 'component-label',
    };
    const instance = {
      ...createNode('frame', {
        transform: { x: 50, y: 0, width: 100, height: 100, rotation: 0 },
        instance: { componentSetId: set.id, variantId: variant.id },
        instanceOverrides: { properties: [] },
      }),
      id: 'component-instance',
    };
    const outerFrame = {
      ...createNode('frame', {
        transform: { x: 400, y: 0, width: 220, height: 140, rotation: 0 },
      }),
      id: 'outer-frame',
    };
    const innerFrame = {
      ...createNode('frame', {
        transform: { x: 50, y: 0, width: 150, height: 120, rotation: 0 },
      }),
      id: 'inner-frame',
    };
    graph.addNode(set);
    graph.addNode(variant, set.id);
    graph.addNode(source, variant.id);
    graph.addNode(outerFrame);
    graph.addNode(innerFrame, outerFrame.id);
    graph.addNode(instance, innerFrame.id);
    const componentIndex: ComponentIndexReader = {
      resolveComponentSet: ({ pageId, nodeId }) =>
        pageId === 'page-1' && nodeId === set.id
          ? { address: { pageId, nodeId }, node: set, scene: graph }
          : undefined,
      getComponentSet: ({ pageId, nodeId }) =>
        pageId === 'page-1' && nodeId === set.id
          ? graph.getNode(set.id)
          : undefined,
      getVariant: ({ pageId, componentSetId, variantId }) =>
        pageId === 'page-1' &&
        componentSetId === set.id &&
        variantId === variant.id
          ? graph.getNode(variant.id)
          : undefined,
      getVariantLayer: ({ pageId, componentSetId, variantId, layerPath }) =>
        pageId === 'page-1' &&
        componentSetId === set.id &&
        variantId === variant.id &&
        layerPath.length === 1 &&
        layerPath[0] === layerId
          ? graph.getNode(source.id)
          : undefined,
      getInstances: () => [],
    };
    state.getComponentIndex = () => componentIndex;
    reconcileSpatialIndex(graph, ctx.spatialIndex, new Set(['__all__']));
    const target = {
      kind: 'instance-layer' as const,
      instanceId: instance.id,
      layerPath: [layerId],
    };

    handler.onPointerDown(
      pointerEvent('pointerdown', { clientX: 530, clientY: 30 }),
      canvas,
    );
    await handler.onPointerUp(
      pointerEvent('pointerup', { clientX: 530, clientY: 30 }),
      canvas,
    );
    expect(state.select).toHaveBeenLastCalledWith(
      [nodeSceneTarget(innerFrame.id)],
      'preview',
    );

    handler.onPointerDown(
      pointerEvent('pointerdown', { clientX: 530, clientY: 30 }),
      canvas,
    );
    await handler.onPointerUp(
      pointerEvent('pointerup', { clientX: 530, clientY: 30 }),
      canvas,
    );
    expect(state.select).toHaveBeenLastCalledWith(
      [nodeSceneTarget(instance.id)],
      'preview',
    );

    handler.onPointerMove(
      pointerEvent('pointermove', { clientX: 530, clientY: 30 }),
      canvas,
    );
    expect(state.setHovered).toHaveBeenLastCalledWith(
      nodeSceneTarget(instance.id),
    );

    handler.onPointerDown(
      pointerEvent('pointerdown', { clientX: 530, clientY: 30 }),
      canvas,
    );
    await handler.onPointerUp(
      pointerEvent('pointerup', { clientX: 530, clientY: 30 }),
      canvas,
    );
    expect(state.select).toHaveBeenLastCalledWith(
      [nodeSceneTarget(instance.id)],
      'preview',
    );
    handler.onPointerDown(
      pointerEvent('pointerdown', { clientX: 530, clientY: 30 }),
      canvas,
    );
    expect(state.select).toHaveBeenLastCalledWith(
      [nodeSceneTarget(instance.id)],
      'preview',
    );
    await handler.onPointerUp(
      pointerEvent('pointerup', { clientX: 530, clientY: 30 }),
      canvas,
    );
    expect(state.select).toHaveBeenLastCalledWith([target], 'preview');
  });

  it('points at a hairline inside an instance from exactly where it points at one outside', () => {
    // The user cannot see the boundary of a component instance while pointing,
    // so the boundary must not change what pointing costs. TWO identical
    // hairlines, 80 × 1 (one a logical layer inside an instance, the other an
    // ordinary node on open canvas) and the same near miss below each.
    const harness = setup(['component-instance']);
    const { graph, handler, state, canvas, ctx } = harness;
    const layerId = componentLayerId('hairline');
    const hairline = (x: number, y: number) => ({
      transform: { x, y, width: 80, height: 1, rotation: 0 },
    });
    const set = {
      ...createNode('frame', {
        transform: { x: 1000, y: 1000, width: 100, height: 100, rotation: 0 },
        componentSet: {
          defaultVariantId: 'component-variant',
          variantAxes: [],
        },
      }),
      id: 'component-set',
    };
    const variant = {
      ...createNode('frame', {
        transform: { x: 1000, y: 1000, width: 100, height: 100, rotation: 0 },
        componentVariant: { coordinates: {} },
      }),
      id: 'component-variant',
    };
    const source = {
      ...createNode('line', {
        ...hairline(10, 50),
        componentLayer: { id: layerId },
      }),
      id: 'component-hairline',
    };
    const instance = {
      ...createNode('frame', {
        transform: { x: 300, y: 300, width: 100, height: 100, rotation: 0 },
        instance: { componentSetId: set.id, variantId: variant.id },
        instanceOverrides: { properties: [] },
      }),
      id: 'component-instance',
    };
    // The ordinary twin: the same hairline, on open canvas.
    const plainHairline = {
      ...createNode('line', hairline(610, 350)),
      id: 'plain-hairline',
    };
    graph.addNode(set);
    graph.addNode(variant, set.id);
    graph.addNode(source, variant.id);
    graph.addNode(instance);
    graph.addNode(plainHairline);
    const componentIndex: ComponentIndexReader = {
      resolveComponentSet: ({ pageId, nodeId }) =>
        pageId === 'page-1' && nodeId === set.id
          ? { address: { pageId, nodeId }, node: set, scene: graph }
          : undefined,
      getComponentSet: ({ pageId, nodeId }) =>
        pageId === 'page-1' && nodeId === set.id
          ? graph.getNode(set.id)
          : undefined,
      getVariant: ({ pageId, componentSetId, variantId }) =>
        pageId === 'page-1' &&
        componentSetId === set.id &&
        variantId === variant.id
          ? graph.getNode(variant.id)
          : undefined,
      getVariantLayer: ({ pageId, componentSetId, variantId, layerPath }) =>
        pageId === 'page-1' &&
        componentSetId === set.id &&
        variantId === variant.id &&
        layerPath.length === 1 &&
        layerPath[0] === layerId
          ? graph.getNode(source.id)
          : undefined,
      getInstances: () => [],
    };
    state.getComponentIndex = () => componentIndex;
    reconcileSpatialIndex(graph, ctx.spatialIndex, new Set(['__all__']));

    // Each hairline draws a 1-unit centred stroke down the middle of its box,
    // so both paint down to y = 351 exactly. Four units below that is a near
    // miss; seven is past the allowance.
    const nearMiss = 355;
    const beyond = 358;
    const layerTarget = {
      kind: 'instance-layer',
      instanceId: instance.id,
      layerPath: [layerId],
    };

    handler.onPointerMove(
      pointerEvent('pointermove', { clientX: 650, clientY: nearMiss }),
      canvas,
    );
    expect(state.setHovered).toHaveBeenLastCalledWith(
      nodeSceneTarget(plainHairline.id),
    );

    handler.onPointerMove(
      pointerEvent('pointermove', {
        clientX: 350,
        clientY: nearMiss,
        ...(isApplePlatformUA(navigator.userAgent)
          ? { metaKey: true }
          : { ctrlKey: true }),
      }),
      canvas,
    );
    expect(state.setHovered).toHaveBeenLastCalledWith(layerTarget);

    // Past the allowance the layer is not reached, and the reading above is a
    // reach rather than a blanket claim on everything inside the instance: the
    // pointer is on the instance body, and hover says the instance. (The twin's
    // own outer bound is pinned beside it, in `hitTestGrab`'s suite.)
    handler.onPointerMove(
      pointerEvent('pointermove', { clientX: 350, clientY: beyond }),
      canvas,
    );
    expect(state.setHovered).toHaveBeenLastCalledWith(
      nodeSceneTarget(instance.id),
    );
  });
});

describe('SelectionHandler Auto Layout spacing', () => {
  it('starts a spacing edit from the already resolved press state', async () => {
    const t = spacing();
    setInteractionCostRecording(true);
    beginInteractionOps();
    await send(t, 'pointerdown', 410, 500);
    const ops = drainInteractionOps();
    setInteractionCostRecording(false);

    // The arbitration result is handed to the spacing gesture. Keep the old
    // four-read ceiling: doing less work must not fail this regression check.
    expect(ops.effectiveSceneGraph ?? 0).toBeLessThanOrEqual(4);
    expect(t.handler.autoLayoutPointer?.activeHit?.handle.id).toBe(
      'padding:left',
    );
    t.handler.destroy();
  });

  it('does not let a label that yields to the content under it outrank a spacing knob', async () => {
    const t = spacing();
    t.graph.addNode(
      {
        ...createNode('frame', {
          transform: { x: 0, y: 0, width: 50, height: 50 },
        }),
        id: 'other',
      },
      null,
    );
    const originalPlugin = t.ctx.getPlugin;
    t.ctx.getPlugin = (name) =>
      name === 'containerLabels'
        ? ({
            hitTestLabel: () => ({ nodeId: 'other', distancePx: 0 }),
          } as never)
        : originalPlugin(name);
    // Off the knob centre but within its reach, so a label at distance 0
    // would otherwise be the nearer target.
    let press: { x: number; y: number } | null = null;
    // Away from the frame's left edge, where its resize handle would win.
    for (let dy = -8; dy <= 8 && !press; dy++)
      for (let dx = -2; dx <= 6 && !press; dx++) {
        const point = { x: 410 + dx, y: 500 + dy };
        const hit = resolveAutoLayoutCanvasState(t.ctx, point)?.editHit;
        if (
          hit?.handle.id === 'padding:left' &&
          hit.distancePx > 0 &&
          hit.knobDistancePx <= 8
        )
          press = point;
      }
    expect(press).not.toBeNull();
    await send(t, 'pointerdown', press!.x, press!.y);
    expect(t.handler.autoLayoutPointer?.activeHit?.handle.id).toBe(
      'padding:left',
    );
    t.handler.destroy();
  });

  function spacing(
    gap = 20,
    direction: 'horizontal' | 'vertical' = 'horizontal',
  ) {
    const test = setup(['f'], { undoable: true });
    test.ctx.interactionSurface = document.createElement('div');
    document.body.append(test.ctx.interactionSurface);
    test.graph.updateComponent('f', 'transform', {
      x: 400,
      y: 400,
      width: 300,
      height: 200,
    });
    test.graph.updateComponent('f', 'children', {
      flexLayout: {
        ...DEFAULT_FLEX_LAYOUT,
        direction,
        sizing: { horizontal: 'fixed', vertical: 'fixed' },
        padding: { top: 20, right: 20, bottom: 20, left: 20 },
        distribution: { mode: 'packed', gap },
      },
    });
    for (const id of ['c', 'd'])
      test.graph.addNode(
        {
          ...createNode('rect', {
            transform: { width: 70, height: 60 },
          }),
          id,
        },
        'f',
      );
    materializeSceneGeometry(test.graph, ['f']);
    reconcileSpatialIndex(
      test.graph,
      test.ctx.spatialIndex,
      new Set(['__all__']),
    );
    test.undo!.clear();
    return test;
  }
  function disposeSpacing(test: Setup): void {
    test.handler.destroy();
    test.ctx.interactionSurface?.remove();
    test.undo?.destroy();
    test.graph.destroy();
    test.ydoc?.destroy();
  }
  const padding = (test: Setup) =>
    test.ctx.localScene.getEffectiveNode('f')!.components.children!.flexLayout!
      .padding;
  function send(
    test: Setup,
    type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel',
    x: number,
    y: number,
    modifiers = {},
  ) {
    return test.handler[
      type === 'pointerdown'
        ? 'onPointerDown'
        : type === 'pointermove'
          ? 'onPointerMove'
          : 'onPointerUp'
    ](
      pointerEvent(type, { clientX: x, clientY: y, ...modifiers }),
      test.canvas,
    );
  }
  it.each(['vertical', 'horizontal'] as const)(
    'moves the whole selection from a %s spacing knob position',
    async (direction) => {
      const t = spacing(20, direction);
      const gap = resolveAutoLayoutCanvasState(t.ctx, { x: 450, y: 450 })!
        .geometry.gapHandles[0]!;
      const { x, y } = gap.position;
      expect(
        resolveAutoLayoutCanvasState(t.ctx, gap.position)?.editHit?.handle.id,
      ).toBe(gap.id);
      t.state.select([nodeSceneTarget('a'), nodeSceneTarget('f')], 'preview');

      await send(t, 'pointermove', x, y);
      expect(t.handler.autoLayoutPointer?.target ?? null).toBeNull();
      await send(t, 'pointerdown', x, y);
      expect(t.handler.autoLayoutPointer?.activeHit ?? null).toBeNull();
      await send(t, 'pointermove', x + 67, y + 52);
      await send(t, 'pointerup', x + 67, y + 52);

      const a = t.graph.getNode('a')!.components.transform;
      const f = t.graph.getNode('f')!.components.transform;
      expect(a.x).toBeGreaterThan(0);
      expect(a.y).toBeGreaterThan(0);
      expect({ x: f.x - 400, y: f.y - 400 }).toEqual({ x: a.x, y: a.y });
      expect(t.selectedIds).toEqual(new Set(['a', 'f']));
      expect(padding(t)).toEqual({ top: 20, right: 20, bottom: 20, left: 20 });
      expect(t.graph.getChildIds('f')).toEqual(['c', 'd']);
      expect(t.undo!.undoStack).toHaveLength(1);
      t.handler.destroy();
    },
  );
  it('rejects direct spacing presses on either band away from its knob', () => {
    const t = spacing();
    try {
      for (const [id, x, y] of [
        ['padding:left', 410, 425],
        ['gap:main:0:1', 500, 425],
      ] as const) {
        const interaction = new AutoLayoutSpacingInteraction(t.ctx, () => {});
        const point = { x, y };
        const picked = resolveAutoLayoutCanvasState(t.ctx, point)!.hit!;
        expect(picked.handle.id).toBe(id);
        expect(
          interaction.onPointerDown(
            pointerEvent('pointerdown', { clientX: x, clientY: y }),
            point,
            t.canvas.getBoundingClientRect(),
            picked,
          ),
        ).toBe(false);
        expect(interaction.activeHit).toBeNull();
        expect(t.undo!.undoStack).toHaveLength(0);
      }
    } finally {
      disposeSpacing(t);
    }
  });
  it.each([
    ['padding:left', 410, 425],
    ['gap:main:0:1', 500, 425],
  ] as const)(
    'highlights the %s band without making its body a spacing drag target',
    async (id, x, y) => {
      const t = spacing();
      await send(t, 'pointermove', x, y);
      expect(t.handler.autoLayoutPointer?.target?.handle.id).toBe(id);
      await send(t, 'pointerdown', x, y);
      expect(t.handler.autoLayoutPointer?.activeHit).toBeNull();
      await send(t, 'pointermove', x + 16, y);
      expect(padding(t)).toEqual({ top: 20, right: 20, bottom: 20, left: 20 });
      expect(
        t.ctx.localScene.getEffectiveNode('f')!.components.children!.flexLayout!
          .distribution.gap,
      ).toBe(20);
      await send(t, 'pointerup', x + 16, y);
      expect(t.ctx.interactionSurface!.querySelector('input')).toBeNull();
      t.handler.destroy();
    },
  );
  // User-verified contract (2026-10-19): the knob follows the cursor.
  // Fixed trailing padding grows inward; Hug trailing padding grows outward.
  // Literal drag examples are intentional: do not derive this oracle from
  // the gesture's sign calculation. Leading-side behavior remains unchanged.
  const paddingGrowthDrag = {
    left: { fixed: { x: 14, y: 0 }, hug: { x: 14, y: 0 } },
    right: { fixed: { x: -14, y: 0 }, hug: { x: 14, y: 0 } },
    top: { fixed: { x: 0, y: 14 }, hug: { x: 0, y: 14 } },
    bottom: { fixed: { x: 0, y: -14 }, hug: { x: 0, y: 14 } },
  } as const;
  const paddingAxes = (['horizontal', 'vertical'] as const).flatMap(
    (direction) =>
      (['fixed', 'hug'] as const).flatMap((horizontal) =>
        (['fixed', 'hug'] as const).map((vertical) => ({
          direction,
          horizontal,
          vertical,
        })),
      ),
  );
  it.each(paddingAxes)(
    '$direction $horizontal/$vertical: each padding side follows its own sizing axis',
    async ({ direction, horizontal, vertical }) => {
      const t = spacing(20, direction);
      const layout = t.graph.getNode('f')!.components.children!.flexLayout!;
      t.graph.updateComponent('f', 'children', {
        flexLayout: { ...layout, sizing: { horizontal, vertical } },
      });
      materializeSceneGeometry(t.graph, ['f']);
      reconcileSpatialIndex(t.graph, t.ctx.spatialIndex, new Set(['__all__']));
      t.undo!.clear();
      const startingTransform = {
        ...t.graph.getNode('f')!.components.transform,
      };
      try {
        for (const side of ['left', 'right', 'top', 'bottom'] as const) {
          const knob = () =>
            resolveSelectedAutoLayoutCanvasState(
              t.ctx,
            )!.geometry.paddingHandles.find((handle) => handle.side === side)!
              .position;
          const before = knob();
          const extent =
            side === 'left' || side === 'right' ? 'width' : 'height';
          const sizing = extent === 'width' ? horizontal : vertical;
          const growthDrag = paddingGrowthDrag[side][sizing];
          const dx = Math.sign(growthDrag.x);
          const dy = Math.sign(growthDrag.y);
          const originalSize =
            t.ctx.localScene.getEffectiveNode('f')!.components.transform[
              extent
            ];
          await send(t, 'pointerdown', before.x, before.y);
          expect(t.handler.autoLayoutPointer?.activeHit?.handle.id).toBe(
            `padding:${side}`,
          );
          await send(t, 'pointermove', before.x + dx * 14, before.y + dy * 14);
          expect(padding(t)[side]).toBe(34);
          expect(
            t.ctx.localScene.getEffectiveNode('f')!.components.transform[
              extent
            ],
          ).toBe(originalSize + (sizing === 'hug' ? 14 : 0));
          const after = knob();
          expect(Math.sign(after.x - before.x)).toBe(dx);
          expect(Math.sign(after.y - before.y)).toBe(dy);
          expect(
            t.graph.getNode('f')!.components.children!.flexLayout!.padding[
              side
            ],
          ).toBe(20);
          await send(t, 'pointermove', before.x - dx * 8, before.y - dy * 8);
          expect(padding(t)[side]).toBe(12);
          await send(t, 'pointermove', before.x + dx * 14, before.y + dy * 14);
          await send(t, 'pointerup', before.x + dx * 14, before.y + dy * 14);
          expect(
            t.graph.getNode('f')!.components.children!.flexLayout!.padding[
              side
            ],
          ).toBe(34);
          expect(t.undo!.undoStack).toHaveLength(1);
          t.undo!.undo();
          expect(padding(t)).toEqual({
            top: 20,
            right: 20,
            bottom: 20,
            left: 20,
          });
          expect(t.undo!.undoStack).toHaveLength(0);
          expect(t.graph.getNode('f')!.components.transform).toEqual(
            startingTransform,
          );
          expect(t.handler.autoLayoutPointer?.activeHit ?? null).toBeNull();
          t.undo!.clear();
        }
      } finally {
        disposeSpacing(t);
      }
    },
  );
  it.each(['horizontal', 'vertical'] as const)(
    'a filled %s axis retains Fixed padding direction even when its own container hugs',
    async (axis) => {
      const t = spacing();
      t.graph.addNode({
        ...createNode('frame', {
          transform: { x: 200, y: 200, width: 500, height: 400 },
          children: {
            flexLayout: {
              ...DEFAULT_FLEX_LAYOUT,
              sizing: { horizontal: 'fixed', vertical: 'fixed' },
              padding: { top: 20, right: 20, bottom: 20, left: 20 },
            },
          },
        }),
        id: 'parent',
      });
      t.graph.moveNode('f', 'parent');
      const own = t.graph.getNode('f')!.components.children!.flexLayout!;
      t.graph.updateComponent('f', 'children', {
        flexLayout: { ...own, sizing: { horizontal: 'hug', vertical: 'hug' } },
      });
      t.graph.updateComponent('f', 'layoutChild', {
        ...DEFAULT_FLEX_ITEM_LAYOUT,
        sizing: {
          horizontal: axis === 'horizontal' ? 'fill' : 'fixed',
          vertical: axis === 'vertical' ? 'fill' : 'fixed',
        },
      });
      materializeSceneGeometry(t.graph, ['parent']);
      reconcileSpatialIndex(t.graph, t.ctx.spatialIndex, new Set(['__all__']));
      t.undo!.clear();
      const side = axis === 'horizontal' ? 'right' : 'bottom';
      const start = resolveSelectedAutoLayoutCanvasState(
        t.ctx,
      )!.geometry.paddingHandles.find(
        (handle) => handle.side === side,
      )!.position;
      const extent = axis === 'horizontal' ? 'width' : 'height';
      const beforeExtent =
        t.ctx.localScene.getEffectiveNode('f')!.components.transform[extent];
      await send(t, 'pointerdown', start.x, start.y);
      await send(
        t,
        'pointermove',
        start.x - (axis === 'horizontal' ? 14 : 0),
        start.y - (axis === 'vertical' ? 14 : 0),
      );
      expect(padding(t)[side]).toBe(34);
      expect(
        t.ctx.localScene.getEffectiveNode('f')!.components.transform[extent],
      ).toBe(beforeExtent);
      await send(t, 'pointercancel', start.x, start.y);
      expect(padding(t)[side]).toBe(20);
      t.handler.destroy();
    },
  );
  it('previews padding in local axes and commits exactly one undo', async () => {
    const t = spacing();
    await send(t, 'pointerdown', 410, 500);
    await send(t, 'pointermove', 424, 500);
    expect(padding(t).left).toBe(34);
    expect(
      t.graph.getNode('f')!.components.children!.flexLayout!.padding.left,
    ).toBe(20);
    await send(t, 'pointermove', 430, 500);
    await send(t, 'pointerup', 430, 500);
    expect(padding(t).left).toBe(40);
    expect(t.undo!.undoStack).toHaveLength(1);
    t.undo!.undo();
    expect(padding(t).left).toBe(20);
    t.handler.destroy();
  });
  it.each([
    [{ altKey: true }, { top: 20, right: 34, bottom: 20, left: 34 }],
    [
      { altKey: true, shiftKey: true },
      { top: 34, right: 34, bottom: 34, left: 34 },
    ],
    [{ shiftKey: true }, { top: 20, right: 20, bottom: 20, left: 30 }],
  ])('edits padding sides with modifiers %j', async (modifiers, expected) => {
    const t = spacing();
    await send(t, 'pointerdown', 410, 500, modifiers);
    await send(t, 'pointermove', 424, 500, modifiers);
    expect(padding(t)).toEqual(expected);
    await send(t, 'pointercancel', 424, 500);
    expect(padding(t).left).toBe(20);
    expect(t.undo!.undoStack).toHaveLength(0);
    t.handler.destroy();
  });
  it('selects the padding input value, commits on Enter, and closes on deselection', async () => {
    const t = spacing();
    await send(t, 'pointerdown', 410, 500);
    await send(t, 'pointerup', 410, 500);
    const input = t.ctx.interactionSurface!.querySelector('input')!;
    expect(input.type).toBe('text');
    expect(input.inputMode).toBe('decimal');
    expect([input.selectionStart, input.selectionEnd]).toEqual([
      0,
      input.value.length,
    ]);
    input.value = '31.25';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(padding(t).left).toBe(31.25);
    input.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
    );
    await t.ctx.interactionTasks.beginReset();
    t.ctx.interactionTasks.endReset();
    expect(
      t.graph.getNode('f')!.components.children!.flexLayout!.padding.left,
    ).toBe(31.25);
    expect(t.ctx.interactionSurface!.querySelector('input')).toBeNull();
    await send(t, 'pointerdown', 415.625, 500);
    await send(t, 'pointerup', 415.625, 500);
    t.state.clearSelection();
    expect(t.ctx.interactionSurface!.querySelector('input')).toBeNull();
    t.handler.destroy();
  });
  it.each([
    [{ altKey: true }, { top: 20, right: 31, bottom: 20, left: 31 }],
    [
      { altKey: true, shiftKey: true },
      { top: 31, right: 31, bottom: 31, left: 31 },
    ],
  ])(
    'a click with %j types into the same padding sides a drag edits',
    async (modifiers, expected) => {
      const t = spacing();
      await send(t, 'pointerdown', 410, 500, modifiers);
      await send(t, 'pointerup', 410, 500);
      const input = t.ctx.interactionSurface!.querySelector('input')!;
      input.value = '31';
      input.dispatchEvent(new Event('input'));
      expect(padding(t)).toEqual(expected);
      input.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
      );
      await t.ctx.interactionTasks.beginReset();
      t.ctx.interactionTasks.endReset();
      expect(
        t.graph.getNode('f')!.components.children!.flexLayout!.padding,
      ).toEqual(expected);
      t.handler.destroy();
    },
  );
  it.each(['blur', 'canvas press'])(
    'commits a typed padding value exactly once on %s',
    async (reason) => {
      const t = spacing();
      await send(t, 'pointerdown', 410, 500);
      await send(t, 'pointerup', 410, 500);
      const input = t.ctx.interactionSurface!.querySelector('input')!;
      input.value = '27';
      input.dispatchEvent(new Event('input'));
      if (reason === 'blur') input.dispatchEvent(new Event('blur'));
      else await send(t, 'pointerdown', 550, 500);
      input.dispatchEvent(new Event('blur'));
      await t.ctx.interactionTasks.beginReset();
      t.ctx.interactionTasks.endReset();
      expect(t.ctx.interactionSurface!.querySelector('input')).toBeNull();
      expect(
        t.graph.getNode('f')!.components.children!.flexLayout!.padding.left,
      ).toBe(27);
      expect(t.undo!.undoStack).toHaveLength(1);
      t.handler.destroy();
    },
  );
  it('Enter commits once even when removal later blurs the input', async () => {
    const t = spacing();
    await send(t, 'pointerdown', 410, 500);
    await send(t, 'pointerup', 410, 500);
    const input = t.ctx.interactionSurface!.querySelector('input')!;
    input.value = '26';
    input.dispatchEvent(new Event('input'));
    input.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
    );
    input.dispatchEvent(new Event('blur'));
    await t.ctx.interactionTasks.beginReset();
    t.ctx.interactionTasks.endReset();
    expect(
      t.graph.getNode('f')!.components.children!.flexLayout!.padding.left,
    ).toBe(26);
    expect(t.undo!.undoStack).toHaveLength(1);
    t.handler.destroy();
  });
  it('blur without a typed value cancels the inline padding input', async () => {
    const t = spacing();
    await send(t, 'pointerdown', 410, 500, { altKey: true });
    await send(t, 'pointerup', 410, 500);
    const input = t.ctx.interactionSurface!.querySelector('input')!;
    input.dispatchEvent(new Event('blur'));
    expect(t.ctx.interactionSurface!.querySelector('input')).toBeNull();
    expect(t.ctx.localScene.isEmpty()).toBe(true);
    expect(t.undo!.undoStack).toHaveLength(0);
    t.handler.destroy();
  });
  it.each([20, 0, -20])(
    'drags a signed gap %i over child overlap without opening an input',
    async (gap) => {
      const t = spacing(gap);
      const x = 490 + gap / 2;
      await send(t, 'pointerdown', x, 450);
      await send(t, 'pointermove', x + 13, 450);
      expect(
        t.ctx.localScene.getEffectiveNode('f')!.components.children!.flexLayout!
          .distribution.gap,
      ).toBe(gap + 13);
      await send(t, 'pointerup', x + 13, 450);
      expect(t.undo!.undoStack).toHaveLength(1);
      expect(t.ctx.interactionSurface!.querySelector('input')).toBeNull();
      t.handler.destroy();
    },
  );
  it.each([20, -20])(
    'clicks the gap %i knob to type a signed value, committed as one undo',
    async (gap) => {
      const t = spacing(gap);
      const x = 490 + gap / 2;
      const readGap = () =>
        t.ctx.localScene.getEffectiveNode('f')!.components.children!.flexLayout!
          .distribution.gap;
      await send(t, 'pointerdown', x, 450);
      await send(t, 'pointerup', x, 450);
      const input = t.ctx.interactionSurface!.querySelector('input')!;
      expect(input.getAttribute('aria-label')).toBe('Auto layout gap');
      expect(input.value).toBe(String(gap));
      input.value = '-7.5';
      input.dispatchEvent(new Event('input'));
      expect(readGap()).toBe(-7.5);
      input.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
      );
      await t.ctx.interactionTasks.beginReset();
      t.ctx.interactionTasks.endReset();
      expect(t.ctx.interactionSurface!.querySelector('input')).toBeNull();
      expect(
        t.graph.getNode('f')!.components.children!.flexLayout!.distribution.gap,
      ).toBe(-7.5);
      expect(t.undo!.undoStack).toHaveLength(1);
      t.undo!.undo();
      expect(readGap()).toBe(gap);
      t.handler.destroy();
    },
  );
  it('Escape in the gap input restores the gap and records nothing', async () => {
    const t = spacing();
    await send(t, 'pointerdown', 500, 450);
    await send(t, 'pointerup', 500, 450);
    const input = t.ctx.interactionSurface!.querySelector('input')!;
    input.value = '44';
    input.dispatchEvent(new Event('input'));
    input.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    expect(t.ctx.interactionSurface!.querySelector('input')).toBeNull();
    expect(
      t.ctx.localScene.getEffectiveNode('f')!.components.children!.flexLayout!
        .distribution.gap,
    ).toBe(20);
    expect(t.undo!.undoStack).toHaveLength(0);
    t.handler.destroy();
  });
  it('chooses the nearer resize handle where spacing hit slop overlaps it', async () => {
    const t = spacing();
    await send(t, 'pointerdown', 400, 500);
    await send(t, 'pointermove', 390, 500);
    await send(t, 'pointerup', 390, 500);
    expect(padding(t).left).toBe(20);
    expect(t.graph.getNode('f')!.components.transform.width).toBeGreaterThan(
      300,
    );
    t.handler.destroy();
  });
  it('chooses padding over a farther label within its hit slop', async () => {
    const t = spacing();
    const original = t.ctx.getPlugin;
    t.ctx.getPlugin = (name) =>
      name === 'containerLabels'
        ? ({ hitTestLabel: () => ({ nodeId: 'f', distancePx: 6 }) } as never)
        : original(name);
    await send(t, 'pointerdown', 410, 500);
    await send(t, 'pointermove', 425, 500);
    expect(padding(t).left).toBe(35);
    await send(t, 'pointercancel', 425, 500);
    t.handler.destroy();
  });
  it('chooses the nearer corner-radius circle over padding slop', async () => {
    const t = spacing();
    t.graph.updateComponent('f', 'transform', { width: 40, height: 100 });
    await send(t, 'pointerdown', 420, 414);
    await send(t, 'pointermove', 428, 428);
    await send(t, 'pointerup', 428, 428);
    expect(padding(t).top).toBe(20);
    expect(
      t.graph.getNode('f')!.components.cornerRadius!.cornerRadius,
    ).not.toEqual(uniformValue(0));
    t.handler.destroy();
  });

  function trackCursor(test: Setup) {
    const cursor = { current: null as string | null };
    const original = test.ctx.getPlugin;
    test.ctx.getPlugin = (name) =>
      name === 'cursorManager'
        ? ({
            setTemporary: (value: string) => {
              cursor.current = value;
            },
            setHoverCursor: (value: string | null) => {
              cursor.current = value;
            },
            resetTemporary: () => {
              cursor.current = null;
            },
          } as never)
        : original(name);
    return cursor;
  }
  it.each([
    {
      direction: 'horizontal',
      probes: [
        ['padding:left', 410, 500, 0],
        ['padding:top', 550, 410, Math.PI / 2],
        ['gap:main:0:1', 500, 450, 0],
      ],
    },
    {
      direction: 'vertical',
      probes: [
        ['padding:right', 690, 500, 0],
        ['padding:bottom', 550, 590, Math.PI / 2],
      ],
    },
  ] as const)(
    '$direction layout shows the drag-axis cursor over each spacing knob',
    async ({ direction, probes }) => {
      const t = spacing(20, direction);
      const cursor = trackCursor(t);
      try {
        for (const [id, x, y, angle] of probes) {
          expect(
            resolveAutoLayoutCanvasState(t.ctx, { x, y })?.editHit?.handle.id,
          ).toBe(id);
          await send(t, 'pointermove', x, y);
          expect(cursor.current, id).toBe(resizeCursorValue(angle));
          await send(t, 'pointermove', 550, 300);
          expect(cursor.current, id).toBeNull();
        }
      } finally {
        disposeSpacing(t);
      }
    },
  );
  it('turns the knob cursor with a rotated frame', async () => {
    const t = spacing();
    t.graph.updateComponent('f', 'transform', { rotation: 40 });
    const cursor = trackCursor(t);
    const matrix = transformAffine(t.graph.getNode('f')!.components.transform);
    const knob = mapAffinePoint(matrix, { x: 10, y: 100 });
    await send(t, 'pointermove', knob.x, knob.y);
    expect(cursor.current).toBe(resizeCursorValue((40 * Math.PI) / 180));
    t.handler.destroy();
  });
  it('shows the knob cursor, not the resize handle it overlaps, where the press edits spacing', async () => {
    const t = spacing();
    t.graph.updateComponent('f', 'transform', { skew: 30 });
    t.graph.updateComponent('f', 'children', {
      flexLayout: {
        ...t.graph.getNode('f')!.components.children!.flexLayout!,
        padding: { top: 10, right: 20, bottom: 20, left: 20 },
      },
    });
    materializeSceneGeometry(t.graph, ['f']);
    const cursor = trackCursor(t);
    const matrix = transformAffine(t.graph.getNode('f')!.components.transform);
    const knob = mapAffinePoint(matrix, { x: 150, y: 5 });
    await send(t, 'pointermove', knob.x, knob.y);
    // The top knob travels along the sheared y axis; the `n` handle does not.
    expect(cursor.current).toBe(
      resizeCursorValue(Math.atan2(matrix.d, matrix.c)),
    );
    expect(cursor.current).not.toBe(resizeCursorValue(Math.PI / 2));
    await send(t, 'pointerdown', knob.x, knob.y);
    expect(t.handler.autoLayoutPointer?.activeHit?.handle.id).toBe(
      'padding:top',
    );
    expect(t.handler.isTransforming).toBe(false);
    await send(t, 'pointercancel', knob.x, knob.y);
    t.handler.destroy();
  });
  it('keeps the resize cursor where the resize handle wins the press', async () => {
    const t = spacing();
    const cursor = trackCursor(t);
    await send(t, 'pointermove', 400, 500);
    expect(cursor.current).toBe(resizeCursorValue(0));
    await send(t, 'pointerdown', 400, 500);
    expect(t.handler.autoLayoutPointer?.activeHit).toBeNull();
    expect(t.handler.isTransforming).toBe(true);
    await send(t, 'pointercancel', 400, 500);
    t.handler.destroy();
  });
  it('uses a full inverse transform for rotated and sheared padding drags', async () => {
    const t = spacing();
    t.graph.updateComponent('f', 'transform', { rotation: 37, skew: 23 });
    const matrix = transformAffine(t.graph.getNode('f')!.components.transform);
    const start = mapAffinePoint(matrix, { x: 10, y: 100 });
    const end = mapAffinePoint(matrix, { x: 24, y: 100 });
    await send(t, 'pointerdown', start.x, start.y);
    await send(t, 'pointermove', end.x, end.y);
    expect(padding(t).left).toBe(34);
    await send(t, 'pointercancel', end.x, end.y);
    const rightStart = mapAffinePoint(matrix, { x: 290, y: 100 });
    const rightEnd = mapAffinePoint(matrix, { x: 276, y: 100 });
    await send(t, 'pointerdown', rightStart.x, rightStart.y);
    await send(t, 'pointermove', rightEnd.x, rightEnd.y);
    expect(padding(t).right).toBe(34);
    await send(t, 'pointercancel', rightEnd.x, rightEnd.y);
    t.handler.destroy();
  });
  it('snaps a Shift gap drag to whole multiples of 10', async () => {
    const t = spacing(13);
    await send(t, 'pointerdown', 496.5, 450);
    await send(t, 'pointermove', 500.5, 450, { shiftKey: true });
    expect(
      t.ctx.localScene.getEffectiveNode('f')!.components.children!.flexLayout!
        .distribution.gap,
    ).toBe(20);
    await send(t, 'pointercancel', 500.5, 450);
    t.handler.destroy();
  });
  it('rounds Shift gap drags to larger steps', async () => {
    const t = spacing();
    await send(t, 'pointerdown', 500, 450);
    await send(t, 'pointermove', 517, 450, { shiftKey: true });
    expect(
      t.ctx.localScene.getEffectiveNode('f')!.components.children!.flexLayout!
        .distribution.gap,
    ).toBe(40);
    await send(t, 'pointercancel', 517, 450);
    t.handler.destroy();
  });
  it('edits the Wrap counter gap without changing the main gap', async () => {
    const t = spacing();
    const layout = t.graph.getNode('f')!.components.children!.flexLayout!;
    t.graph.updateComponent('f', 'transform', { width: 140, height: 240 });
    t.graph.updateComponent('f', 'children', {
      flexLayout: {
        ...layout,
        wrap: true,
        counterAxis: { mode: 'auto', gap: 30 },
      },
    });
    materializeSceneGeometry(t.graph, ['f']);
    const handle = resolveAutoLayoutCanvasState(t.ctx, {
      x: 460,
      y: 500,
    })!.geometry.gapHandles.find((handle) => handle.axis === 'counter')!;
    await send(t, 'pointerdown', handle.position.x, handle.position.y);
    await send(t, 'pointermove', handle.position.x, handle.position.y + 12);
    const live =
      t.ctx.localScene.getEffectiveNode('f')!.components.children!.flexLayout!;
    expect(live.counterAxis.gap).toBe(42);
    expect(live.distribution.gap).toBe(20);
    await send(t, 'pointercancel', handle.position.x, handle.position.y + 12);
    t.handler.destroy();
  });
  it.each(['Escape', 'remove'])(
    'closes inline input and cancels preview on %s',
    async (reason) => {
      const t = spacing();
      await send(t, 'pointerdown', 410, 500);
      await send(t, 'pointerup', 410, 500);
      const input = t.ctx.interactionSurface!.querySelector('input')!;
      input.value = '44';
      input.dispatchEvent(new Event('input'));
      if (reason === 'Escape')
        input.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
        );
      else t.graph.removeNode('f');
      expect(t.ctx.interactionSurface!.querySelector('input')).toBeNull();
      expect(t.ctx.localScene.isEmpty()).toBe(true);
      if (reason === 'Escape') {
        expect(padding(t).left).toBe(20);
        expect(t.undo!.undoStack).toHaveLength(0);
      }
      t.handler.destroy();
    },
  );
  it('cancels spacing through Escape and ignores a late pointerup', async () => {
    const t = spacing();
    await send(t, 'pointerdown', 410, 500);
    await send(t, 'pointermove', 444, 500);
    await t.handler.onEscape(escapeContext(t.canvas, 444, 500)).task;
    await send(t, 'pointerup', 444, 500);
    expect(padding(t).left).toBe(20);
    expect(t.undo!.undoStack).toHaveLength(0);
    t.handler.destroy();
  });
  it('cancels spacing after lost pointer capture', async () => {
    const t = spacing();
    await send(t, 'pointerdown', 410, 500);
    await send(t, 'pointermove', 440, 500);
    await t.handler.onPointerUp(
      new PointerEvent('lostpointercapture', { clientX: 440, clientY: 500 }),
      t.canvas,
    );
    expect(padding(t).left).toBe(20);
    expect(t.undo!.undoStack).toHaveLength(0);
    t.handler.destroy();
  });
  it('selects a root AL child outside the negative-gap knob on one click', async () => {
    const t = spacing(-20);
    // Root AL frames expose direct children, like ordinary root frames.
    // Being inside the long gap band must not turn this into a spacing edit.
    await send(t, 'pointerdown', 480, 425);
    expect(t.handler.autoLayoutPointer?.activeHit ?? null).toBeNull();
    await send(t, 'pointerup', 480, 425);
    expect(t.selectedIds).toEqual(new Set(['d']));
    expect(t.undo!.undoStack).toHaveLength(0);
    t.handler.destroy();
  });
  it('Auto gaps stay read-only and leave the press to the body', async () => {
    const t = spacing();
    // A fixed gap's plain click types its value; Escape leaves it unchanged.
    await send(t, 'pointerdown', 500, 450);
    await send(t, 'pointerup', 500, 450);
    t.ctx
      .interactionSurface!.querySelector('input')!
      .dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      );
    expect(t.ctx.interactionSurface!.querySelector('input')).toBeNull();
    const layout = t.graph.getNode('f')!.components.children!.flexLayout!;
    t.graph.updateComponent('f', 'children', {
      flexLayout: { ...layout, distribution: { mode: 'between', gap: 20 } },
    });
    materializeSceneGeometry(t.graph, ['f']);
    t.undo!.clear();
    const hit = resolveAutoLayoutCanvasState(t.ctx, { x: 550, y: 450 })!
      .geometry.gapHandles[0]!;
    expect(hit.value).toBe('Auto');
    expect(
      resolveAutoLayoutCanvasState(t.ctx, hit.position)!.editHit,
    ).toBeNull();
    await send(t, 'pointerdown', hit.position.x, hit.position.y);
    expect(t.handler.autoLayoutPointer?.activeHit).toBeNull();
    await send(t, 'pointerup', hit.position.x, hit.position.y);
    expect(t.ctx.interactionSurface!.querySelector('input')).toBeNull();
    // The press falls through to the ordinary body drag of the selected frame.
    const { x, y } = t.graph.getNode('f')!.components.transform;
    await send(t, 'pointerdown', hit.position.x, hit.position.y);
    await send(t, 'pointermove', hit.position.x + 20, hit.position.y);
    await send(t, 'pointerup', hit.position.x + 20, hit.position.y);
    expect(
      t.graph.getNode('f')!.components.children!.flexLayout!.distribution,
    ).toEqual({ mode: 'between', gap: 20 });
    expect(t.graph.getNode('f')!.components.transform).toMatchObject({
      x: x + 20,
      y,
    });
    t.handler.destroy();
  });
  it('rejects locked and read-only controls', async () => {
    const t = spacing();
    expect(
      resolveAutoLayoutCanvasState(t.ctx, { x: 410, y: 500 }, true),
    ).toBeNull();
    t.graph.updateComponent('f', 'appearance', { locked: true });
    expect(resolveAutoLayoutCanvasState(t.ctx, { x: 410, y: 500 })).toBeNull();
    await send(t, 'pointerdown', 410, 500);
    await send(t, 'pointermove', 440, 500);
    await send(t, 'pointerup', 440, 500);
    expect(padding(t).left).toBe(20);
    t.handler.destroy();
  });
  it.each(['root', 'layer', 'filled-layer'])(
    'commits an instance %s scalar override to the exact target',
    async (kind) => {
      const t = spacing();
      const source = createStandaloneSceneGraph();
      const set = {
        ...createNode('frame', {
          componentSet: { defaultVariantId: 'variant', variantAxes: [] },
        }),
        id: 'set',
      };
      const variant = {
        ...createNode('frame', {
          transform: { width: 300, height: 200 },
          componentVariant: { coordinates: {} },
          children: t.graph.getNode('f')!.components.children,
        }),
        id: 'variant',
      };
      const layerId = componentLayerId('layout');
      const layer = {
        ...createNode('frame', {
          transform: { x: 20, y: 20, width: 200, height: 140 },
          componentLayer: { id: layerId },
          children:
            kind === 'filled-layer'
              ? {
                  ...t.graph.getNode('f')!.components.children!,
                  flexLayout: {
                    ...t.graph.getNode('f')!.components.children!.flexLayout!,
                    sizing: { horizontal: 'hug', vertical: 'hug' },
                  },
                }
              : t.graph.getNode('f')!.components.children,
          ...(kind === 'filled-layer'
            ? {
                layoutChild: {
                  ...DEFAULT_FLEX_ITEM_LAYOUT,
                  sizing: {
                    horizontal: 'fill' as const,
                    vertical: 'fill' as const,
                  },
                },
              }
            : {}),
        }),
        id: 'layer',
      };
      source.addNode(set);
      source.addNode(variant, set.id);
      source.addNode(layer, variant.id);
      t.graph.updateComponent('f', 'instance', {
        componentSetId: set.id,
        variantId: variant.id,
      });
      t.graph.updateComponent('f', 'instanceOverrides', { properties: [] });
      const index: ComponentIndexReader = {
        resolveComponentSet: ({ pageId, nodeId }) =>
          nodeId === set.id
            ? { address: { pageId, nodeId }, node: set, scene: source }
            : undefined,
        getComponentSet: () => set,
        getVariant: () => variant,
        getVariantLayer: () => layer,
        getInstances: () => [],
      };
      t.state.getComponentIndex = () => index;
      const target =
        kind === 'root'
          ? nodeSceneTarget('f')
          : {
              kind: 'instance-layer' as const,
              instanceId: 'f',
              layerPath: [layerId],
            };
      t.state.getSelection = () => targetSelection([target]);
      const scene = resolveAutoLayoutCanvasState(t.ctx, { x: 450, y: 460 })!;
      const editedSide = kind === 'filled-layer' ? 'right' : 'left';
      if (kind === 'filled-layer')
        expect(scene.sizing).toEqual({
          horizontal: 'fixed',
          vertical: 'fixed',
        });
      const handle = scene.geometry.paddingHandles.find(
        (handle) => handle.side === editedSide,
      )!;
      t.undo!.clear();
      await send(t, 'pointerdown', handle.position.x, handle.position.y);
      const dx = kind === 'filled-layer' ? -14 : 14;
      await send(t, 'pointermove', handle.position.x + dx, handle.position.y);
      await send(t, 'pointerup', handle.position.x + dx, handle.position.y);
      const resolved = resolveSceneTarget({
        pageId: 'page-1',
        graph: t.graph,
        components: index,
        target,
      });
      expect(
        resolved!.node.components.children!.flexLayout!.padding[editedSide],
      ).toBe(34);
      if (kind !== 'root')
        expect(
          resolveEditDecision({
            property: {
              kind: 'component-field',
              component: 'children',
              path: ['flexLayout'],
            },
            targets: [{ target, node: resolved!.node }],
          }),
        ).toEqual({ enabled: false, reason: 'restricted-by-instance' });
      expect(source.getChildIds(variant.id)).toEqual(['layer']);
      expect(
        t.graph.getNode('f')!.components.instanceOverrides!.properties,
      ).toContainEqual({
        layerPath: kind === 'root' ? [] : [layerId],
        property: {
          kind: 'component-field',
          component: 'children',
          path: ['flexLayout', 'padding', editedSide],
        },
        value: { kind: 'value', value: 34 },
      });
      expect(
        source.getNode(kind === 'root' ? 'variant' : 'layer')!.components
          .children!.flexLayout!.padding[editedSide],
      ).toBe(20);
      expect(t.undo!.undoStack).toHaveLength(1);
      t.handler.destroy();
    },
  );

  it('clears the edited variable binding in the same undo action', async () => {
    const t = spacing();
    t.graph.updateComponent('f', 'valueSources', {
      sources: {
        'layout:paddingLeft': { source: '{space.small}' },
        'layout:paddingTop': { source: '{space.large}' },
      },
    });
    t.undo!.clear();
    await send(t, 'pointerdown', 410, 500);
    await send(t, 'pointermove', 430, 500);
    await send(t, 'pointerup', 430, 500);
    expect(t.graph.getNode('f')!.components.valueSources!.sources).toEqual({
      'layout:paddingTop': { source: '{space.large}' },
    });
    expect(t.undo!.undoStack).toHaveLength(1);
    t.undo!.undo();
    expect(padding(t).left).toBe(20);
    expect(
      t.graph.getNode('f')!.components.valueSources!.sources[
        'layout:paddingLeft'
      ],
    ).toEqual({ source: '{space.small}' });
    t.handler.destroy();
  });

  it('keeps band hover when a nearer transform control wins the press', async () => {
    const t = spacing();
    await send(t, 'pointermove', 400, 500);
    expect(t.handler.autoLayoutPointer?.target?.handle.id).toBe('padding:left');
    await send(t, 'pointerdown', 400, 500);
    expect(t.handler.autoLayoutPointer?.activeHit).toBeNull();
    await send(t, 'pointercancel', 400, 500);
    await send(t, 'pointermove', 410, 500);
    expect(t.handler.autoLayoutPointer?.target?.handle.id).toBe('padding:left');
    t.handler.destroy();
  });
  it('serializes new presses behind a typed edit that is still committing', async () => {
    const t = spacing();
    const commit = t.state.commit;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    t.state.commit = async (label, action) => {
      await gate;
      return commit(label, action);
    };
    await send(t, 'pointerdown', 410, 500);
    await send(t, 'pointerup', 410, 500);
    const input = t.ctx.interactionSurface!.querySelector('input')!;
    input.value = '42';
    input.dispatchEvent(new Event('input'));
    input.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
    );
    await send(t, 'pointerdown', 50, 50);
    expect(t.selectedIds).toEqual(new Set(['f']));
    release();
    await t.ctx.interactionTasks.beginReset();
    t.ctx.interactionTasks.endReset();
    expect(padding(t).left).toBe(42);
    t.handler.destroy();
  });
  it.each([
    [
      { altKey: true },
      {},
      { top: 20, right: 20, bottom: 20, left: 44 },
      ['paddingTop', 'paddingRight', 'paddingBottom'],
    ],
    [
      { altKey: true, shiftKey: true },
      { altKey: true },
      { top: 20, right: 44, bottom: 20, left: 44 },
      ['paddingTop', 'paddingBottom'],
    ],
  ])(
    'restores excluded sides and bindings when modifiers change from %j to %j',
    async (initial, final, expected, retained) => {
      const t = spacing();
      const sources = Object.fromEntries(
        ['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft'].map(
          (field) => [`layout:${field}`, { source: `{${field}}` }],
        ),
      );
      t.graph.updateComponent('f', 'valueSources', { sources });
      t.undo!.clear();
      await send(t, 'pointerdown', 410, 500, initial);
      await send(t, 'pointermove', 424, 500, initial);
      t.pressKeyup(
        new KeyboardEvent('keyup', {
          key: 'shiftKey' in initial && initial.shiftKey ? 'Shift' : 'Alt',
          ...final,
        }),
      );
      expect(padding(t)).toEqual({
        ...expected,
        left: 34,
        right: 'altKey' in final && final.altKey ? 34 : 20,
      });
      await send(t, 'pointermove', 434, 500, final);
      expect(padding(t)).toEqual(expected);
      const changedKey =
        'shiftKey' in initial && initial.shiftKey ? 'Shift' : 'Alt';
      t.pressKeydown(
        new KeyboardEvent('keydown', { key: changedKey, ...initial }),
      );
      // Alt+Shift picks every side but keeps 1px steps: no rounding to 40.
      expect(padding(t).right).toBe(44);
      if (changedKey === 'Shift') expect(padding(t).top).toBe(44);
      t.pressKeyup(new KeyboardEvent('keyup', { key: changedKey, ...final }));
      expect(padding(t)).toEqual(expected);
      const remaining = Object.fromEntries(
        retained.map((field) => [`layout:${field}`, { source: `{${field}}` }]),
      );
      expect(
        t.ctx.localScene.getEffectiveNode('f')!.components.valueSources!
          .sources,
      ).toEqual(remaining);
      await send(t, 'pointerup', 434, 500, final);
      expect(padding(t)).toEqual(expected);
      expect(t.graph.getNode('f')!.components.valueSources!.sources).toEqual(
        remaining,
      );
      expect(t.undo!.undoStack).toHaveLength(1);
      t.undo!.undo();
      expect(padding(t)).toEqual({ top: 20, right: 20, bottom: 20, left: 20 });
      expect(t.graph.getNode('f')!.components.valueSources!.sources).toEqual(
        sources,
      );
      t.handler.destroy();
    },
  );

  it('enters an instance child by double-click outside the short gap knob while keeping the knob draggable', async () => {
    const t = spacing();
    const source = createStandaloneSceneGraph();
    const set = {
      ...createNode('frame', {
        componentSet: { defaultVariantId: 'variant', variantAxes: [] },
      }),
      id: 'set',
    };
    const variant = {
      ...createNode('frame', {
        transform: { width: 300, height: 200 },
        componentVariant: { coordinates: {} },
        children: t.graph.getNode('f')!.components.children,
      }),
      id: 'variant',
    };
    source.addNode(set);
    source.addNode(variant, set.id);
    for (const id of ['one', 'two'])
      source.addNode(
        {
          ...createNode('rect', {
            transform: { width: 70, height: 60 },
            componentLayer: { id: componentLayerId(id) },
          }),
          id,
        },
        variant.id,
      );
    const coverId = componentLayerId('cover');
    source.addNode(
      {
        ...createNode('rect', {
          transform: { x: 90, y: 20, width: 20, height: 40 },
          layoutChild: {
            ...DEFAULT_FLEX_ITEM_LAYOUT,
            participation: 'absolute',
          },
          componentLayer: { id: coverId },
        }),
        id: 'cover',
      },
      variant.id,
    );
    materializeSceneGeometry(source, [variant.id]);
    t.graph.removeNode('c');
    t.graph.removeNode('d');
    t.graph.updateComponent('f', 'instance', {
      componentSetId: set.id,
      variantId: variant.id,
    });
    t.graph.updateComponent('f', 'instanceOverrides', { properties: [] });
    t.state.getComponentIndex = () => ({
      resolveComponentSet: ({ pageId, nodeId }) =>
        nodeId === set.id
          ? { address: { pageId, nodeId }, node: set, scene: source }
          : undefined,
      getComponentSet: () => set,
      getVariant: () => source.getNode(variant.id),
      getVariantLayer: ({ layerPath }) =>
        [...source.getAllNodes().values()].find(
          (node) => node.components.componentLayer?.id === layerPath.at(-1),
        ),
      getInstances: () => [],
    });
    let selection = targetSelection([nodeSceneTarget('f')]);
    t.state.getSelection = () => selection;
    t.state.select = (targets) => {
      selection = targetSelection(targets);
    };
    reconcileSpatialIndex(t.graph, t.ctx.spatialIndex, new Set(['__all__']));
    t.undo!.clear();
    await send(t, 'pointermove', 500, 425);
    expect(t.handler.autoLayoutPointer?.target).toBeNull();
    await send(t, 'pointerdown', 500, 425);
    await send(t, 'pointerup', 500, 425);
    expect([...selection.targets.values()]).toEqual([nodeSceneTarget('f')]);
    await send(t, 'pointerdown', 500, 425);
    await send(t, 'pointerup', 500, 425);
    expect([...selection.targets.values()]).toEqual([
      { kind: 'instance-layer', instanceId: 'f', layerPath: [coverId] },
    ]);
    selection = targetSelection([nodeSceneTarget('f')]);
    await send(t, 'pointerdown', 500, 450);
    await send(t, 'pointermove', 512, 450);
    await send(t, 'pointerup', 512, 450);
    const resolved = resolveSceneTarget({
      pageId: 'page-1',
      graph: t.graph,
      components: t.state.getComponentIndex(),
      target: nodeSceneTarget('f'),
    });
    expect(
      resolved!.node.components.children!.flexLayout!.distribution.gap,
    ).toBe(32);
    expect(t.undo!.undoStack).toHaveLength(1);
    t.handler.destroy();
  });
});

/**
 * Non-pointer cancellations (blur, page hide, document swap, reset) reach a
 * handler only through `onCancel`; these prove the cause reaches the drag.
 */
describe('SelectionHandler: the layer abandons a drag with the cause it named', () => {
  interface CancellableDrag {
    cancel(reason: InteractionCancelReason): void;
  }

  function optionDragInProgress(): {
    harness: Setup;
    layer: InteractionLayer;
    drag: CancellableDrag;
    before: ReturnType<typeof snapshotGraph>;
  } {
    const harness = setup(['a'], { initializeHandler: false });
    const layer = new InteractionLayer();
    layer.register(harness.handler);
    layer.initAll(harness.ctx);
    const before = snapshotGraph(harness.graph);

    layer.route(
      pointerEvent('pointerdown', {
        clientX: 50,
        clientY: 50,
        altKey: true,
      }),
      harness.canvas,
    );
    layer.route(
      pointerEvent('pointermove', {
        clientX: 90,
        clientY: 90,
        altKey: true,
      }),
      harness.canvas,
    );

    // Precondition: the drag is in Duplicate mode; a preview-only copy is selected.
    const copyIds = [...harness.selectedIds];
    expect(copyIds).toHaveLength(1);
    expect(copyIds[0]).not.toBe('a');
    expect(harness.graph.getNode(copyIds[0]!)).toBeUndefined();
    expect(harness.ctx.localScene.isEmpty()).toBe(false);

    return {
      harness,
      layer,
      drag: (harness.handler as unknown as { nodeDrag: CancellableDrag })
        .nodeDrag,
      before,
    };
  }

  function expectAbandoned(
    harness: Setup,
    before: ReturnType<typeof snapshotGraph>,
  ): void {
    expect(snapshotGraph(harness.graph)).toEqual(before);
    expect(harness.ctx.localScene.isEmpty()).toBe(true);
    expect(harness.presence.getLocalPresence()).toBeNull();
    expect(harness.selectedIds).toEqual(new Set(['a']));
    expect(harness.state.commit).not.toHaveBeenCalled();
  }

  it('releases a live Option drag on a window blur, with the cause intact', () => {
    const { harness, layer, drag, before } = optionDragInProgress();
    const cancelSpy = vi.spyOn(drag, 'cancel');

    try {
      // Exactly what `InteractionLayer.handleWindowBlur` does.
      layer.cancelActive('window-blur');

      // The cause survives, rather than collapsing into a synthesized
      // pointercancel.
      expect(cancelSpy).toHaveBeenCalledWith('window-blur');
      expectAbandoned(harness, before);
    } finally {
      cancelSpy.mockRestore();
      layer.destroy();
    }
  });

  it('releases the drag even when there is nothing to synthesize a release from', () => {
    // No event and no canvas: a synthesized pointercancel is impossible here,
    // yet the drag must still release its presence and overlay.
    const { harness, layer, before } = optionDragInProgress();

    try {
      layer.cancelActive('page-hidden', undefined, null);

      expectAbandoned(harness, before);
    } finally {
      layer.destroy();
    }
  });
});

describe('pending pointer burst contract', () => {
  it.each(['Shift release', 'marquee move'] as const)(
    'does not let a stale %s replace a newer explicit selection',
    async (phase) => {
      const t = setup([]);
      let current = true;
      Object.assign(t.state, {
        beginSelectionInteraction: () =>
          Object.assign(vi.fn(), { isCurrent: () => current }),
      });
      try {
        const shift = phase === 'Shift release';
        t.handler.onPointerDown(
          pointerEvent('pointerdown', {
            clientX: shift ? 50 : 400,
            clientY: 50,
            shiftKey: shift,
          }),
          t.canvas,
        );
        current = false;
        t.state.select([nodeSceneTarget('a')]);
        if (!shift)
          t.handler.onPointerMove(
            pointerEvent('pointermove', { clientX: 450, clientY: 90 }),
            t.canvas,
          );
        expect(t.selectedIds).toEqual(new Set(['a']));
        await t.handler.onPointerUp(
          pointerEvent('pointerup', {
            clientX: shift ? 50 : 450,
            clientY: shift ? 50 : 90,
            shiftKey: shift,
          }),
          t.canvas,
        );
        expect(t.selectedIds).toEqual(new Set(['a']));
        expect(t.handler.marquee).toBeNull();
        current = true;
        t.handler.onPointerDown(
          pointerEvent('pointerdown', {
            clientX: 220,
            clientY: 220,
            shiftKey: true,
          }),
          t.canvas,
        );
        await t.handler.onPointerUp(
          pointerEvent('pointerup', {
            clientX: 220,
            clientY: 220,
            shiftKey: true,
          }),
          t.canvas,
        );
        expect(t.selectedIds).toEqual(new Set(['a', 'b']));
      } finally {
        t.handler.destroy();
      }
    },
  );

  it('does not let a delayed empty-box release clear a newer explicit selection', async () => {
    const t = setup(['a', 'b']);
    let current = true;
    const finish = Object.assign(vi.fn(), { isCurrent: () => current });
    Object.assign(t.state, { beginSelectionInteraction: () => finish });
    // The gap lies inside the selected pair's box, outside either shape.
    t.handler.onPointerDown(
      pointerEvent('pointerdown', { clientX: 150, clientY: 50 }),
      t.canvas,
    );
    const terminal = t.handler.onPointerUp(
      pointerEvent('pointerup', { clientX: 150, clientY: 50 }),
      t.canvas,
    );
    if (!terminal) throw new Error('unchanged move must settle asynchronously');
    // An explicit command such as paste takes selection ownership before the
    // unchanged move's awaited release settles its previously empty hit.
    t.graph.addNode({ ...createNode('rect'), id: 'pasted' });
    current = false;
    t.state.select([nodeSceneTarget('pasted')]);
    await terminal;
    expect(t.selectedIds).toEqual(new Set(['pasted']));
    t.handler.destroy();
  });

  function gate() {
    let release!: () => void;
    const promise = new Promise<void>((resolve) => {
      release = resolve;
    });
    return { promise, release };
  }

  async function pendingControl() {
    const t = setup(['a'], { undoable: true });
    const finished = vi.fn();
    const begin = vi.fn(() => finished);
    Object.assign(t.state, { beginSelectionInteraction: begin });
    const applied = gate(),
      paused = gate();
    const originalCommit = t.state.commit;
    const commit: CanvasStateProvider['commit'] = vi.fn(
      async (label, finalize) => {
        await originalCommit(label, finalize);
        applied.release();
        await paused.promise;
      },
    );
    Object.assign(t.state, { commit });
    t.handler.onPointerDown(
      pointerEvent('pointerdown', { clientX: 100, clientY: 50 }),
      t.canvas,
    );
    t.handler.onPointerMove(
      pointerEvent('pointermove', { clientX: 150, clientY: 50 }),
      t.canvas,
    );
    const terminal = t.handler.onPointerUp(
      pointerEvent('pointerup', { clientX: 150, clientY: 50 }),
      t.canvas,
    );
    if (!terminal)
      throw new Error('fixture must enter asynchronous control terminal');
    await applied.promise;
    expect(t.undo!.undoStack).toHaveLength(1);
    expect(t.graph.getNode('a')!.components.transform.width).toBe(150);
    return { ...t, terminal, release: paused.release, commit, begin, finished };
  }

  it('skips scene/handle reads for queued moves and refreshes latest hover once after settle', async () => {
    const t = await pendingControl();
    const hover = vi.spyOn(TransformInteraction.prototype, 'onHover');
    const reads = vi.spyOn(t.graph, 'getNode');
    const search = vi.spyOn(t.ctx.spatialIndex, 'search');
    const presentBefore = t.presence.getLocalPresence();
    try {
      for (let i = 0; i < 100; i++)
        t.handler.onPointerMove(
          pointerEvent('pointermove', { clientX: 300 + i, clientY: 300 + i }),
          t.canvas,
        );
      t.handler.onPointerMove(
        pointerEvent('pointermove', { clientX: 220, clientY: 220 }),
        t.canvas,
      );
      expect(hover).not.toHaveBeenCalled();
      expect(reads).not.toHaveBeenCalled();
      expect(search).not.toHaveBeenCalled();
      expect(t.commit).toHaveBeenCalledTimes(1);
      expect(t.begin).toHaveBeenCalledTimes(1);
      expect(t.finished).not.toHaveBeenCalled();
      expect(t.presence.getLocalPresence()).toBe(presentBefore);
      expect(t.undo!.undoStack).toHaveLength(1);
      t.release();
      await t.terminal;
      expect(hover).toHaveBeenCalledTimes(1);
      const last = hover.mock.calls[0]![0];
      expect([last.clientX, last.clientY]).toEqual([220, 220]);
      expect(t.state.setHovered).toHaveBeenLastCalledWith(nodeSceneTarget('b'));
      expect(t.finished).toHaveBeenCalledExactlyOnceWith(true);
      expect(t.undo!.undoStack).toHaveLength(1);
      expect(t.presence.getLocalPresence()).toBeNull();
    } finally {
      t.release();
      await t.terminal;
      hover.mockRestore();
      reads.mockRestore();
      search.mockRestore();
      t.handler.destroy();
      t.graph.destroy();
      t.undo!.destroy();
      t.ydoc!.destroy();
    }
  });

  it('retains the latest point for modifier-key hover without starting a new interaction', async () => {
    const t = await pendingControl();
    const hover = vi.spyOn(TransformInteraction.prototype, 'onHover');
    try {
      t.handler.onPointerMove(
        pointerEvent('pointermove', { clientX: 220, clientY: 220 }),
        t.canvas,
      );
      expect(hover).not.toHaveBeenCalled();
      const hoverCallsBeforeModifier = vi.mocked(t.state.setHovered).mock.calls
        .length;
      t.pressKeydown(
        new KeyboardEvent('keydown', { key: 'Shift', shiftKey: true }),
      );
      expect(vi.mocked(t.state.setHovered).mock.calls).toHaveLength(
        hoverCallsBeforeModifier,
      );
      expect(t.commit).toHaveBeenCalledTimes(1);
      expect(t.begin).toHaveBeenCalledTimes(1);
      t.release();
      await t.terminal;
      expect(hover).toHaveBeenCalledTimes(1);
      expect(hover.mock.calls[0]![0]).toMatchObject({
        clientX: 220,
        clientY: 220,
        shiftKey: true,
      });
      expect(t.state.setHovered).toHaveBeenLastCalledWith(nodeSceneTarget('b'));
      expect(t.undo!.undoStack).toHaveLength(1);
    } finally {
      t.release();
      await t.terminal;
      hover.mockRestore();
      t.handler.destroy();
      t.graph.destroy();
      t.undo!.destroy();
      t.ydoc!.destroy();
    }
  });

  it('disposal suppresses both queued move DOM access and late control refresh', async () => {
    const t = await pendingControl();
    t.handler.destroy();
    const hover = vi.spyOn(TransformInteraction.prototype, 'onHover');
    const rect = vi
      .spyOn(t.canvas, 'getBoundingClientRect')
      .mockImplementation(() => {
        throw new Error('disposed DOM must not be touched');
      });
    try {
      expect(() =>
        t.handler.onPointerMove(
          pointerEvent('pointermove', { clientX: 220, clientY: 220 }),
          t.canvas,
        ),
      ).not.toThrow();
      expect(rect).not.toHaveBeenCalled();
      expect(hover).not.toHaveBeenCalled();
      t.release();
      await t.terminal;
      expect(rect).not.toHaveBeenCalled();
      expect(hover).not.toHaveBeenCalled();
      expect(t.stateSubscriberCount()).toBe(0);
      expect(t.presence.getLocalPresence()).toBeNull();
      expect(t.undo!.undoStack).toHaveLength(1);
    } finally {
      t.release();
      await t.terminal;
      rect.mockRestore();
      hover.mockRestore();
      t.graph.destroy();
      t.undo!.destroy();
      t.ydoc!.destroy();
    }
  });

  it('a rejected terminal stays owned during the burst and permits a fresh stream afterward', async () => {
    const t = setup(['a'], { undoable: true });
    const paused = gate();
    const commit: CanvasStateProvider['commit'] = vi.fn(async () => {
      await paused.promise;
      throw new Error('burst transaction rejected');
    });
    Object.assign(t.state, { commit });
    t.handler.onPointerDown(
      pointerEvent('pointerdown', { clientX: 100, clientY: 50 }),
      t.canvas,
    );
    t.handler.onPointerMove(
      pointerEvent('pointermove', { clientX: 150, clientY: 50 }),
      t.canvas,
    );
    const terminal = t.handler.onPointerUp(
      pointerEvent('pointerup', { clientX: 150, clientY: 50 }),
      t.canvas,
    );
    const hover = vi.spyOn(TransformInteraction.prototype, 'onHover');
    try {
      for (let i = 0; i < 25; i++)
        t.handler.onPointerMove(
          pointerEvent('pointermove', { clientX: 220 + i, clientY: 220 }),
          t.canvas,
        );
      expect(hover).not.toHaveBeenCalled();
      expect(t.undo!.undoStack).toHaveLength(0);
      paused.release();
      await expect(terminal).rejects.toThrow('burst transaction rejected');
      expect(hover).not.toHaveBeenCalled();
      expect(t.presence.getLocalPresence()).toBeNull();
      expect(t.graph.getNode('a')!.components.transform.width).toBe(100);
      const successful: CanvasStateProvider['commit'] = vi.fn(
        async (_label, finalize) => {
          t.graph.batchUpdate(() =>
            finalize(t.graph, createTestSceneGraphsByPage(t.graph, 'page-1')),
          );
        },
      );
      Object.assign(t.state, { commit: successful });
      t.handler.onPointerDown(
        pointerEvent('pointerdown', {
          clientX: 100,
          clientY: 50,
          pointerId: 2,
        }),
        t.canvas,
      );
      t.handler.onPointerMove(
        pointerEvent('pointermove', {
          clientX: 130,
          clientY: 50,
          pointerId: 2,
        }),
        t.canvas,
      );
      await t.handler.onPointerUp(
        pointerEvent('pointerup', { clientX: 130, clientY: 50, pointerId: 2 }),
        t.canvas,
      );
      expect(successful).toHaveBeenCalledTimes(1);
      expect(t.graph.getNode('a')!.components.transform.width).toBe(130);
      expect(t.undo!.undoStack).toHaveLength(1);
      expect(t.presence.getLocalPresence()).toBeNull();
    } finally {
      paused.release();
      if (terminal) await terminal.catch(() => {});
      hover.mockRestore();
      t.handler.destroy();
      t.graph.destroy();
      t.undo!.destroy();
      t.ydoc!.destroy();
    }
  });

  it('normal available-hover exceptions still propagate and do not write canonical state', () => {
    const t = setup(['a'], { undoable: true });
    const hover = vi
      .spyOn(TransformInteraction.prototype, 'onHover')
      .mockImplementation(() => {
        throw new Error('available hover failed');
      });
    try {
      expect(() =>
        t.handler.onPointerMove(
          pointerEvent('pointermove', { clientX: 220, clientY: 220 }),
          t.canvas,
        ),
      ).toThrow('available hover failed');
      expect(t.undo!.undoStack).toHaveLength(0);
      expect(t.graph.getNode('a')!.components.transform.width).toBe(100);
    } finally {
      hover.mockRestore();
      t.handler.destroy();
      t.graph.destroy();
      t.undo!.destroy();
      t.ydoc!.destroy();
    }
  });
});
