/**
 * fast-check arbitraries, fake PIXI primitives and CanvasStateProvider / PresenceProvider
 * harnesses for `NodeSyncRenderer` invariant tests.
 *
 * Underscore-prefixed so Vitest's `__tests__/**\/*.test.ts` glob doesn't pick
 * it up as a test file (matching the existing convention in
 * `packages/workspace/__tests__/invariants/_arbitraries.ts`).
 *
 * The goal is to exercise `NodeSyncRenderer` against a REAL `SceneGraph` (from
 * `@repo/workspace`) but with a fake PIXI surface — that gives us the highest
 * integration fidelity at the "which shape is parented where" layer, which is
 * where canvas bugs surface.
 */

import fc from 'fast-check';
import { vi } from 'vitest';

import type { BaseNode, TransformComponent } from '@repo/engine/nodes';
import { LocalScene, SceneGraph } from '@repo/engine/scene';
import { createStandaloneSceneGraph } from '@repo/engine/testing';

import type { CanvasStateProvider } from '../../../src/types';
import type { GesturePresence, KeyedPresence, NodeComponentOverride, PresenceProvider } from '../../../src/core/PresenceProvider';
import type { EngineContext } from '../../../src/core/EnginePlugin';

// ---------------------------------------------------------------------------
// Fake PIXI Container
// ---------------------------------------------------------------------------
//
// Minimal struct that matches the subset of `Container` that `NodeSyncRenderer`
// and the fake shapes rely on. Tracks parent + children explicitly so the
// shape-tree invariants can be asserted just by reading public fields.

export class FakeContainer {
  children: FakeContainer[] = [];
  parent: FakeContainer | null = null;
  destroyed = false;
  interactive = false;
  cursor = 'default';

  addChild(child: FakeContainer): void {
    if (child.parent === this) {
      // Already attached — normalise position to "end" like PIXI does.
      const idx = this.children.indexOf(child);
      if (idx >= 0) this.children.splice(idx, 1);
      this.children.push(child);
      return;
    }
    if (child.parent) child.parent.removeChild(child);
    child.parent = this;
    this.children.push(child);
  }

  removeChild(child: FakeContainer): void {
    const idx = this.children.indexOf(child);
    if (idx >= 0) this.children.splice(idx, 1);
    if (child.parent === this) child.parent = null;
  }

  setChildIndex(child: FakeContainer, index: number): void {
    const current = this.children.indexOf(child);
    if (current < 0) return;
    this.children.splice(current, 1);
    this.children.splice(Math.max(0, Math.min(index, this.children.length)), 0, child);
  }

  destroy(_opts?: { children?: boolean }): void {
    if (this.destroyed) return;
    this.destroyed = true;
    // PIXI destroys children transitively when { children: true }.
    const kids = [...this.children];
    for (const k of kids) k.destroy({ children: true });
    this.children.length = 0;
    if (this.parent) this.parent.removeChild(this);
  }
}

/**
 * Install a stub `pixi.js` module ONLY for the duration of a single test
 * module. Every test file that imports NodeSyncRenderer must run this once
 * at the top level via `vi.mock('pixi.js', () => installPixiStub())`.
 */
export function installPixiStub(): { Container: typeof FakeContainer } {
  return { Container: FakeContainer };
}

// ---------------------------------------------------------------------------
// Fake shape + shape factory
// ---------------------------------------------------------------------------

/**
 * Fake shape that tracks lifecycle counts. `container` is a FakeContainer so
 * we can check parent/child relationships after `update(dirty)`.
 *
 * For frame nodes we also expose a `childContainer` so `NodeSyncRenderer`'s
 * `getChildContainer(shape)` dispatch routes children under it — mirroring
 * what the real `FrameShape` does via `ClipRegion`.
 */
export class FakeShape {
  readonly container: FakeContainer;
  /** Only frames expose this (duck-typed by NodeSyncRenderer.getChildContainer). */
  readonly childContainer?: FakeContainer;
  readonly type: string;
  readonly nodeId: string;
  updateCount = 0;
  destroyCount = 0;
  lastNode: BaseNode;

  constructor(node: BaseNode) {
    this.container = new FakeContainer();
    this.type = node.type;
    this.nodeId = node.id;
    this.lastNode = node;
    if (node.type === 'frame') {
      this.childContainer = new FakeContainer();
      this.container.addChild(this.childContainer);
    }
  }

  init(): void {
    // No-op — parity with BaseShape.init, which runs redraw. We don't draw.
  }

  update(node: BaseNode): void {
    this.lastNode = node;
    this.updateCount++;
  }

  destroy(): void {
    this.destroyCount++;
    this.container.destroy({ children: true });
  }

  isViewportScaleDependent(): boolean {
    return false;
  }
}

/**
 * A ShapeFactory-compatible stand-in — returns a FakeShape for any node type
 * we care about in these tests. The real `ShapeFactory` requires you to
 * register per-type constructors; we short-circuit that so every node type
 * gets a shape (nothing invariant here cares about per-type drawing).
 */
export function createFakeShapeFactory(): {
  has(type: string): boolean;
  create(node: BaseNode, ctx: EngineContext): FakeShape;
} {
  return {
    has: (_type: string) => true,
    create: (node: BaseNode, _ctx: EngineContext) => {
      const s = new FakeShape(node);
      s.init();
      return s;
    },
  };
}

// ---------------------------------------------------------------------------
// Fake PresenceProvider
// ---------------------------------------------------------------------------

export class FakePresenceProvider implements PresenceProvider {
  private local: GesturePresence | null = null;
  private remote: ReadonlyMap<number, GesturePresence> = new Map();
  private readonly listeners = new Set<() => void>();
  private readonly keyedData = new Map<string, Map<string, unknown>>();
  private readonly keyedSubscribers = new Set<{
    pattern: string;
    cb: (userId: string, key: string, value: unknown) => void;
  }>();

  getLocalPresence(): GesturePresence | null {
    return this.local;
  }

  setLocalPresence(next: GesturePresence | null): void {
    this.local = next;
    for (const cb of this.listeners) cb();
  }

  getRemotePresences(): ReadonlyMap<number, GesturePresence> {
    return this.remote;
  }

  subscribe(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  setLocalKey<T>(_key: string, _value: T | null): void {
    // no-op in fake — local-only channel
  }

  setSharedKey<T>(_key: string, _value: T | null): void {
    // no-op in fake
  }

  getKeyedPresences(): ReadonlyMap<string, KeyedPresence> {
    const result = new Map<string, KeyedPresence>();
    for (const [userId, keys] of this.keyedData) {
      result.set(userId, Object.fromEntries(keys));
    }
    return result;
  }

  subscribeKeyed(
    pattern: string,
    cb: (userId: string, key: string, value: unknown) => void,
  ): () => void {
    const sub = { pattern, cb };
    this.keyedSubscribers.add(sub);
    return () => this.keyedSubscribers.delete(sub);
  }
}

/**
 * Build a `GesturePresence` from a sparse per-node transform patch. Callers pass
 * only the transform fields they exercise (e.g. `{ x: 999 }`); the helper fills
 * the rest of the `TransformComponent` with neutral defaults and wraps it in the
 * component-override shape (`{ transform: {...} }`) the renderer reads. The patch
 * x/y are treated as WORLD-space, matching the override contract — the renderer
 * subtracts the effective parent offset on merge (zero for rooted nodes).
 */
export function makeGesturePresence(
  patches: ReadonlyMap<string, Partial<TransformComponent>>,
): GesturePresence {
  const overrides = new Map<string, NodeComponentOverride>();
  for (const [id, patch] of patches) {
    overrides.set(id, {
      transform: { x: 0, y: 0, width: 0, height: 0, rotation: 0, ...patch },
    });
  }
  return {
    gestureId: 'gesture-test',
    kind: 'drag',
    nodeIds: [...patches.keys()],
    overrides,
  };
}

// ---------------------------------------------------------------------------
// Fake CanvasStateProvider backed by a real SceneGraph + Yjs doc
// ---------------------------------------------------------------------------

/**
 * Create a fresh engine SceneGraph + CanvasStateProvider that reads from it.
 * Every production verb (select, setHovered, setViewport, etc.) is a no-op —
 * only `getGraph()` and `getActivePageId()` matter for the renderer tests.
 *
 * We target the production Yjs-backed `SceneGraph` from `@repo/engine/scene`
 * via `createStandaloneSceneGraph()` — tests exercise the same
 * implementation the app runs, not a parallel in-memory stub.
 */
export function freshRendererHarness(): {
  graph: SceneGraph;
  provider: CanvasStateProvider;
  presence: FakePresenceProvider;
  context: EngineContext;
  layers: { background: FakeContainer; content: FakeContainer; ui: FakeContainer };
} {
  const graph = createStandaloneSceneGraph();

  const provider: CanvasStateProvider = {
    getScene: () => ({ nodes: graph.getAllNodes(), rootIds: graph.getRootIds() }),
    getGraph: () => graph,
    getSelection: () => ({ selectedIds: new Set(), hoveredId: null, dropTargetFrameId: null }),
    getViewport: () => ({ x: 0, y: 0, scale: 1 }),
    getActiveTool: () => ({ activeTool: 'move', activeSubTool: 'move' } satisfies ReturnType<CanvasStateProvider['getActiveTool']>),
    getTheme: () => ({
      theme: 'light',
      dotColor: 0,
      background: 0,
      primaryColor: 0,
      selectionColor: 0,
      backgroundPattern: 'dots',
      canvasColor: '#fff',
    }),
    getEditingPathId: () => null,
    getPages: () => [{ id: 'page-1', name: 'Page 1' }],
    getActivePageId: () => 'page-1',
    getLocks: () => ({ isEscapeLocked: () => false, isEnterLocked: () => false }),
    addNode: (node, parentId) => graph.addNode(node, parentId),
    removeNode: (id) => graph.removeNode(id),
    moveNode: (id, parentId, index) => graph.moveNode(id, parentId, index),
    reorderChildren: (pid, order) => graph.reorderChildren(pid, order),
    updateNode: (id, partial) => graph.updateNode(id, partial),
    updateComponent: (id, key, partial) => graph.updateComponent(id, key, partial),
    updateCollectionItem: (id, collection, index, partial) => graph.updateCollectionItem(id, collection, index, partial),
    insertCollectionItem: (id, collection, item, index) => graph.insertCollectionItem(id, collection, item, index),
    removeCollectionItem: (id, collection, index) => graph.removeCollectionItem(id, collection, index),
    toggleAutoLayoutOnSelection: vi.fn(),
    commit: (_label, fn) => Promise.resolve(fn(graph)),
    commitEphemeral: (fn) => fn(),
    select: vi.fn(),
    deselect: vi.fn(),
    toggleSelect: vi.fn(),
    clearSelection: vi.fn(),
    setHovered: vi.fn(),
    setDropTargetFrame: vi.fn(),
    setViewport: vi.fn(),
    setActiveTool: vi.fn(),
    setActiveSubTool: vi.fn(),
    setCursor: vi.fn(),
    setActivePage: vi.fn(),
    setCanvasBackground: vi.fn(),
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
    }),
    enterEditing: vi.fn(),
    exitEditing: vi.fn(),
    updateEditingCursor: vi.fn(),
    subscribe: () => () => {},
  };

  const presence = new FakePresenceProvider();

  const background = new FakeContainer();
  const content = new FakeContainer();
  const ui = new FakeContainer();

  // Only the fields NodeSyncRenderer actually reads. `as unknown as` is fine
  // because the renderer never touches the full `Application` surface.
  const context = {
    app: {} as never,
    canvas: {} as never,
    layers: { background, content, ui },
    state: provider,
    presence,
    keyboard: {} as never,
    dirtyTracker: {
      flush: () => ({
        isEmpty: true,
        nodes: new Set<string>(),
        nodeTouches: new Map(),
        viewport: false,
        selection: false,
        background: false,
        cursor: false,
        editing: false,
        variables: false,
        presence: false,
      }),
      markAll: () => {},
      markNode: () => {},
    },
    getPlugin: () => undefined,
    requestRender: () => {},
    textEditing: null,
    worldTransformCache: {} as never,
    localScene: new LocalScene(graph),
  } as unknown as EngineContext;

  return { graph, provider, presence, context, layers: { background, content, ui } };
}

// ---------------------------------------------------------------------------
// Node factories (mirrored from workspace invariant arbitraries)
// ---------------------------------------------------------------------------

export function makeRect(id: string, parentId: string | null = null): BaseNode {
  return {
    id,
    type: 'rect',
    name: `Rect-${id}`,
    parentId,
    components: {
      transform: { x: 0, y: 0, width: 100, height: 50, rotation: 0 },
      appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
    },
  };
}

export function makeFrame(id: string, parentId: string | null = null): BaseNode {
  return {
    id,
    type: 'frame',
    name: `Frame-${id}`,
    parentId,
    components: {
      transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
      appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
      children: { clipContent: false },
    },
  };
}

// ---------------------------------------------------------------------------
// fc.commands model for stateful renderer tests
// ---------------------------------------------------------------------------

export interface RendererModel {
  readonly ids: Set<string>;
  readonly frames: Set<string>;
  readonly parentOf: Map<string, string | null>;
}

export function freshRendererModel(): RendererModel {
  return { ids: new Set(), frames: new Set(), parentOf: new Map() };
}

function pickFromSet(set: ReadonlySet<string>, hint: number): string | undefined {
  if (set.size === 0) return undefined;
  const arr = [...set];
  return arr[hint % arr.length];
}

function ancestorsOf(model: RendererModel, id: string): string[] {
  const out: string[] = [];
  let cur: string | null | undefined = model.parentOf.get(id) ?? null;
  const seen = new Set<string>([id]);
  while (cur && !seen.has(cur)) {
    out.push(cur);
    seen.add(cur);
    cur = model.parentOf.get(cur) ?? null;
  }
  return out;
}

export class AddRectCommand implements fc.Command<RendererModel, SceneGraph> {
  constructor(
    private readonly id: string,
    private readonly parentHint: number | null,
  ) {}
  check(m: Readonly<RendererModel>): boolean {
    return !m.ids.has(this.id);
  }
  run(m: RendererModel, real: SceneGraph): void {
    const parent = this.parentHint === null ? null : pickFromSet(m.frames, this.parentHint) ?? null;
    real.addNode(makeRect(this.id, parent), parent);
    m.ids.add(this.id);
    m.parentOf.set(this.id, parent);
  }
  toString(): string {
    return `AddRect('${this.id}', parent#${this.parentHint ?? 'root'})`;
  }
}

export class AddFrameCommand implements fc.Command<RendererModel, SceneGraph> {
  constructor(
    private readonly id: string,
    private readonly parentHint: number | null,
  ) {}
  check(m: Readonly<RendererModel>): boolean {
    return !m.ids.has(this.id);
  }
  run(m: RendererModel, real: SceneGraph): void {
    const parent = this.parentHint === null ? null : pickFromSet(m.frames, this.parentHint) ?? null;
    real.addNode(makeFrame(this.id, parent), parent);
    m.ids.add(this.id);
    m.frames.add(this.id);
    m.parentOf.set(this.id, parent);
  }
  toString(): string {
    return `AddFrame('${this.id}', parent#${this.parentHint ?? 'root'})`;
  }
}

export class RemoveCommand implements fc.Command<RendererModel, SceneGraph> {
  constructor(private readonly targetHint: number) {}
  check(m: Readonly<RendererModel>): boolean {
    return m.ids.size > 0;
  }
  run(m: RendererModel, real: SceneGraph): void {
    const id = pickFromSet(m.ids, this.targetHint);
    if (!id) return;
    real.removeNode(id);
    // Cascade in model: drop id + all descendants.
    const toDrop = new Set<string>([id]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const [child, parent] of m.parentOf) {
        if (parent !== null && toDrop.has(parent) && !toDrop.has(child)) {
          toDrop.add(child);
          changed = true;
        }
      }
    }
    for (const d of toDrop) {
      m.ids.delete(d);
      m.frames.delete(d);
      m.parentOf.delete(d);
    }
  }
  toString(): string {
    return `Remove(#${this.targetHint})`;
  }
}

export class MoveCommand implements fc.Command<RendererModel, SceneGraph> {
  constructor(
    private readonly targetHint: number,
    private readonly parentHint: number | null,
  ) {}
  check(m: Readonly<RendererModel>): boolean {
    if (m.ids.size === 0) return false;
    const id = pickFromSet(m.ids, this.targetHint);
    if (!id) return false;
    const parent = this.parentHint === null ? null : pickFromSet(m.frames, this.parentHint) ?? null;
    if (parent === id) return false;
    if (parent !== null && ancestorsOf(m, parent).includes(id)) return false;
    return true;
  }
  run(m: RendererModel, real: SceneGraph): void {
    const id = pickFromSet(m.ids, this.targetHint);
    if (!id) return;
    const parent = this.parentHint === null ? null : pickFromSet(m.frames, this.parentHint) ?? null;
    real.moveNode(id, parent);
    m.parentOf.set(id, parent);
  }
  toString(): string {
    return `Move(#${this.targetHint} -> parent#${this.parentHint ?? 'root'})`;
  }
}

export const arbRendererCommand: fc.Arbitrary<fc.Command<RendererModel, SceneGraph>> = fc.oneof(
  fc
    .tuple(
      fc.string({ minLength: 1, maxLength: 3 }),
      fc.option(fc.integer({ min: 0, max: 8 }), { nil: null }),
    )
    .map(([s, p]) => new AddRectCommand(`r-${s}`, p)),
  fc
    .tuple(
      fc.string({ minLength: 1, maxLength: 3 }),
      fc.option(fc.integer({ min: 0, max: 8 }), { nil: null }),
    )
    .map(([s, p]) => new AddFrameCommand(`f-${s}`, p)),
  fc.integer({ min: 0, max: 20 }).map((h) => new RemoveCommand(h)),
  fc
    .tuple(
      fc.integer({ min: 0, max: 20 }),
      fc.option(fc.integer({ min: 0, max: 8 }), { nil: null }),
    )
    .map(([t, p]) => new MoveCommand(t, p)),
);
