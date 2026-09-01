/**
 * SelectionHandler — the shift / Option / shift-drag state machine.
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
 *   - Option-click on a hit node behaves as an ordinary click: Option is the
 *     DUPLICATE modifier and never drills, and a press that does not travel
 *     leaves no copy behind.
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
  DEFAULT_TEXT_CREATION_PROPERTIES,
  textFragmentToPmJson,
} from '@repo/engine/nodes';
import {
  affineBoxCenter,
  getWorldTransform,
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
import { SelectionRotationSession } from '../../src/interactions/SelectionRotationSession';
import { buildSelectionHitGeometry } from '../../src/interactions/helpers/selectionHitGeometry';
import { rotationControlScreenPoint } from '../../src/interactions/helpers/chromeHitTest';
import { selectionScopeBoxes } from '../../src/rendering/helpers/selectionScopeBoxes';
import { reconcileSpatialIndex } from '../../src/systems/SpatialIndexSystem';
import {
  InteractionLayer,
  type EscapeContext,
  type InteractionCancelReason,
} from '../../src/interactions/InteractionLayer';
import { InteractionTaskScope } from '../../src/interactions/InteractionTaskScope';
import {
  EMPTY_MODIFIERS,
  normalizeCanvasModifiers,
  uniformValue,
  type ModifierState,
} from '@repo/shared';
import type { NodeDragOrigin } from '../../src/interactions/gestures/NodeDragInteraction/NodeDragOrigin';
import {
  emptyComponentIndex,
  nodeIdsFromTargets,
  nodeSelection,
} from '../_sceneSelection';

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
  const provider: CanvasStateProvider = {
    getScene: () => ({
      nodes: graph.getAllNodes(),
      rootIds: graph.getRootIds(),
    }),
    getGraph: () => graph,
    getComponentIndex: () => emptyComponentIndex,
    getSelection: () => nodeSelection(selectedIds),
    getViewport: () => ({ x: 0, y: 0, scale: 1 }),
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
    getCreationProperties: ((type) =>
      type === 'text'
        ? DEFAULT_TEXT_CREATION_PROPERTIES
        : null) as CanvasStateProvider['getCreationProperties'],
    getPages: () => [{ id: 'page-1', name: 'Page 1' }],
    getActivePageId: () => 'page-1',
    getLocks: () => ({
      isEscapeLocked: () => false,
      isEnterLocked: () => false,
    }),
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
    toggleAutoLayoutOnSelection: vi.fn(),
    commit,
    commitWithHistoryReceipt: async () => ({ amend: () => {} }),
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
    setHovered: vi.fn(),
    setDropTargetFrame: vi.fn(),
    setViewport: vi.fn(),
    setActiveTool: vi.fn(),
    setActiveSubTool: vi.fn(),
    setCursor: vi.fn(),
    setActivePage: vi.fn(),
    setLock: vi.fn(),
    clearLock: vi.fn(),
    tryReleaseLock: vi.fn(),
    setEditingPathId: vi.fn(),
    createComponentFromSelection: vi.fn(),
    createInstance: vi.fn(() => null),
    removeComponent: vi.fn(),
    getEditingState: () => ({
      nodeId: null,
      cursorPos: 0,
      selectionStart: null,
      selectionEnd: null,
      cursorVisible: true,
    }),
    enterEditing: vi.fn(),
    exitEditing: vi.fn(),
    updateEditingCursor: vi.fn(),
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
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
}

function setup(
  initialSelection: string[] = [],
  opts: {
    hitTestLabel?: (x: number, y: number) => string | null;
    editingPath?: boolean;
    initializeHandler?: boolean;
    undoable?: boolean;
  } = {},
): Setup {
  const ydoc = opts.undoable ? new Y.Doc() : null;
  const yNodes = ydoc?.getMap<Y.Map<unknown>>('nodes') ?? null;
  const graphOrigin = { kind: 'selection-handler-test' };
  const graph =
    ydoc && yNodes
      ? new SceneGraph(ydoc, yNodes, graphOrigin)
      : createStandaloneSceneGraph();
  const undo = yNodes
    ? new Y.UndoManager(yNodes, {
        trackedOrigins: new Set([graphOrigin]),
        captureTimeout: 0,
      })
    : null;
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
  // overlaps a/b — the body hit-test at the label point returns null.
  graph.addNode({
    ...createNode('frame', {
      transform: { x: 400, y: 400, width: 100, height: 100, rotation: 0 },
    }),
    id: 'f',
  });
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

  // Real spatial index populated from the graph, exactly as production does —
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
      onKeyup: vi.fn(() => () => {}),
    } as unknown,
    dirtyTracker: { flush: vi.fn(), markAll: vi.fn(), markNode: vi.fn() },
    getPlugin: (name: string) =>
      name === 'containerLabels' && opts.hitTestLabel
        ? { hitTestLabel: opts.hitTestLabel }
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
    pointerId?: number;
  },
): PointerEvent {
  return new PointerEvent(type, {
    clientX: opts.clientX,
    clientY: opts.clientY,
    shiftKey: opts.shiftKey ?? false,
    altKey: opts.altKey ?? false,
    metaKey: opts.metaKey ?? false,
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
 * The drag module's arming entry, reached the way `SelectionHandler` reaches
 * it: with an already-resolved origin. The cases below drive the gesture
 * directly because they are about its TERMINAL behaviour — what Escape commits,
 * what one undo entry contains — and not about which element a press picks,
 * which is the handler's own question and is covered by its other suites.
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

function dragOrigin(
  primaryId: string,
  anchorWorld: { x: number; y: number },
  rootIds: readonly string[],
  keys: Partial<ModifierState> = {},
): NodeDragOrigin {
  return {
    primaryId,
    rootIds,
    anchorWorld,
    modifiers: normalizeCanvasModifiers({ ...EMPTY_MODIFIERS, ...keys }),
  };
}

describe('SelectionHandler — rotation session ownership', () => {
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

describe('SelectionHandler — async transform terminal serialization', () => {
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

  it('does not let a pointer stream overlap a delayed Escape terminal', async () => {
    const {
      graph,
      handler,
      state,
      selectedIds,
      canvas,
      presence,
      ctx,
      pressKeydown,
    } = setup(['a'], { initializeHandler: false });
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
      await applied;
      expect(graph.getNode('a')!.components.transform.x).toBe(50);

      // InteractionLayer has released pointer 1 for Escape. The handler's own
      // terminal barrier must still reject pointer 2 while the async NodeDrag
      // terminal owns its state; otherwise its eventual cleanup erases this
      // new stream's moveState and preview.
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
      expect(selectedIds).toEqual(new Set(['a']));

      releaseFirst();
      await drainInteractionTasks(ctx);
      layer.route(
        pointerEvent('pointerup', {
          clientX: 260,
          clientY: 220,
          pointerId: 2,
        }),
        canvas,
      );

      // Once the Escape terminal settles, a fresh stream must recover normally.
      layer.route(
        pointerEvent('pointerdown', {
          clientX: 220,
          clientY: 220,
          pointerId: 3,
        }),
        canvas,
      );
      layer.route(
        pointerEvent('pointermove', {
          clientX: 260,
          clientY: 220,
          pointerId: 3,
        }),
        canvas,
      );
      layer.route(
        pointerEvent('pointerup', {
          clientX: 260,
          clientY: 220,
          pointerId: 3,
        }),
        canvas,
      );
      await drainInteractionTasks(ctx);

      expect(commit).toHaveBeenCalledTimes(2);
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

describe('SelectionHandler — shift/alt/shift-drag state machine', () => {
  it('shift-click + pointerup (no movement) → toggleSelect', () => {
    const { handler, state, canvas, selectedIds } = setup([]);

    handler.onPointerDown(
      pointerEvent('pointerdown', { clientX: 50, clientY: 50, shiftKey: true }),
      canvas,
    );
    expect(state.toggleSelect).not.toHaveBeenCalled();
    expect(state.select).not.toHaveBeenCalled();

    handler.onPointerUp(
      pointerEvent('pointerup', { clientX: 50, clientY: 50, shiftKey: true }),
      canvas,
    );

    expect(state.toggleSelect).toHaveBeenCalledTimes(1);
    expect(state.toggleSelect).toHaveBeenCalledWith(nodeSceneTarget('a'));
    expect(selectedIds.has('a')).toBe(true);
  });

  it('shift-click on an already-selected node + pointerup → toggleSelect removes it', () => {
    const { handler, state, canvas, selectedIds } = setup(['a', 'b']);

    handler.onPointerDown(
      pointerEvent('pointerdown', { clientX: 50, clientY: 50, shiftKey: true }),
      canvas,
    );
    handler.onPointerUp(
      pointerEvent('pointerup', { clientX: 50, clientY: 50, shiftKey: true }),
      canvas,
    );

    expect(state.toggleSelect).toHaveBeenCalledWith(nodeSceneTarget('a'));
    expect(selectedIds.has('a')).toBe(false);
    expect(selectedIds.has('b')).toBe(true);
  });

  it('shift-click + drag past threshold → marquee extends prior selection (toggle cancelled)', () => {
    const { handler, state, canvas, selectedIds } = setup(['b']);

    handler.onPointerDown(
      pointerEvent('pointerdown', { clientX: 50, clientY: 50, shiftKey: true }),
      canvas,
    );
    // Move past MIN_DRAG_THRESHOLD (1 world unit at viewport scale 1) — still
    // inside node 'a' (40x40 movement keeps us at (90, 90), well inside the
    // 100x100 rect). MarqueeInteraction should activate.
    handler.onPointerMove(
      pointerEvent('pointermove', { clientX: 90, clientY: 90, shiftKey: true }),
      canvas,
    );
    handler.onPointerUp(
      pointerEvent('pointerup', { clientX: 90, clientY: 90, shiftKey: true }),
      canvas,
    );

    // toggle was NOT fired (the marquee handoff cancels it)
    expect(state.toggleSelect).not.toHaveBeenCalled();
    // Marquee called select() with the union — the previously-selected 'b'
    // (preserved via MarqueeInteraction.previousSelection on shift) is still
    // there, plus 'a' which intersects the marquee rect (0,0)-(40,40).
    expect(state.select).toHaveBeenCalled();
    expect(selectedIds.has('b')).toBe(true);
    expect(selectedIds.has('a')).toBe(true);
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

  it('shift-click + pointercancel → no toggle, no marquee', () => {
    const { handler, state, canvas, selectedIds } = setup(['b']);

    handler.onPointerDown(
      pointerEvent('pointerdown', { clientX: 50, clientY: 50, shiftKey: true }),
      canvas,
    );
    handler.onPointerUp(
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
  });

  it('Option-click on a hit node selects it exactly as a plain click would', async () => {
    // Option is the DUPLICATE modifier, not a selection modifier: it changes
    // what a drag DOES and says nothing about what a press picks. A press that
    // never travels is therefore an ordinary click — and, critically, it is a
    // press that reached a gesture, which is what makes the drag it might have
    // become possible at all.
    const { graph, handler, state, canvas, selectedIds } = setup(['b']);
    const before = new Set(graph.getAllNodes().keys());

    handler.onPointerDown(
      pointerEvent('pointerdown', { clientX: 50, clientY: 50, altKey: true }),
      canvas,
    );

    expect(state.select).toHaveBeenCalledWith([nodeSceneTarget('a')]);
    expect(state.toggleSelect).not.toHaveBeenCalled();
    expect(selectedIds.has('a')).toBe(true);
    expect(selectedIds.has('b')).toBe(false);

    await handler.onPointerUp(
      pointerEvent('pointerup', { clientX: 50, clientY: 50, altKey: true }),
      canvas,
    );

    // A zero-distance Option press leaves nothing behind: the copy is created
    // by crossing the drag threshold, and this press never did.
    expect(state.toggleSelect).not.toHaveBeenCalled();
    expect(new Set(graph.getAllNodes().keys())).toEqual(before);
  });

  it('plain click on a hit node → no toggle (existing behaviour preserved)', () => {
    const { handler, state, canvas } = setup([]);

    handler.onPointerDown(
      pointerEvent('pointerdown', { clientX: 50, clientY: 50 }),
      canvas,
    );
    handler.onPointerUp(
      pointerEvent('pointerup', { clientX: 50, clientY: 50 }),
      canvas,
    );

    // No toggle — this path goes through the interaction loop (NodeDrag, etc.)
    expect(state.toggleSelect).not.toHaveBeenCalled();
  });
});

describe('SelectionHandler — container label is a grab surface', () => {
  // Frame 'f' lives at (400,400)-(500,500). Its name label is painted ABOVE the
  // body; the mock reports a label hit for points just above/around the frame
  // top (y < 400), where the body hit-test itself returns null.
  const labelPoint = { clientX: 410, clientY: 385 };
  const hitTestLabel = (x: number, y: number): string | null =>
    y < 400 && x > 380 && x < 520 ? 'f' : null;

  it('dragging a container by its label moves the container', () => {
    const { handler, state, canvas, presence } = setup([], { hitTestLabel });

    // grab the label...
    handler.onPointerDown(pointerEvent('pointerdown', labelPoint), canvas);
    expect(state.select).toHaveBeenCalledWith([nodeSceneTarget('f')]);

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
  });

  it('a plain label click selects but does NOT move the container (zero-move = pure select)', async () => {
    const { handler, state, canvas, graph } = setup([], { hitTestLabel });

    handler.onPointerDown(pointerEvent('pointerdown', labelPoint), canvas);
    await handler.onPointerUp(pointerEvent('pointerup', labelPoint), canvas);

    expect(state.select).toHaveBeenCalledWith([nodeSceneTarget('f')]);
    // a click that never moved leaves the frame exactly where it was
    expect(graph.getNode('f')!.components.transform.x).toBe(400);
    expect(graph.getNode('f')!.components.transform.y).toBe(400);
  });
});

describe('SelectionHandler — Escape finalizes visible gestures', () => {
  it('Alt-dragging rich text finalized by Escape preserves content in one undoable commit and ignores late pointerup', async () => {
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
        dragOrigin(sourceId, { x: 330, y: 120 }, [sourceId], { altKey: true }),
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
      const duplicate = graph.getNode(copyId)!;
      expect(duplicate.components.text!.doc).not.toBe(
        original.components.text!.doc,
      );
      expect(textFragmentToPmJson(original.components.text!.doc)).toEqual(
        expectedTextJson,
      );
      expect(textFragmentToPmJson(duplicate.components.text!.doc)).toEqual(
        expectedTextJson,
      );
      expect(state.commit).toHaveBeenCalledTimes(1);
      expect(undo!.undoStack.length).toBe(undoBefore + 1);

      await handler.onPointerUp(
        pointerEvent('pointerup', { clientX: 430, clientY: 220 }),
        canvas,
      );
      expect(state.commit).toHaveBeenCalledTimes(1);
      expect(undo!.undoStack.length).toBe(undoBefore + 1);

      undo!.undo();
      expect(graph.getNode(copyId)).toBeUndefined();
      expect(
        textFragmentToPmJson(graph.getNode(sourceId)!.components.text!.doc),
      ).toEqual(expectedTextJson);
    } finally {
      layer.destroy();
      undo?.destroy();
      ydoc?.destroy();
    }
  });

  it('Alt-drag overlapping staged absorbers stay acyclic', async () => {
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
        dragOrigin(sourceIds[0]!, { x: 810, y: 150 }, sourceIds, {
          altKey: true,
        }),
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
      const previewRootOrder = ctx.localScene
        .getEffectiveChildEntries(null)
        .map(({ id }) => id);

      await handler.onEscape(escapeContext(canvas, 1210, 150)).task;

      expect(findHierarchyCycle(graph)).toBeNull();
      for (const [index, sourceId] of sourceIds.entries()) {
        expect(graph.getNode(sourceId)).toEqual(sourceBefore[index]);
      }
      for (const copyId of copyIds) {
        expect(graph.getNode(copyId)?.parentId).toBeNull();
      }
      expect(copyIds).toContain(graph.getNode(ordinaryTargetId)?.parentId);
      expect(
        moveNodeSpy.mock.calls.filter(
          ([movedId, parentId]) =>
            movedId === ordinaryTargetId &&
            copyIds.includes(parentId as string),
        ),
      ).toHaveLength(1);
      expect(graph.getRootIds()).toEqual(
        previewRootOrder.filter((id) => id !== ordinaryTargetId),
      );
      expect(undo!.undoStack.length).toBe(undoBefore + 1);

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
      expect(state.commit).toHaveBeenCalledTimes(1);
      expect(undo!.undoStack.length).toBe(undoBefore + 1);

      undo!.undo();
      expect(snapshotGraph(graph)).toEqual(beforeGesture);
    } finally {
      moveNodeSpy.mockRestore();
      layer.destroy();
      undo?.destroy();
      ydoc?.destroy();
    }
  });

  it('Alt-drag finalized by Escape absorbs overlapping siblings in the same undo entry and ignores late pointerup', async () => {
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
    const targetWorldBefore = getWorldTransform(graph, target.id);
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

      expect(graph.getNode(target.id)?.parentId).toBe(copyId);
      expect(getWorldTransform(graph, target.id)).toMatchObject(
        targetWorldBefore,
      );
      expect(undo!.undoStack.length).toBe(undoBefore + 1);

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
      expect(state.commit).toHaveBeenCalledTimes(1);
      expect(undo!.undoStack.length).toBe(undoBefore + 1);

      undo!.undo();
      expect(snapshotGraph(graph)).toEqual(beforeGesture);
    } finally {
      layer.destroy();
      undo?.destroy();
      ydoc?.destroy();
    }
  });

  it('Alt-drag finalized by Escape is one undoable action and ignores late pointerup', async () => {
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
      // The copy travels exactly the pointer's own distance from the PRESS —
      // grabbed at (450,390) and released at (650,650), so +200/+260 from the
      // frame's (400,400). It used to land on (580,640), twenty short on each
      // axis: the copy was created by the move that crossed the drag threshold
      // and the gesture re-anchored there, spending that first (20,20) on
      // making the copy rather than on carrying it.
      expect(preview?.overrides.get(stagedCopyId)?.transform).toMatchObject({
        x: 600,
        y: 660,
      });

      // A long gesture must not rely on UndoManager's capture timeout to merge
      // threshold-cross duplication with terminal movement.
      undo!.stopCapturing();
      pressKeydown(
        new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }),
      );
      await vi.waitFor(() => expect(state.commit).toHaveBeenCalledTimes(1));

      expect(graph.getNode(stagedCopyId)?.components.transform).toMatchObject({
        x: 600,
        y: 660,
      });

      layer.route(
        pointerEvent('pointerup', { clientX: 650, clientY: 650, altKey: true }),
        canvas,
      );
      await Promise.resolve();

      expect(state.commit).toHaveBeenCalledTimes(1);
      expect(graph.getRootIds()).toHaveLength(before.size + 1);

      undo!.undo();
      expect(graph.getAllNodes()).toEqual(before);
    } finally {
      layer.destroy();
      undo?.destroy();
      ydoc?.destroy();
    }
  });

  it('routes Escape through InteractionLayer and commits a path vertex drag once', async () => {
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
      await vi.waitFor(() => expect(state.commit).toHaveBeenCalledTimes(1));

      layer.route(
        pointerEvent('pointerup', { clientX: 322, clientY: 12 }),
        canvas,
      );

      expect(state.commit).toHaveBeenCalledTimes(1);
      expect(state.commit).toHaveBeenCalledWith(
        'Edit path',
        expect.any(Function),
      );
      expect(
        graph.getNode('path-1')?.components.path?.subPaths[0]?.vertices[0],
      ).toMatchObject({ x: 20, y: 10 });
    } finally {
      layer.destroy();
    }
  });

  it('routes Escape through InteractionLayer and finishes scale at its visible preview', async () => {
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
      await vi.waitFor(() =>
        expect(state.commit).toHaveBeenCalledWith(
          'Scale',
          expect.any(Function),
        ),
      );

      expect(graph.getNode('a')?.components.transform.width).toBe(120);
    } finally {
      layer.destroy();
    }
  });

  it('finishes a node drag at the current preview instead of reverting it', async () => {
    const { graph, handler, canvas } = setup(['a']);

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
      x: 40,
      y: 20,
    });
    expect(resolution.releasePointer).toBe(true);
  });

  it('finishes resize and rotate gestures at their visible previews', async () => {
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
    expect(resize.graph.getNode('a')?.components.transform.width).toBe(120);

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
    expect(rotate.graph.getNode('a')?.components.transform.rotation).not.toBe(
      0,
    );
  });

  it('finishes a corner-radius adjustment at the visible preview', async () => {
    const { graph, handler, canvas } = setup(['a']);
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
      uniformValue(36),
    );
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
    expect(state.select).toHaveBeenLastCalledWith([
      nodeSceneTarget(innerFrame.id),
    ]);

    handler.onPointerDown(
      pointerEvent('pointerdown', { clientX: 530, clientY: 30 }),
      canvas,
    );
    await handler.onPointerUp(
      pointerEvent('pointerup', { clientX: 530, clientY: 30 }),
      canvas,
    );
    expect(state.select).toHaveBeenLastCalledWith([
      nodeSceneTarget(instance.id),
    ]);

    handler.onPointerMove(
      pointerEvent('pointermove', { clientX: 530, clientY: 30 }),
      canvas,
    );
    expect(state.setHovered).toHaveBeenLastCalledWith(target);

    handler.onPointerDown(
      pointerEvent('pointerdown', { clientX: 530, clientY: 30 }),
      canvas,
    );
    expect(state.select).toHaveBeenLastCalledWith([target]);
  });

  it('points at a hairline inside an instance from exactly where it points at one outside', () => {
    // The user cannot see the boundary of a component instance while pointing,
    // so the boundary must not change what pointing costs. TWO identical
    // hairlines, 80 × 1 — one a logical layer inside an instance, the other an
    // ordinary node on open canvas — and the same near miss below each.
    const harness = setup(['component-instance']);
    const { graph, handler, state, canvas, ctx } = harness;
    const layerId = componentLayerId('hairline');
    const hairline = (x: number, y: number) => ({
      transform: { x, y, width: 80, height: 1, rotation: 0 },
    });
    const set = {
      ...createNode('frame', {
        transform: { x: 1000, y: 1000, width: 100, height: 100, rotation: 0 },
        componentSet: { defaultVariantId: 'component-variant', variantAxes: [] },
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
      ...createNode('line', { ...hairline(10, 50), componentLayer: { id: layerId } }),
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
        pageId === 'page-1' && nodeId === set.id ? graph.getNode(set.id) : undefined,
      getVariant: ({ pageId, componentSetId, variantId }) =>
        pageId === 'page-1' && componentSetId === set.id && variantId === variant.id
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
      pointerEvent('pointermove', { clientX: 350, clientY: nearMiss }),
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

/**
 * THE ONLY ROUTE A NON-POINTER CANCELLATION TAKES.
 *
 * A window blur, a page hide, a page or document swap and an interaction reset
 * all reach a handler through `onCancel` and never through a pointer event, so
 * this is the one path by which a live Option drag — a presence frame, two
 * owner-scoped LocalScene claims, and a whole projected duplicate forest — gets
 * released. The suites elsewhere drive `session.cancel(cause)` directly and
 * prove what the SESSION does with a cause; these two prove that the cause
 * reaches it at all.
 */
describe('SelectionHandler — the layer abandons a drag with the cause it named', () => {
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

    // The gesture really is in Duplicate mode before anything abandons it: a
    // copy is selected, it is not in the document, and the overlay is holding
    // the projection.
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

      // THE CAUSE SURVIVES THE TRIP. The inherited `onCancel` synthesizes a
      // pointercancel and routes it back through `onPointerUp`, which would
      // tell the gesture it was abandoned by the POINTER — one answer for
      // seven different questions.
      expect(cancelSpy).toHaveBeenCalledWith('window-blur');
      expectAbandoned(harness, before);
    } finally {
      cancelSpy.mockRestore();
      layer.destroy();
    }
  });

  it('releases the drag even when there is nothing to synthesize a release from', () => {
    // The inherited `onCancel` can only act by MANUFACTURING a pointercancel,
    // so it returns without doing anything at all when it has no event or no
    // canvas to manufacture one against — and a drag told nothing keeps its
    // presence frame, its overlay claims and its whole projected forest alive
    // with no gesture left to release them.
    const { harness, layer, before } = optionDragInProgress();

    try {
      layer.cancelActive('page-hidden', undefined, null);

      expectAbandoned(harness, before);
    } finally {
      layer.destroy();
    }
  });
});
