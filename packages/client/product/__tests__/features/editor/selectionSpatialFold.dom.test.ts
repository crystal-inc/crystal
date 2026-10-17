import { TRANSFORM_X } from '../../../../../engine/src/scene/keys';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as geometry from '@repo/engine/geometry';
import { createNode } from '@repo/engine/nodes';
import { LocalScene, SceneGraph, nodeSceneTarget } from '@repo/engine/scene';
import { WorkspaceDoc } from '@repo/workspace';
import { createStateProvider } from '../../../src/features/editor/core/engine/stateProvider';
import { createPageCanvasSession } from '../../../src/features/editor/core/workspace/createPageCanvasSession';
import { setCurrentDoc } from '../../../src/features/editor/core/engine/currentDoc';
import { attachSceneGraph } from '../../../src/features/editor/core/stores/scene';
import { mapAffineBoxBounds } from '../../../../../engine/src/geometry/affine';
import { SelectionChromePreparation } from '../../../../../renderer/src/render-core/chrome/SelectionChromePreparation';
import { collectSelectionChrome } from '../../../../../renderer/src/render-core/chrome/collectSelectionChrome';
import { SpatialIndexSystem } from '../../../../../renderer/src/systems/SpatialIndexSystem';
import {
  beginCanonicalSelectionSpatialFold,
  connectCanonicalSelectionFold,
} from '../../../../../renderer/src/core/CanonicalSelectionSpatialFold';
import type { SharedEngineContext } from '../../../../../renderer/src/core/EnginePlugin';
import type { GesturePresence } from '../../../../../renderer/src/core/PresenceProvider';
import { createCacheScope } from '@repo/shared';
import { dragPresenceMany } from '../../../../../renderer/__tests__/_gesturePresence';

const disposals: (() => Promise<void>)[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const dispose of disposals.splice(0).reverse()) await dispose();
});
async function fixture(
  count = 2001,
  withEffectFrame = false,
  providerSource: 'direct' | 'session' = 'direct',
) {
  const doc = await WorkspaceDoc.createEphemeral({
    workspaceId: 'spatial-fold-' + count,
    workspaceName: 'fold',
    clientId: 1,
  });
  const graph = doc.getPages()[0]!.sceneGraph;
  const ids = Array.from({ length: count }, (_, i) => 'fold-' + i);
  await doc.ephemeral(() =>
    graph.batchUpdate(() => {
      for (const [i, id] of ids.entries())
        graph.addNode(
          {
            ...createNode(i === 0 && withEffectFrame ? 'frame' : 'rect', {
              ...(i === 0 && withEffectFrame
                ? {
                    effects: {
                      effects: [{ type: 'blur', visible: true, radius: 4 }],
                    },
                  }
                : {}),
              transform: {
                x: i * 31,
                y: (i % 7) * 41,
                width: 23,
                height: 19,
                rotation: (i % 3) * 15,
                skew: (i % 2) * 5,
              },
            }),
            id,
          },
          null,
          undefined,
          { preserveFractionalPosition: true },
        );
    }),
  );
  setCurrentDoc(doc);
  const detach = attachSceneGraph(graph);
  const ownedSession =
    providerSource === 'session'
      ? createPageCanvasSession(
          doc,
          doc.getPages()[0]!,
          {
            viewId: 'spatial-fold-side',
            paneId: 'side',
            resource: { kind: 'canvas', key: doc.id },
          },
          () => true,
        )
      : null;
  const state = ownedSession?.session.state ?? createStateProvider();
  state.select(ids.map(nodeSceneTarget));
  const live = { presence: null as GesturePresence | null };
  const localScene = new LocalScene(graph);
  const ctx = {
    state,
    localScene,
    presence: { getLocalPresence: () => live.presence },
    worldTransformCache: new geometry.WorldTransformCache(),
    spatialIndex: new geometry.SpatialIndex(),
    insertionIndex: new geometry.SpatialIndex(),
    insertionIndexGraph: null,
    insertionIndexVersion: -1,
    dirtyTracker: { markNode: () => {} },
    requestRender: () => {},
  } as unknown as SharedEngineContext;
  const owner = new SelectionChromePreparation(ctx);
  const scope = createCacheScope();
  const slot = scope.slot<SelectionChromePreparation | null>(owner);
  const disconnect = connectCanonicalSelectionFold(ctx, slot);
  const system = new SpatialIndexSystem();
  system.init(ctx);
  disposals.push(async () => {
    disconnect();
    slot.current = null;
    owner.dispose();
    system.destroy();
    scope.dispose();
    localScene.clearAll();
    state.clearSelection();
    ownedSession?.close();
    detach();
    setCurrentDoc(null);
    await doc.destroy();
  });
  const dirty = (changed = ids) =>
    system.update({
      isEmpty: false,
      nodes: new Set(changed),
      nodeTouches: new Map(),
      viewport: false,
      selection: false,
      background: false,
      cursor: false,
      editing: false,
      tokens: false,
      presence: false,
    });
  const oracle = () =>
    collectSelectionChrome({
      selectedIds: new Set(ids),
      viewportScale: state.getViewport().scale,
      dropTargetFrameId: null,
      graph,
      presence: ctx.presence,
      worldTransformCache: ctx.worldTransformCache,
      editingNodeId: state.getEditingState().nodeId,
      hoveredId: null,
    });
  const hold = () => {
    live.presence = dragPresenceMany(
      graph,
      ids.map((nodeId) => ({
        nodeId,
        x: graph.getNode(nodeId)!.components.transform.x + 7.25,
        y: graph.getNode(nodeId)!.components.transform.y - 8.5,
      })),
    );
    expect(owner.read().selectedIds.size).toBe(0);
  };
  const move = async () =>
    doc.atomic('Move', () =>
      graph.batchUpdate(() => {
        for (const id of ids) {
          const t = graph.getNode(id)!.components.transform;
          graph.updateComponent(id, 'transform', { x: t.x + 7, y: t.y - 8 });
        }
      }),
    );
  owner.read();
  return {
    doc,
    graph,
    ids,
    state,
    live,
    localScene,
    ctx,
    owner,
    system,
    scope,
    slot,
    disconnect,
    dirty,
    oracle,
    hold,
    move,
  };
}

// A foreign reader may expose accessors; canonical scene snapshots cannot be mutated.
// Replacing getNode deliberately revokes native provenance for these fallback cases.
function foreignTransform(f: Awaited<ReturnType<typeof fixture>>) {
  const nativeGetNode = f.graph.getNode.bind(f.graph);
  const node = nativeGetNode(f.ids[0]!)!;
  const transform = { ...node.components.transform };
  const projected = { ...node, components: { ...node.components, transform } };
  vi.spyOn(f.graph, 'getNode').mockImplementation((id) =>
    id === node.id ? projected : nativeGetNode(id),
  );
  return transform;
}

describe('canonical selection spatial fold at actual product provider', () => {
  it('preserves the canonical fold through a real Page canvas session', async () => {
    const f = await fixture(2001, false, 'session');
    f.hold();
    await f.move();
    f.dirty();
    f.live.presence = null;
    const expected = f.oracle();
    const matrix = vi.spyOn(geometry, 'transformAffine');
    const actual = f.owner.read();
    expect(actual.selectionChrome).toEqual(expected);
    expect([...actual.selectedIds]).toEqual(f.ids);
    expect(matrix.mock.calls.length).toBe(0);
    expect(f.owner.read()).toBe(actual);
  });
  it('survives the empty held snapshot and notifying registry; removes the final Chrome matrix walk', async () => {
    const f = await fixture();
    const borrowed = f.owner.readWorldSummary();
    expect(borrowed).not.toBeNull();
    Object.assign(borrowed!.box, { width: 999 });
    f.hold();
    let notifying = 0;
    const unsubscribe = f.doc.componentRegistry.subscribeComponentIndex(() => {
      if (SceneGraph.readNativeRevision(f.graph) === null) notifying++;
    });
    try {
      await f.move();
      expect(notifying).toBeGreaterThan(0);
      f.dirty();
      f.live.presence = null;
      const expected = f.oracle();
      const matrix = vi.spyOn(geometry, 'transformAffine');
      const actual = f.owner.read();
      expect(actual.selectionChrome).toEqual(expected);
      expect([...actual.selectedIds]).toEqual(f.ids);
      expect(matrix.mock.calls.length).toBe(0); // baseline-red useful-work oracle
      const summary = f.owner.readWorldSummary();
      expect(summary?.box).toEqual({
        x: expected.selection.find((x) => x.isPrimary)!.bbox.x,
        y: expected.selection.find((x) => x.isPrimary)!.bbox.y,
        width: expected.selection.find((x) => x.isPrimary)!.bbox.w,
        height: expected.selection.find((x) => x.isPrimary)!.bbox.h,
        rotation: 0,
        skew: 0,
      });
      expect(f.owner.read()).toBe(actual);
    } finally {
      unsubscribe();
    }
  });
  it('waits for full selected membership; partial coverage keeps the ordinary collector', async () => {
    const f = await fixture();
    f.hold();
    await f.move();
    f.dirty(f.ids.slice(0, -1));
    f.live.presence = null;
    const expected = f.oracle();
    const matrix = vi.spyOn(geometry, 'transformAffine');
    expect(f.owner.read().selectionChrome).toEqual(expected);
    expect(matrix.mock.calls.length).toBeGreaterThan(0);
  });
  it('drops the policy on a non-position edit, preserving fresh capability resolution', async () => {
    const f = await fixture();
    f.hold();
    await f.move();
    await f.doc.ephemeral(() =>
      f.graph.updateComponent(f.ids[0]!, 'transform', { width: 98 }),
    );
    f.dirty();
    f.live.presence = null;
    const expected = f.oracle();
    const matrix = vi.spyOn(geometry, 'transformAffine');
    expect(f.owner.read().selectionChrome).toEqual(expected);
    expect(matrix.mock.calls.length).toBeGreaterThan(0);
  });
  it('rejects reflected roots and still derives exact original geometry', async () => {
    const f = await fixture();
    await f.doc.ephemeral(() =>
      f.graph.updateComponent(f.ids[0]!, 'transform', { flipHorizontal: true }),
    );
    f.owner.read();
    f.hold();
    await f.move();
    f.dirty();
    f.live.presence = null;
    const expected = f.oracle();
    const matrix = vi.spyOn(geometry, 'transformAffine');
    expect(f.owner.read().selectionChrome).toEqual(expected);
    expect(matrix.mock.calls.length).toBeGreaterThan(0);
  });
  it('revokes a provisional result after selection publication changes', async () => {
    const f = await fixture();
    f.hold();
    await f.move();
    f.dirty();
    f.live.presence = null;
    f.state.select(f.ids.slice(0, 2).map(nodeSceneTarget));
    const matrix = vi.spyOn(geometry, 'transformAffine');
    const actual = f.owner.read();
    expect([...actual.selectedIds]).toEqual(f.ids.slice(0, 2));
    expect(matrix.mock.calls.length).toBeGreaterThan(0);
  });
  it('revokes on the supported empty LocalScene rebind', async () => {
    const f = await fixture();
    f.hold();
    await f.move();
    f.dirty();
    f.live.presence = null;
    const doc = await WorkspaceDoc.createEphemeral({
      workspaceId: 'fold-other',
      workspaceName: 'other',
      clientId: 2,
    });
    try {
      f.localScene.rebind(doc.getPages()[0]!.sceneGraph);
      expect(
        beginCanonicalSelectionSpatialFold(
          f.ctx,
          f.graph,
          f.state.getActivePageId(),
          f.doc.componentIndex,
        ),
      ).toBeNull();
    } finally {
      f.localScene.rebind(f.graph);
      await doc.destroy();
    }
  });
  it('never publishes an aborted or later-stale projection', async () => {
    const f = await fixture();
    f.hold();
    await f.move();
    const fold = beginCanonicalSelectionSpatialFold(
      f.ctx,
      f.graph,
      f.state.getActivePageId(),
      f.doc.componentIndex,
    );
    expect(fold).not.toBeNull();
    fold!.abort();
    fold!.finish();
    f.live.presence = null;
    const expected = f.oracle();
    const matrix = vi.spyOn(geometry, 'transformAffine');
    expect(f.owner.read().selectionChrome).toEqual(expected);
    expect(matrix.mock.calls.length).toBeGreaterThan(0);
    matrix.mockRestore();
    f.hold();
    await f.move();
    f.dirty();
    await f.doc.ephemeral(() =>
      f.graph.updateComponent(f.ids[0]!, 'transform', { x: 901 }),
    );
    f.live.presence = null;
    const expected2 = f.oracle();
    const matrix2 = vi.spyOn(geometry, 'transformAffine');
    expect(f.owner.read().selectionChrome).toEqual(expected2);
    expect(matrix2.mock.calls.length).toBeGreaterThan(0);
  });
  it('preserves separate volatile effect reads and does not call presence before Chrome', async () => {
    const f = await fixture(2001, true);
    f.hold();
    await f.move();
    let reads = 0;
    const effect = f.graph.getNode(f.ids[0]!)!.components.effects!.effects[0]!;
    Object.defineProperty(effect, 'offset', {
      configurable: true,
      enumerable: true,
      get: () => ({ x: ++reads === 1 ? 0 : 300, y: 0 }),
    });
    const presence = vi.spyOn(f.ctx.presence, 'getLocalPresence');
    presence.mockClear();
    f.dirty();
    expect(reads).toBe(2);
    expect(presence.mock.calls.length).toBe(0);
    f.live.presence = null;
    const expected = f.oracle();
    expect(f.owner.read().selectionChrome).toEqual(expected);
  });
  it('keeps partial index failure and recovery without publishing a finished fold', async () => {
    const f = await fixture();
    f.hold();
    await f.move();
    const originalUpdateMany = f.ctx.spatialIndex.updateMany.bind(
      f.ctx.spatialIndex,
    );
    const update = vi
      .spyOn(f.ctx.spatialIndex, 'updateMany')
      .mockImplementationOnce((entries) => {
        // Exercise a real partial publication before the fault.
        originalUpdateMany(new Map([entries.entries().next().value!]));
        throw new Error('index-fault');
      });
    expect(() => f.dirty()).toThrow('index-fault');
    update.mockRestore();
    f.live.presence = null;
    const expected = f.oracle();
    const matrix = vi.spyOn(geometry, 'transformAffine');
    expect(f.owner.read().selectionChrome).toEqual(expected);
    expect(matrix.mock.calls.length).toBeGreaterThan(0);
    matrix.mockRestore();
    f.dirty();
    expect(f.owner.read().selectionChrome).toEqual(expected);
  });
  it('two gestures keep two Undo entries and derive original summaries on undo/redo', async () => {
    const f = await fixture();
    const initial = f.graph.getNode(f.ids[0]!)!.components.transform;
    for (let round = 0; round < 2; round++) {
      const before = f.doc.undo.undoStackLength;
      f.hold();
      await f.move();
      expect(f.doc.undo.undoStackLength).toBe(before + 1);
      f.dirty();
      f.live.presence = null;
      expect(f.owner.read().selectionChrome).toEqual(f.oracle());
    }
    f.doc.undo.undo();
    f.dirty();
    expect(f.owner.read().selectionChrome).toEqual(f.oracle());
    f.doc.undo.undo();
    f.dirty();
    expect(f.graph.getNode(f.ids[0]!)!.components.transform).toEqual(initial);
    expect(f.owner.read().selectionChrome).toEqual(f.oracle());
    f.doc.undo.redo();
    f.dirty();
    expect(f.owner.read().selectionChrome).toEqual(f.oracle());
  });
  it('declines child receiver before any selected-node sweep using the initial original scopes', async () => {
    const f = await fixture();
    await f.doc.ephemeral(() =>
      f.graph.batchUpdate(() => {
        f.graph.addNode({ ...createNode('frame'), id: 'parent' }, null);
        for (const id of f.ids) f.graph.moveNode(id, 'parent');
      }),
    );
    f.owner.read();
    f.hold();
    await f.move();
    expect(
      beginCanonicalSelectionSpatialFold(
        f.ctx,
        f.graph,
        f.state.getActivePageId(),
        f.doc.componentIndex,
      ),
    ).toBeNull(); // predecessor-red: old receiver starts then discardsK
    f.dirty();
    f.live.presence = null;
    expect(f.owner.read().selectionChrome).toEqual(f.oracle());
  });
  it('requalifies canonical reparenting; false child policy cannot survive parent-to-root publication', async () => {
    const f = await fixture();
    await f.doc.ephemeral(() =>
      f.graph.batchUpdate(() => {
        f.graph.addNode({ ...createNode('frame'), id: 'parent' }, null);
        for (const id of f.ids) f.graph.moveNode(id, 'parent');
      }),
    );
    f.owner.read();
    await f.doc.ephemeral(() =>
      f.graph.batchUpdate(() => {
        for (const id of f.ids) f.graph.moveNode(id, null);
      }),
    );
    f.owner.read();
    f.hold();
    await f.move();
    const fold = beginCanonicalSelectionSpatialFold(
      f.ctx,
      f.graph,
      f.state.getActivePageId(),
      f.doc.componentIndex,
    );
    expect(fold).not.toBeNull();
    fold!.abort();
    f.dirty();
    f.live.presence = null;
    const expected = f.oracle();
    const matrix = vi.spyOn(geometry, 'transformAffine');
    expect(f.owner.read().selectionChrome).toEqual(expected);
    expect(matrix.mock.calls.length).toBe(0);
  });
  it('foreign initial metadata accessors decline with no additional original getter calls', async () => {
    const f = await fixture();
    f.state.clearSelection();
    f.state.select(f.ids.map(nodeSceneTarget));
    const t = foreignTransform(f);
    const width = t.width;
    let reads = 0;
    Object.defineProperty(t, 'width', {
      configurable: true,
      enumerable: true,
      get() {
        reads++;
        return width;
      },
    });
    reads = 0;
    const expected = f.oracle(),
      originalReads = reads;
    reads = 0;
    expect(f.owner.read().selectionChrome).toEqual(expected);
    expect(reads).toBe(originalReads);
    expect(
      beginCanonicalSelectionSpatialFold(
        f.ctx,
        f.graph,
        f.state.getActivePageId(),
        f.doc.componentIndex,
      ),
    ).toBeNull();
    Object.defineProperty(t, 'width', {
      configurable: true,
      enumerable: true,
      writable: true,
      value: width,
    });
  });
  it('foreign initial throwing getter retains exact legacy error identity and count', async () => {
    const f = await fixture();
    f.state.clearSelection();
    f.state.select(f.ids.map(nodeSceneTarget));
    const t = foreignTransform(f);
    const error = new Error('initial-width'),
      width = t.width;
    let reads = 0;
    Object.defineProperty(t, 'width', {
      configurable: true,
      enumerable: true,
      get() {
        reads++;
        throw error;
      },
    });
    try {
      expect(() => f.oracle()).toThrow(error);
      const originalReads = reads;
      reads = 0;
      expect(() => f.owner.read()).toThrow(error);
      expect(reads).toBe(originalReads);
    } finally {
      Object.defineProperty(t, 'width', {
        configurable: true,
        enumerable: true,
        writable: true,
        value: width,
      });
    }
  });
  it('foreign current XY accessor retains generic spatial reads and cannot publish a fold', async () => {
    const f = await fixture();
    f.hold();
    await f.move();
    const t = foreignTransform(f),
      x = t.x;
    let reads = 0;
    Object.defineProperty(t, 'x', {
      configurable: true,
      enumerable: true,
      get() {
        reads++;
        return x;
      },
    });
    f.dirty();
    expect(reads).toBe(1);
    f.live.presence = null;
    const expected = f.oracle();
    const matrix = vi.spyOn(geometry, 'transformAffine');
    expect(f.owner.read().selectionChrome).toEqual(expected);
    expect(matrix.mock.calls.length).toBeGreaterThan(0);
    Object.defineProperty(t, 'x', {
      configurable: true,
      enumerable: true,
      writable: true,
      value: x,
    });
  });
  it('authoritative complex XY data fails the variable guard without changing legacy endpoint geometry', async () => {
    const f = await fixture();
    f.hold();
    await f.move();
    const page = f.doc.getPages()[0]!,
      before = f.graph.getNonPositionVersion();
    f.doc.ydoc.transact(() =>
      page.yNodes.get(f.ids[0]!)!.set(TRANSFORM_X, { raw: 1 }),
    );
    expect(f.graph.getNonPositionVersion()).toBe(before);
    f.dirty();
    f.live.presence = null;
    const expected = f.oracle();
    const matrix = vi.spyOn(geometry, 'transformAffine');
    expect(f.owner.read().selectionChrome).toEqual(expected);
    expect(matrix.mock.calls.length).toBeGreaterThan(0);
  });
  it('disposed/replaced bridge owners cannot publish a saved summary', async () => {
    const f = await fixture();
    f.disconnect();
    expect(
      beginCanonicalSelectionSpatialFold(
        f.ctx,
        f.graph,
        f.state.getActivePageId(),
        f.doc.componentIndex,
      ),
    ).toBeNull();
    f.owner.dispose();
    expect(() => f.owner.readWorldSummary()).toThrow('Disposed');
  });
});

it('raw affine extrema match independent corner union, including lossy Bounds reconstruction', () => {
  const transforms = [
    {
      x: -4999999999999999,
      y: 0,
      width: 0,
      height: 1e16,
      rotation: 90,
      skew: 0,
      flipHorizontal: false,
    },
    {
      x: -10000000000000002,
      y: 0,
      width: 0,
      height: 0,
      rotation: 0,
      skew: 0,
      flipHorizontal: false,
    },
  ];
  const raw = {
    minX: Infinity,
    minY: Infinity,
    maxX: -Infinity,
    maxY: -Infinity,
  };
  const exact = { ...raw };
  const reconstructed = { ...raw };
  for (const t of transforms) {
    const m = geometry.transformAffine(t);
    geometry.extendAffineBoxEnvelope(exact, m, t.width, t.height);
    const b = mapAffineBoxBounds(m, t.width, t.height, raw)!;
    reconstructed.minX = Math.min(reconstructed.minX, b.x);
    reconstructed.maxX = Math.max(reconstructed.maxX, b.x + b.width);
    reconstructed.minY = Math.min(reconstructed.minY, b.y);
    reconstructed.maxY = Math.max(reconstructed.maxY, b.y + b.height);
  }
  expect(raw).toEqual(exact);
  expect(raw.maxX - raw.minX).not.toBe(reconstructed.maxX - reconstructed.minX);
});
it('raw extrema preserve finite negative/zero dimensions, rotation/skew, signed-zero and failures', () => {
  for (const dimensions of [
    [-11, 19],
    [0, 0],
    [23, -7],
  ])
    for (const rotation of [0, 15, 90, -180]) {
      const t = {
        x: -0,
        y: 1e-13,
        width: dimensions[0]!,
        height: dimensions[1]!,
        rotation,
        skew: 23,
        flipHorizontal: false,
      };
      const m = geometry.transformAffine(t),
        a = {
          minX: Infinity,
          minY: Infinity,
          maxX: -Infinity,
          maxY: -Infinity,
        },
        b = { ...a };
      geometry.extendAffineBoxEnvelope(a, m, t.width, t.height);
      expect(mapAffineBoxBounds(m, t.width, t.height, b)).not.toBeNull();
      expect(b).toEqual(a);
    }
  for (const value of [NaN, Infinity, -Infinity]) {
    const e = {
      minX: Infinity,
      minY: Infinity,
      maxX: -Infinity,
      maxY: -Infinity,
    };
    expect(
      mapAffineBoxBounds({ a: value, b: 0, c: 0, d: 1, tx: 0, ty: 0 }, 2, 3, e),
    ).toBeNull();
    expect(e).toEqual({
      minX: Infinity,
      minY: Infinity,
      maxX: -Infinity,
      maxY: -Infinity,
    });
  }
});
