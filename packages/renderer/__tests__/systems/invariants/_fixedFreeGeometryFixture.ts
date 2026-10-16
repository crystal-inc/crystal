import { expect } from 'vitest';
import * as Y from 'yjs';
import { createNode, type NodeType } from '@repo/engine/nodes';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import {
  SceneGraph,
  LocalScene,
  type SceneGraphLike,
} from '@repo/engine/scene';
import { SpatialIndex, WorldTransformCache } from '@repo/engine/geometry';
import type { SharedEngineContext } from '../../../src/core/EnginePlugin';
import { KeyboardEmitter } from '../../../src/core/KeyboardEmitter';
import { InteractionTaskScope } from '../../../src/interactions/InteractionTaskScope';
import { FULL_DETAIL } from '../../../src/core/lod';
import { nodeSelection, emptyComponentIndex } from '../../_sceneSelection';
import {
  SceneGeometryProjection,
  SceneGeometrySystem,
} from '../../../src/systems/SceneGeometryProjection';
import { graphGeometryRead } from '../../../src/systems/sceneGeometry/readPlan';
import type {
  GesturePresence,
  PresenceProvider,
} from '../../../src/core/PresenceProvider';
import {
  createCreationPropertiesResolver,
  type CanvasStateProvider,
  type DirtyFlags,
} from '../../../src/types';
import type { GeometryStage } from '../../../src/systems/sceneGeometry/types';
import { DEFAULT_GEOMETRY_STAGES } from '../../../src/systems/sceneGeometry/defaultStages';
import { drainNodeChanges } from '../../_nodeChanges';
import { effectiveSceneGraph } from '../../../src/rendering/helpers/effectiveSceneGraph';

export function drain(graph: SceneGraph): DirtyFlags {
  const changes = drainNodeChanges(graph);
  return {
    isEmpty: changes.nodes.size === 0,
    ...changes,
    viewport: false,
    selection: false,
    background: false,
    cursor: false,
    editing: false,
    tokens: false,
    presence: false,
  };
}
export function allDirty(): DirtyFlags {
  return {
    isEmpty: false,
    nodes: new Set(['__all__']),
    nodeTouches: new Map(),
    transformPositionOnly: new Map(),
    viewport: false,
    selection: false,
    background: false,
    cursor: false,
    editing: false,
    tokens: false,
    presence: false,
  };
}
function sizes(graph: SceneGraphLike) {
  return new Map(
    [...graph.getAllNodes()]
      .filter(([, n]) => n.components.children !== undefined)
      .map(([id, n]) => [
        id,
        {
          width: n.components.transform.width,
          height: n.components.transform.height,
        },
      ]),
  );
}
function canonicalValue(value: unknown): unknown {
  if (value instanceof Y.AbstractType) return canonicalValue(value.toJSON());
  if (value instanceof Uint8Array) return value;
  if (Array.isArray(value)) return value.map(canonicalValue);
  if (value !== null && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, canonicalValue(item)]),
    );
  return value;
}
function plain(graph: SceneGraphLike) {
  return [...graph.getAllNodes()].map(([id, n]) => ({
    id,
    parent: n.parentId,
    type: n.type,
    components: canonicalValue(n.components),
  }));
}
function fixedTextDefaults() {
  const text = createNode('text').components.text;
  if (!text) throw new Error('canonical text defaults unavailable');
  return { ...text, autoResize: 'fixed' as const };
}
export function source(
  kind: NodeType = 'rect',
  parentKind: 'free' | 'group' | 'flex' | 'hugFlex' | 'componentSet' = 'free',
  rotation = 0,
  skew = 0,
  ownLayout = false,
) {
  const doc = new Y.Doc();
  doc.clientID = 219;
  const graph = new SceneGraph(
    doc,
    doc.getMap<Y.Map<unknown>>('nodes'),
    Symbol('test'),
  );
  const outer = createNode('frame', {
    transform: {
      x: 41,
      y: 29,
      width: 800,
      height: 600,
      rotation: rotation,
      skew: skew,
    },
  });
  outer.id = 'outer';
  graph.addNode(outer);
  const parent = createNode(parentKind === 'group' ? 'group' : 'frame', {
    transform: {
      x: 13,
      y: 17,
      width: 500,
      height: 400,
      rotation: -rotation,
      skew: 0,
    },
    ...(parentKind === 'flex' || parentKind === 'hugFlex'
      ? {
          children: {
            clipContent: false,
            flexLayout:
              parentKind === 'hugFlex'
                ? {
                    ...DEFAULT_FLEX_LAYOUT,
                    sizing: { horizontal: 'hug', vertical: 'hug' },
                  }
                : DEFAULT_FLEX_LAYOUT,
          },
        }
      : {}),
    ...(parentKind === 'componentSet'
      ? { componentSet: { defaultVariantId: '', variantAxes: [] } }
      : {}),
  });
  parent.id = 'p';
  graph.addNode(parent, 'outer');
  const child = createNode(kind, {
    transform: {
      x: 30,
      y: 40,
      width: 70,
      height: 50,
      rotation: 17,
      skew: 7,
      flipHorizontal: true,
    },
    constraints: { horizontal: 'max', vertical: 'scale' },
    ...(kind === 'text' ? { text: fixedTextDefaults() } : {}),
    ...(ownLayout
      ? { children: { clipContent: false, flexLayout: DEFAULT_FLEX_LAYOUT } }
      : {}),
  });
  child.id = 'c';
  graph.addNode(child, 'p');
  if (kind === 'frame') {
    const nested = createNode('rect', {
      transform: {
        x: 10,
        y: 20,
        width: 15,
        height: 16,
        rotation: -21,
        skew: -9,
      },
    });
    nested.id = 'desc';
    graph.addNode(nested, 'c');
  }
  const sibling = createNode('rect', {
    transform: { x: 150, y: 170, width: 20, height: 30 },
  });
  sibling.id = 's';
  graph.addNode(sibling, 'p');
  const bytes = Y.encodeStateAsUpdate(doc);
  graph.destroy();
  doc.destroy();
  return bytes;
}
/** Full typed test ports: unused mutations throw rather than silently altering the oracle. */
function unexpectedTestCall(): never {
  throw new Error('Unexpected fixed-FREE fixture port call');
}
export function fixtureState(
  graph: SceneGraph,
  editing: () => string | null,
  allowed: () => boolean,
): CanvasStateProvider {
  const selection = nodeSelection();
  return {
    isEditable: () => true,
    getScene: () => ({
      nodes: graph.getAllNodes(),
      rootIds: graph.getRootIds(),
    }),
    getGraph: () => graph,
    getSelection: () => selection,
    getComponentIndex: () => emptyComponentIndex,
    getViewport: () => ({ x: 0, y: 0, scale: 1 }),
    getActiveTool: () => ({ activeTool: 'move', activeSubTool: 'move' }),
    getCreationProperties: createCreationPropertiesResolver(),
    getTheme: () => ({
      theme: 'light',
      dotColor: 0,
      background: 0,
      selectionColor: 0,
      backgroundPattern: 'dots',
      canvasColor: '#fff',
    }),
    getEditingState: () => ({
      nodeId: editing(),
      cursorPos: 0,
      selectionStart: null,
      selectionEnd: null,
    }),
    getEditingPathId: () => null,
    getPages: () => [],
    getActivePageId: () => '',
    getLocks: () => ({
      isEscapeLocked: () => false,
      isEnterLocked: () => false,
    }),
    // Synthetic host ownership follows its existing local-publication permission.
    getGeometryPublicationPermit: (source) =>
      source.local && allowed() ? allowed : null,
    canCommitDerivedGeometry: allowed,
    canProjectDerivedGeometry: allowed,
    commitEphemeral: (fn) => graph.batchUpdate(fn),
    addNode: unexpectedTestCall,
    removeNode: unexpectedTestCall,
    moveNode: unexpectedTestCall,
    reorderChildren: unexpectedTestCall,
    updateNode: unexpectedTestCall,
    updateComponent: unexpectedTestCall,
    updateCollectionItem: unexpectedTestCall,
    insertCollectionItem: unexpectedTestCall,
    removeCollectionItem: unexpectedTestCall,
    commit: unexpectedTestCall,
    commitWithHistoryReceipt: unexpectedTestCall,
    commitEditIntents: unexpectedTestCall,
    select: unexpectedTestCall,
    deselect: unexpectedTestCall,
    toggleSelect: unexpectedTestCall,
    clearSelection: unexpectedTestCall,
    setHovered: unexpectedTestCall,
    setDropTargetFrame: unexpectedTestCall,
    setViewport: unexpectedTestCall,
    setActiveTool: unexpectedTestCall,
    setActiveSubTool: unexpectedTestCall,
    setCursor: unexpectedTestCall,
    setActivePage: unexpectedTestCall,
    setLock: unexpectedTestCall,
    clearLock: unexpectedTestCall,
    tryReleaseLock: unexpectedTestCall,
    setEditingPathId: unexpectedTestCall,
    createComponentFromSelection: unexpectedTestCall,
    createInstance: unexpectedTestCall,
    removeComponent: unexpectedTestCall,
    toggleAutoLayoutOnSelection: unexpectedTestCall,
    nudgeSelection: unexpectedTestCall,
    enterEditing: unexpectedTestCall,
    exitEditing: unexpectedTestCall,
    updateEditingCursor: unexpectedTestCall,
    subscribe: unexpectedTestCall,
  };
}
export function fixturePresence(
  local: () => GesturePresence | null,
  remote: () => ReadonlyMap<number, GesturePresence>,
): PresenceProvider {
  return {
    getLocalPresence: local,
    getRemotePresences: remote,
    getKeyedPresences: () => new Map(),
    setLocalPresence: unexpectedTestCall,
    subscribe: unexpectedTestCall,
    setLocalKey: unexpectedTestCall,
    setSharedKey: unexpectedTestCall,
    subscribeKeyed: unexpectedTestCall,
  };
}
function fixtureGesture(): GesturePresence {
  return {
    gestureId: 'test-drag',
    kind: 'drag',
    nodeIds: ['c'],
    overrides: new Map(),
  };
}
export function fixture(seed: Uint8Array, stages?: readonly GeometryStage[]) {
  const doc = new Y.Doc();
  doc.clientID = 220;
  Y.applyUpdate(doc, seed);
  const graph = new SceneGraph(
    doc,
    doc.getMap<Y.Map<unknown>>('nodes'),
    Symbol('test'),
  );
  const local = new LocalScene(graph);
  let localPresence: GesturePresence | null = null,
    remotePresence = false,
    editing: string | null = null,
    allowed = true;
  const context: SharedEngineContext = {
    canvas: document.createElement('canvas'),
    state: fixtureState(
      graph,
      () => editing,
      () => allowed,
    ),
    localScene: local,
    presence: fixturePresence(
      () => localPresence,
      () => new Map(remotePresence ? [[1, fixtureGesture()]] : []),
    ),
    keyboard: new KeyboardEmitter(),
    dirtyTracker: {
      flush: unexpectedTestCall,
      markAll: unexpectedTestCall,
      markNode: unexpectedTestCall,
      markGeometryPending: () => {
        throw new Error('unexpected pending text geometry');
      },
    },
    getPlugin: () => undefined,
    requestRender: () => {},
    textEditing: null,
    worldTransformCache: new WorldTransformCache(),
    spatialIndex: new SpatialIndex(),
    insertionIndex: new SpatialIndex(),
    insertionIndexGraph: null,
    insertionIndexVersion: 0,
    interactionTasks: new InteractionTaskScope(),
    lodFlags: { ...FULL_DETAIL },
  };
  const projection = new SceneGeometryProjection({
      textLayoutMetrics: null,
      ...(stages ? { stages } : {}),
    }),
    system = new SceneGeometrySystem(projection);
  system.init(context);
  // Correctness setup only: force successful settled full syncs; never a performance warmup recipe.
  for (let n = 0; n < 3; n++) {
    system.update(allDirty());
    system.takeFrameStats();
    drain(graph);
  }
  const prior = sizes(effectiveSceneGraph(graph, local));
  return {
    doc,
    graph,
    local,
    context,
    projection,
    system,
    prior,
    setPresence(localValue: boolean, remoteValue = false) {
      localPresence = localValue ? fixtureGesture() : null;
      remotePresence = remoteValue;
    },
    setEditing(id: string | null) {
      editing = id;
    },
    setAllowed(value: boolean) {
      allowed = value;
    },
    close() {
      system.destroy();
      context.keyboard.destroy();
      context.worldTransformCache.clear();
      context.spatialIndex.clear();
      context.insertionIndex.clear();
      local.clearAll();
      graph.destroy();
      doc.destroy();
    },
  };
}
type GeometryOwner = Pick<
  ReturnType<typeof fixture>,
  'graph' | 'system' | 'close'
>;
export function withGeometryPair<Owner extends GeometryOwner>(
  create: () => Owner,
  run: (candidate: Owner, reference: Owner) => void,
) {
  const candidate = create(),
    reference = create();
  try {
    run(candidate, reference);
  } finally {
    candidate.close();
    reference.close();
  }
}
export function projectConservatively(
  owner: Pick<GeometryOwner, 'graph' | 'system'>,
) {
  const dirty = drain(owner.graph);
  owner.system.update({
    ...dirty,
    transformPositionOnly: new Map([...dirty.nodes].map((id) => [id, false])),
  });
}
export function positionWidthStage(id: string, settled = false): GeometryStage {
  return {
    name: 'auto-layout',
    project({ read, affectedIds }) {
      const node = read.getNode(id);
      if (!node || !affectedIds.has(id)) return new Map();
      const width = Math.abs(node.components.transform.x) + 100;
      return settled && node.components.transform.width === width
        ? new Map()
        : new Map([
            [id, { transform: { ...node.components.transform, width } }],
          ]);
    },
  };
}
export function assertProjectionAuthority(
  seed: Uint8Array,
  scope: 'root' | 'free-child',
  kind: 'custom-stage' | 'subclass' | 'own-method' | 'clone' | 'default',
  x = 72,
) {
  const id = scope === 'root' ? 'r' : 'c';
  let calls = 0;
  class Derived extends SceneGeometryProjection {
    override project(...args: Parameters<SceneGeometryProjection['project']>) {
      calls++;
      return super.project(...args);
    }
  }
  const override = kind === 'subclass' || kind === 'own-method';
  const projection =
    kind === 'subclass'
      ? new Derived({ textLayoutMetrics: null })
      : new SceneGeometryProjection({ textLayoutMetrics: null });
  if (kind === 'own-method') {
    const original = projection.project;
    Object.defineProperty(projection, 'project', {
      configurable: true,
      value(...args: Parameters<SceneGeometryProjection['project']>) {
        calls++;
        return original.apply(projection, args);
      },
    });
  }
  const stages =
    kind === 'custom-stage'
      ? [positionWidthStage(id, scope === 'root')]
      : kind === 'clone'
        ? DEFAULT_GEOMETRY_STAGES.map((stage) => ({ ...stage }))
        : undefined;
  const owner = fixture(seed, stages);
  const system = override ? new SceneGeometrySystem(projection) : owner.system;
  try {
    if (override) {
      system.init(owner.context);
      system.update(allDirty());
      system.takeFrameStats();
      drain(owner.graph);
    }
    calls = 0;
    if (scope === 'root' && kind === 'custom-stage') {
      expect(owner.graph.getNode(id)!.parentId).toBeNull();
      expect(system.getDiagnostics()).toEqual([]);
    }
    const canonicalWidth = owner.graph.getNode(id)!.components.transform.width;
    owner.graph.updateComponent(id, 'transform', { x });
    const dirty = drain(owner.graph);
    if (scope === 'root' && kind === 'custom-stage')
      expect(dirty.transformPositionOnly?.get(id)).toBe(true);
    system.update(dirty);
    if (kind === 'custom-stage') {
      expect(owner.local.getEffectiveNode(id)!.components.transform.width).toBe(
        Math.abs(x) + 100,
      );
      expect(owner.graph.getNode(id)!.components.transform.width).toBe(
        canonicalWidth,
      );
    }
    if (override) expect(calls).toBeGreaterThan(0);
    if (kind === 'default') {
      expect(owner.graph.getNode(id)!.components.transform).toMatchObject({
        x,
        width: 110,
      });
      expect(system.getDiagnostics()).toEqual([]);
      expect(system.takeFrameStats().passes).toBe(0);
    } else expect(system.takeFrameStats().passes).toBeGreaterThan(0);
  } finally {
    if (override) system.destroy();
    owner.close();
  }
}
export function full(owner: ReturnType<typeof fixture>) {
  const result = new SceneGeometryProjection({
    textLayoutMetrics: null,
  }).project(graphGeometryRead(effectiveSceneGraph(owner.graph, owner.local)), {
    previousContainerSizes: owner.prior,
  });
  // The full oracle projects received/initial data privately too. Compare its
  // effective result and keep byte-level proof that neither path authored it.
  const overlay = owner.local.forOwner('full-reference', {
    role: 'derived-background',
  });
  overlay.batch(() => {
    for (const [id, patch] of result.patches) {
      const canonical = owner.graph.getNode(id)!;
      const transform = Object.fromEntries(
        Object.entries(patch.transform ?? {}).filter(
          ([field, value]) =>
            value !== Reflect.get(canonical.components.transform, field),
        ),
      );
      overlay.overrideNode(id, { transform });
    }
  });
  return result;
}
export function compare(
  a: ReturnType<typeof fixture>,
  b: ReturnType<typeof fixture>,
) {
  expect(plain(effectiveSceneGraph(a.graph, a.local))).toEqual(
    plain(effectiveSceneGraph(b.graph, b.local)),
  );
  expect(Y.encodeStateAsUpdate(a.doc)).toEqual(Y.encodeStateAsUpdate(b.doc));
  expect(Y.encodeSnapshot(Y.snapshot(a.doc))).toEqual(
    Y.encodeSnapshot(Y.snapshot(b.doc)),
  );
}
