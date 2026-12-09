import { vi } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import {
  createInstanceNode,
  createNode,
  type BaseNode,
} from '@repo/engine/nodes';
import {
  componentLayerId,
  isComponentIndexChangeSource,
  type SceneGraph,
} from '@repo/engine/scene';
import { RenderCoreCanvasEngine } from '../../../../src/render-core/RenderCoreCanvasEngine';
import type { RenderCoreHost } from '../../../../src/render-core/RenderCoreHost';
import { SceneGeometrySystem } from '../../../../src/systems/SceneGeometryProjection';
import { SpatialIndexSystem } from '../../../../src/systems/SpatialIndexSystem';
import type { DeltaSerializerV2 } from '../../../../src/render-core/delta/DeltaSerializerV2';
import type { SharedEngineContext } from '../../../../src/core/EnginePlugin';
import type { WakeSource } from '../../../../src/render-core/readback/renderCoreFrameMetrics';
import { canvasStateFixture } from '../../../_canvasStateFixture';
import { nodeSelection } from '../../../_sceneSelection';
import { DecodedPoolV2, applyDeltaV2ToPool } from '../../delta/_deltaDecodeV2';

let rafQueue: FrameRequestCallback[] = [];

/** Deterministic rAF; call from `beforeEach`, undo with `vi.unstubAllGlobals`. */
export function stubFrames(): void {
  rafQueue = [];
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    rafQueue.push(cb);
    return rafQueue.length;
  });
  vi.stubGlobal('cancelAnimationFrame', () => {});
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
}

export function flushFrames(n = 1): void {
  for (let i = 0; i < n; i++) {
    const queued = rafQueue;
    rafQueue = [];
    for (const cb of queued) cb(performance.now());
  }
}

function frame(
  name: string,
  extra: Partial<BaseNode['components']> = {},
  size = { width: 10, height: 10 },
): BaseNode {
  const node = createNode('frame', {
    transform: { x: 0, y: 0, ...size, rotation: 0 },
    ...extra,
  });
  node.name = name;
  return node;
}

/** A layer inside a variant carries the identity its occurrences address it by. */
function layer<T extends BaseNode>(node: T): T {
  node.components.componentLayer = { id: componentLayerId(node.id) };
  return node;
}

function rect(width: number, height: number): BaseNode {
  return createNode('rect', {
    transform: { x: 0, y: 0, width, height, rotation: 0 },
  });
}

const flex = (direction: 'horizontal' | 'vertical', gap = 8) => ({
  clipContent: false,
  flexLayout: {
    ...DEFAULT_FLEX_LAYOUT,
    direction,
    distribution: { mode: 'packed' as const, gap },
    padding: { top: 6, right: 6, bottom: 6, left: 6 },
  },
});

export interface ComponentFamily {
  readonly setId: string;
  readonly variantIds: readonly string[];
  /** Per variant: its leaf rect, the knob a "resize a variant child" edits. */
  readonly leafIds: readonly string[];
  readonly instanceIds: readonly string[];
}

/**
 * The pasted design: an auto-layout component set whose hug variants hold a
 * nested instance of a second set, instances of it in a page Flex column.
 * Returns the nodes parents-first, ready for one `atomic` insert.
 */
export function autoLayoutComponentDesign(
  prefix: string,
  variants = 2,
  setLayout = true,
): {
  readonly nodes: readonly (readonly [BaseNode, string | null])[];
  readonly family: ComponentFamily;
  readonly columnId: string;
} {
  const nodes: (readonly [BaseNode, string | null])[] = [];
  const icon = frame(`${prefix}icon-set`, {
    componentSet: { defaultVariantId: `${prefix}icon`, variantAxes: [] },
  });
  icon.id = `${prefix}icon-set`;
  const iconVariant = frame(`${prefix}icon`, {
    componentVariant: { coordinates: {} },
    children: flex('horizontal', 0),
  });
  iconVariant.id = `${prefix}icon`;
  const iconLeaf = rect(12, 12);
  iconLeaf.id = `${prefix}icon-leaf`;
  layer(iconLeaf);
  nodes.push([icon, null], [iconVariant, icon.id], [iconLeaf, iconVariant.id]);
  const set = frame(`${prefix}set`, {
    componentSet: { defaultVariantId: `${prefix}v0`, variantAxes: [] },
    ...(setLayout ? { children: flex('horizontal', 20) } : {}),
  });
  set.id = `${prefix}set`;
  set.components.transform.y = setLayout ? 200 : 400;
  nodes.push([set, null]);
  const variantIds: string[] = [];
  const leafIds: string[] = [];
  for (let i = 0; i < variants; i++) {
    const variant = frame(`${prefix}v${i}`, {
      componentVariant: { coordinates: {} },
      children: flex('horizontal'),
    });
    variant.id = `${prefix}v${i}`;
    if (!setLayout) variant.components.transform.x = 20 + i * 160;
    if (!setLayout) variant.components.transform.y = 20;
    const nested = createInstanceNode({
      transform: { x: 0, y: 0, width: 24, height: 24, rotation: 0 },
      componentSetId: icon.id,
      variantId: iconVariant.id,
    });
    nested.id = `${prefix}v${i}-icon`;
    const leaf = rect(30 + i * 10, 16);
    leaf.id = `${prefix}v${i}-leaf`;
    layer(nested);
    layer(leaf);
    nodes.push([variant, set.id], [nested, variant.id], [leaf, variant.id]);
    variantIds.push(variant.id);
    leafIds.push(leaf.id);
  }
  const column = frame(`${prefix}column`, { children: flex('vertical', 12) });
  column.id = `${prefix}column`;
  column.components.transform.x = setLayout ? 400 : 700;
  nodes.push([column, null]);
  const instanceIds: string[] = [];
  for (let i = 0; i < variants; i++) {
    const instance = createInstanceNode({
      transform: { x: 0, y: 0, width: 50, height: 30, rotation: 0 },
      componentSetId: set.id,
      variantId: variantIds[i]!,
    });
    instance.id = `${prefix}i${i}`;
    nodes.push([instance, column.id]);
    instanceIds.push(instance.id);
  }
  const trailing = rect(40, 40);
  trailing.id = `${prefix}trailing`;
  nodes.push([trailing, column.id]);
  return {
    nodes,
    family: { setId: set.id, variantIds, leafIds, instanceIds },
    columnId: column.id,
  };
}

/** A one-variant hug set for another page, and its instance for this one. */
export function libraryDesign(prefix: string): {
  readonly nodes: readonly (readonly [BaseNode, string | null])[];
  readonly instance: BaseNode;
  readonly leafId: string;
} {
  const set = frame(`${prefix}lib-set`, {
    componentSet: { defaultVariantId: `${prefix}lib`, variantAxes: [] },
  });
  set.id = `${prefix}lib-set`;
  const variant = frame(`${prefix}lib`, {
    componentVariant: { coordinates: {} },
    children: flex('horizontal'),
  });
  variant.id = `${prefix}lib`;
  const leaf = rect(20, 20);
  leaf.id = `${prefix}lib-leaf`;
  layer(leaf);
  const instance = createInstanceNode({
    transform: { x: 0, y: 0, width: 32, height: 32, rotation: 0 },
    componentSetId: set.id,
    variantId: variant.id,
  });
  instance.id = `${prefix}lib-instance`;
  return {
    nodes: [
      [set, null],
      [variant, set.id],
      [leaf, variant.id],
    ],
    instance,
    leafId: leaf.id,
  };
}

export type SourceOp =
  | { readonly kind: 'paste' }
  | { readonly kind: 'move'; readonly variant: number; readonly to: number }
  | {
      readonly kind: 'resize';
      readonly variant: number;
      readonly width: number;
    }
  | { readonly kind: 'library'; readonly width: number }
  | {
      readonly kind: 'drag';
      readonly variant: number;
      readonly dx: number;
      readonly dy: number;
    }
  | { readonly kind: 'undo' }
  | { readonly kind: 'redo' };

const DESIGN = autoLayoutComponentDesign('a-');
/** A set without auto layout: its variants are placed by hand and it auto-fits them. */
const FREE = autoLayoutComponentDesign('b-', 2, false);
const LIBRARY = libraryDesign('a-');

/** The design's ids, for assertions. */
export const SOURCE_DESIGN = {
  family: DESIGN.family,
  free: FREE.family,
  columnId: DESIGN.columnId,
  libraryInstanceId: LIBRARY.instance.id,
  libraryLeafId: LIBRARY.leafId,
};

/** Apply one user action to `doc`, the same way on every twin. */
export async function applySourceOp(
  side: {
    readonly doc: WorkspaceDoc;
    readonly pageId: string;
    readonly otherPageId: string;
  },
  op: SourceOp,
): Promise<void> {
  const { doc } = side;
  const graph = doc.getPage(side.pageId)!.sceneGraph;
  const library = doc.getPage(side.otherPageId)!.sceneGraph;
  const pasted = graph.getNode(DESIGN.family.setId) !== undefined;
  switch (op.kind) {
    case 'paste':
      if (pasted) return;
      await doc.atomic('Paste', () => {
        for (const [node, parent] of LIBRARY.nodes)
          library.addNode(structuredClone(node), parent);
        for (const [node, parent] of [...DESIGN.nodes, ...FREE.nodes])
          graph.addNode(structuredClone(node), parent);
        graph.addNode(structuredClone(LIBRARY.instance), DESIGN.columnId);
      });
      return;
    case 'move': {
      const id = DESIGN.family.variantIds[op.variant]!;
      if (!graph.getNode(id)) return;
      await doc.atomic('Move', () =>
        graph.moveNode(id, DESIGN.family.setId, op.to),
      );
      return;
    }
    case 'resize': {
      const id = DESIGN.family.leafIds[op.variant]!;
      if (!graph.getNode(id)) return;
      await doc.atomic('Resize', () =>
        graph.updateComponent(id, 'transform', { width: op.width }),
      );
      return;
    }
    case 'drag': {
      const node = graph.getNode(FREE.family.variantIds[op.variant]!);
      if (!node) return;
      const { x, y } = node.components.transform;
      await doc.atomic('Move', () =>
        graph.updateComponent(node.id, 'transform', {
          x: x + op.dx,
          y: y + op.dy,
        }),
      );
      return;
    }
    case 'library':
      if (!library.getNode(LIBRARY.leafId)) return;
      await doc.atomic('Resize', () =>
        library.updateComponent(LIBRARY.leafId, 'transform', {
          width: op.width,
        }),
      );
      return;
    case 'undo':
      await doc.undo.undoAsync();
      return;
    case 'redo':
      await doc.undo.redoAsync();
      return;
  }
}

function decodingCore(pool: DecodedPoolV2): RenderCoreHost {
  return {
    applyDeltas: (buf) => {
      applyDeltaV2ToPool(pool, buf);
      return 0;
    },
    setViewport: () => {},
    setChrome: () => {},
    setBackground: () => {},
    resizeSurface: () => {},
    setModifier: () => {},
    setModifierBox: () => {},
    setModifierCorner: () => {},
    registerFont: () => {},
    registerAnimationClip: () => {},
    registerAsset: () => {},
    cleanModifiers: () => {},
    render: () => 0,
    isContextLost: () => false,
    layoutSnapshot: () => null,
    samplePixel: () => null,
    teardown: () => {},
  } as RenderCoreHost;
}

function makeCanvas(): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = 800;
  c.height = 600;
  c.setPointerCapture = () => {};
  c.releasePointerCapture = () => {};
  c.hasPointerCapture = () => false;
  return c;
}

export interface ProbeEngine {
  readonly engine: RenderCoreCanvasEngine;
  readonly pool: DecodedPoolV2;
  readonly geometry: SceneGeometrySystem;
  readonly wakes: WakeSource[];
  /** Scopes of every projection this engine ran (`full` / `incremental`). */
  readonly projections: string[];
  serializer(): DeltaSerializerV2;
  context(): SharedEngineContext;
}

/** One engine over `doc`'s first page. `forceResync` restores the
 * whole-scene resync on every component index change: the oracle. */
export function probeEngine(
  doc: WorkspaceDoc,
  pageId: string,
  forceResync: boolean,
  publish = true,
): ProbeEngine {
  const graph = () => doc.getPage(pageId)!.sceneGraph as SceneGraph;
  const pool = new DecodedPoolV2();
  const subs = new Set<() => void>();
  const provider = canvasStateFixture({
    getGraph: graph,
    getScene: () => ({
      nodes: graph().getAllNodes(),
      rootIds: graph().getRootIds(),
    }),
    getSelection: () => nodeSelection(),
    getComponentIndex: () => doc.componentIndex,
    getActivePageId: () => pageId,
    getPages: () => doc.getPages().map((p) => ({ id: p.id, name: p.name })),
    commitEphemeral: (fn) => doc.ephemeralLive(fn),
    ...(publish
      ? {
          getGeometryPublicationPermit: (source) =>
            doc.captureAuthoredGeometrySource(source),
        }
      : {}),
    subscribe: (cb) => {
      subs.add(cb);
      return () => subs.delete(cb);
    },
  });
  const engine = new RenderCoreCanvasEngine(decodingCore(pool), makeCanvas());
  const geometry = new SceneGeometrySystem();
  engine.systems.register(geometry);
  engine.systems.register(new SpatialIndexSystem());
  const presence = {
    getLocalPresence: () => null,
    getRemotePresences: () => new Map(),
    subscribe: () => () => {},
    setLocalPresence: () => {},
    setLocalKey: () => {},
    setSharedKey: () => {},
    getKeyedPresences: () => new Map(),
    subscribeKeyed: () => () => {},
  };
  engine.init(document.createElement('div'), provider, presence as never);
  const wakes: WakeSource[] = [];
  const markNodesDirty = engine.markNodesDirty.bind(engine);
  engine.markNodesDirty = (ids, source) => {
    if (source) wakes.push(source);
    markNodesDirty(ids, source);
  };
  const markDirty = engine.markDirty.bind(engine);
  engine.markDirty = (source) => {
    if (source) wakes.push(source);
    markDirty(source);
  };
  const components = doc.componentIndex;
  if (forceResync && isComponentIndexChangeSource(components))
    components.subscribeComponentIndex(() => engine.markDirty('unattributed'));
  const projections: string[] = [];
  const update = geometry.update.bind(geometry);
  geometry.update = (dirty) => {
    const before = (geometry as unknown as { version: number }).version;
    update(dirty);
    if ((geometry as unknown as { version: number }).version !== before)
      projections.push(dirty?.nodes.has('__all__') ? 'full' : 'incremental');
  };
  // Every graph write reaches the engine the way the store's subscription does.
  doc.ydoc.on('afterTransaction', () => subs.forEach((cb) => cb()));
  return {
    engine,
    pool,
    geometry,
    wakes,
    projections,
    serializer: () =>
      (engine as unknown as { graphBinding: { serializer: DeltaSerializerV2 } })
        .graphBinding.serializer,
    context: () =>
      (engine as unknown as { context: SharedEngineContext }).context,
  };
}

export interface ProbeSide {
  readonly doc: WorkspaceDoc;
  readonly pageId: string;
  readonly otherPageId: string;
  readonly probe: ProbeEngine;
}

/** The engine under test and its oracle, each over its own identical document:
 * derived geometry publishes into the document it reads. */
export async function twinEngines(publish = true): Promise<{
  readonly targeted: ProbeSide;
  readonly oracle: ProbeSide;
  readonly apply: (op: SourceOp) => Promise<void>;
  readonly destroy: () => Promise<void>;
}> {
  const [targeted, oracle] = await Promise.all(
    [false, true].map(async (forceResync) => {
      const opened = await openProbeDoc();
      return {
        ...opened,
        probe: probeEngine(opened.doc, opened.pageId, forceResync, publish),
      };
    }),
  );
  return {
    targeted: targeted!,
    oracle: oracle!,
    apply: async (op) => {
      await applySourceOp(targeted!, op);
      await applySourceOp(oracle!, op);
    },
    destroy: async () => {
      targeted!.probe.engine.destroy();
      oracle!.probe.engine.destroy();
      await Promise.all([targeted!.doc.destroy(), oracle!.doc.destroy()]);
    },
  };
}

export async function openProbeDoc(): Promise<{
  doc: WorkspaceDoc;
  pageId: string;
  otherPageId: string;
}> {
  const doc = await WorkspaceTesting.open({
    workspaceId: `component-source-${Math.random()}`,
  });
  const pageId = doc.getPages()[0]!.id;
  const otherPageId = doc.addPage('Library', { id: 'library' });
  // The pages are the starting document, not an action to undo.
  doc.undo.clear();
  return { doc, pageId, otherPageId };
}

const round = (v: number) => Math.round(v * 1000) / 1000;

/** Everything a frame left behind that the targeted path must agree on. */
export function engineSnapshot(
  probe: ProbeEngine,
  doc: WorkspaceDoc,
  pageId: string,
): Record<string, unknown> {
  const serializer = probe.serializer();
  const graph = doc.getPage(pageId)!.sceneGraph;
  const names = new Map<number, string>([[0, '<root>']]);
  const allIds = doc
    .getPages()
    .flatMap((page) => [...page.sceneGraph.getAllNodes().keys()]);
  for (const id of allIds) {
    const interned = serializer.internedId(id);
    if (interned !== undefined) names.set(interned, id);
  }
  const name = (id: number | null) =>
    id === null ? null : (names.get(id) ?? `#${id}`);
  const mirror: Record<string, unknown> = {};
  for (const id of probe.pool.sortedIds()) {
    const shape = probe.pool.get(id)!;
    mirror[name(id)!] = {
      parent: name(shape.parent),
      kind: shape.kind,
      box: [shape.x, shape.y, shape.w, shape.h].map(round),
      variant: name(shape.instanceVariant),
      children: probe.pool.childrenOf(id).map(name),
      overrides: shape.instanceOverrides?.records.map((r) => [
        name(r.sourceId),
        ...[r.x, r.y, r.width, r.height].map(round),
      ]),
    };
  }
  const projected: Record<string, unknown> = {};
  const effective: Record<string, unknown> = {};
  const index: Record<string, unknown> = {};
  const context = probe.context();
  const local = context.localScene!;
  for (const id of graph.getAllNodes().keys()) {
    const transform = serializer.projectedTransform(id);
    projected[id] = transform
      ? Object.values(transform).map((v) =>
          typeof v === 'number' ? round(v) : v,
        )
      : null;
    const t = local.getEffectiveNode(id)?.components.transform;
    effective[id] = t ? [t.x, t.y, t.width, t.height].map(round) : null;
  }
  const everything = context.spatialIndex.search({
    x: -1e6,
    y: -1e6,
    width: 2e6,
    height: 2e6,
  });
  for (const id of [...everything].sort())
    index[id] = (
      context.spatialIndex as unknown as {
        items?: Map<
          string,
          { minX: number; minY: number; maxX: number; maxY: number }
        >;
      }
    ).items?.get(id);
  const privatePatches = Object.fromEntries(
    [
      ...(
        probe.geometry as unknown as {
          privatePatches: ReadonlyMap<string, unknown>;
        }
      ).privatePatches,
    ].sort(([a], [b]) => (a < b ? -1 : 1)),
  );
  return { mirror, projected, effective, index, privatePatches };
}

/** The first observation on which the two engines disagree, or `null`. */
export function firstDifference(
  targeted: ProbeSide,
  oracle: ProbeSide,
): string | null {
  const a = engineSnapshot(targeted.probe, targeted.doc, targeted.pageId);
  const b = engineSnapshot(oracle.probe, oracle.doc, oracle.pageId);
  for (const key of Object.keys(b)) {
    const ak = a[key] as Record<string, unknown>;
    const bk = b[key] as Record<string, unknown>;
    for (const id of new Set([...Object.keys(ak), ...Object.keys(bk)]))
      if (stableJson(ak[id]) !== stableJson(bk[id]))
        return `${key} ${id}: ${stableJson(ak[id])} vs ${stableJson(bk[id])}`;
  }
  return null;
}

/** Key order inside a patch is not observable: the engine compares by key. */
function stableJson(value: unknown): string | undefined {
  return JSON.stringify(value, (_key, inner: unknown) =>
    inner && typeof inner === 'object' && !Array.isArray(inner)
      ? Object.fromEntries(
          Object.entries(inner).sort(([a], [b]) => (a < b ? -1 : 1)),
        )
      : inner,
  );
}
