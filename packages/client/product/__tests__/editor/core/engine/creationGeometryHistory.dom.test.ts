import * as Y from 'yjs';
import { afterEach, expect, it, vi } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { createNode } from '@repo/engine/nodes';
import { LocalScene } from '@repo/engine/scene';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import { SpatialIndex, WorldTransformCache } from '@repo/engine/geometry';
import {
  CreationHandler,
  InteractionTaskScope,
  SceneGeometryProjection,
  SceneGeometrySystem,
  reconcileSpatialIndex,
  type CanvasStateProvider,
  type SharedEngineContext,
} from '@repo/renderer';
import { KeyboardEmitter } from '../../../../../../renderer/src/core/KeyboardEmitter';
import { testCanvasStateProvider } from '../../../../../../renderer/__tests__/interactions/_testCanvasStateProvider';
import { nodeSelection } from '../../../../../../renderer/__tests__/_sceneSelection';
import { LocalPresenceProvider } from '@/features/editor/core/engine/localPresence';
import { creationPropertyMemory } from '@/features/editor/core/creation-property-memory/creationPropertyMemory';
import {
  runWorkspaceAction,
  runWorkspaceActionWithReceipt,
} from '@/features/editor/core/workspace/workspaceActions';

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  vi.restoreAllMocks();
});

async function fixture({ count = 0, fractional = false, parent = true } = {}) {
  const doc = await WorkspaceTesting.open({
    workspaceId: `creation-terminal-${crypto.randomUUID()}`,
  });
  const page = doc.getPages()[0]!;
  const graph = page.sceneGraph;
  graph.batchUpdate(() => {
    if (parent)
      graph.addNode(
        {
          ...createNode('frame', {
            transform: {
              x: 250,
              y: 200,
              width: fractional ? 150.25 : 150,
              height: fractional ? 100.75 : 100,
              rotation: 0,
            },
            children: { flexLayout: DEFAULT_FLEX_LAYOUT },
          }),
          id: 'parent',
        },
        undefined,
        undefined,
        { preserveFractionalTransform: true },
      );
    for (let i = 0; i < count; i++)
      graph.addNode({
        ...createNode('rect', {
          transform: {
            x: 10000 + i * 20,
            y: 200,
            width: 10,
            height: 10,
            rotation: 0,
          },
        }),
        id: `unrelated-${i}`,
      });
  });
  const localScene = new LocalScene(graph);
  const selected = new Set<string>();
  const presence = new LocalPresenceProvider();
  const canvas = document.createElement('canvas');
  vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 800, 600),
  );
  const state = testCanvasStateProvider(
    graph,
    {
      getGraph: () => graph,
      getActivePageId: () => page.id,
      getComponentIndex: () => doc.componentIndex,
      getViewport: () => ({ x: 0, y: 0, scale: 1 }),
      getTheme: () => ({
        theme: 'light',
        selectionColor: 0x0d99ffff,
        dotColor: 0,
        background: 0,
        backgroundPattern: 'plain',
        canvasColor: '#fff',
      }),
      getActiveTool: () => ({ activeTool: 'shapes', activeSubTool: 'rect' }),
      getSelection: () => nodeSelection(selected),
      getEditingState: () => ({
        nodeId: null,
        cursorPos: 0,
        selectionStart: null,
        selectionEnd: null,
      }),
      getCreationProperties: (type) => creationPropertyMemory.get(type),
      select: (targets) => {
        selected.clear();
        for (const target of targets)
          if (target.kind === 'node') selected.add(target.nodeId);
      },
      setActiveTool: () => {},
      subscribe: () => () => {},
      canProjectDerivedGeometry: () => true,
      getGeometryPublicationPermit: (source) =>
        doc.captureAuthoredGeometrySource(source),
      commitEphemeral: (write) => doc.ephemeralLive(write),
      commit: async (label, action) => {
        await runWorkspaceAction(doc, label, (mutation) =>
          action(mutation.scene(page.id), mutation),
        );
      },
      commitWithHistoryReceipt: async (label, action) => {
        const { receipt } = await runWorkspaceActionWithReceipt(
          doc,
          label,
          (mutation) => action(mutation.scene(page.id), mutation),
        );
        return receipt;
      },
    } satisfies Partial<CanvasStateProvider>,
    page.id,
  );
  const projection = new SceneGeometryProjection();
  const system = new SceneGeometrySystem(projection);
  const context = {
    state,
    localScene,
    presence,
    canvas,
    spatialIndex: new SpatialIndex(),
    worldTransformCache: new WorldTransformCache(),
    keyboard: new KeyboardEmitter(),
    interactionTasks: new InteractionTaskScope(),
    requestRender: () => {},
    getPlugin: <T>(name: string): T | undefined =>
      name === 'sceneGeometry' ? (system as T) : undefined,
    dirtyTracker: { markNode: () => {} },
  } satisfies Pick<
    SharedEngineContext,
    | 'state'
    | 'localScene'
    | 'presence'
    | 'canvas'
    | 'spatialIndex'
    | 'worldTransformCache'
    | 'keyboard'
    | 'interactionTasks'
    | 'requestRender'
    | 'getPlugin'
  > & {
    dirtyTracker: Pick<SharedEngineContext['dirtyTracker'], 'markNode'>;
  };
  const engineContext = context as typeof context & SharedEngineContext;
  const handler = new CreationHandler();
  handler.init(engineContext);
  system.init(engineContext);
  system.update();
  reconcileSpatialIndex(graph, context.spatialIndex, new Set(['__all__']));
  cleanups.push(async () => {
    handler.destroy();
    system.destroy();
    context.keyboard.destroy();
    context.worldTransformCache.dispose();
    await doc.destroy();
  });
  const point = (type: string, x: number, y: number) =>
    new PointerEvent(type, { clientX: x, clientY: y, ctrlKey: true });
  const begin = async ([x, y]: readonly [number, number] = [310, 240]) => {
    handler.onPointerDown(point('pointerdown', 260, 210), canvas);
    await handler.onPointerMove(point('pointermove', 265, 213), canvas);
    system.update();
    await handler.onPointerMove(point('pointermove', x, y), canvas);
  };
  const finish = async (
    type = 'pointerup',
    [x, y]: readonly [number, number] = [310, 240],
  ) => {
    await handler.onPointerUp(point(type, x, y), canvas);
    system.update();
  };
  if (fractional)
    doc.ephemeralLive(() =>
      graph.updateComponent(
        'parent',
        'transform',
        { width: 150.25, height: 100.75 },
        { preserveFractionalTransform: true },
      ),
    );
  const child = () => graph.getNode([...selected][0]!)!;
  return {
    doc,
    graph,
    page,
    localScene,
    system,
    projection,
    handler,
    state,
    begin,
    finish,
    child,
  };
}

it('settles completed and cancelled gestures as distinct reversible Hug changes', async () => {
  const f = await fixture();
  const initial = f.doc.undo.undoStackLength;
  await f.begin();
  await f.finish();
  const child = f.child();
  expect(f.doc.undo.undoStackLength).toBe(initial + 1);
  expect(f.graph.getNode('parent')!.components.transform).toMatchObject({
    width: 70,
    height: 50,
  });
  await runWorkspaceAction(f.doc, 'Hide child', (mutation) =>
    mutation
      .scene(f.page.id)
      .updateComponent(child.id, 'appearance', { visible: false }),
  );
  f.system.update();
  expect(
    f.localScene.getEffectiveNode('parent')!.components.transform,
  ).toMatchObject({ width: 70, height: 50 });
  await f.doc.undo.undoAsync();
  await f.doc.undo.undoAsync();
  expect(f.graph.getNode(child.id)).toBeUndefined();
  expect(f.graph.getNode('parent')!.components.transform).toMatchObject({
    width: 150,
    height: 100,
  });
  await f.doc.undo.redoAsync();
  expect(f.graph.getNode(child.id)!.components.transform).toMatchObject({
    width: 50,
    height: 30,
  });
  expect(f.graph.getNode('parent')!.components.transform).toMatchObject({
    width: 70,
    height: 50,
  });
  await runWorkspaceAction(f.doc, 'Delete child', (mutation) =>
    mutation.scene(f.page.id).removeNode(child.id),
  );
  f.system.update();
  expect(
    f.localScene.getEffectiveNode('parent')!.components.transform,
  ).toMatchObject({ width: 70, height: 50 });

  await f.doc.undo.undoAsync();
  expect(f.graph.getNode(child.id)).toBeDefined();
  await f.doc.undo.undoAsync();
  expect(f.graph.getNode(child.id)).toBeUndefined();
  expect(f.graph.getNode('parent')!.components.transform).toMatchObject({
    width: 150,
    height: 100,
  });
  expect(f.doc.undo.undoStackLength).toBe(initial);
  expect(f.localScene.isEmpty()).toBe(true);
  f.system.update();

  const end = [322, 247] as const;
  await f.begin(end);
  await f.finish('pointercancel', end);
  const cancelledChild = f.child();
  expect(cancelledChild.id).not.toBe(child.id);
  expect(cancelledChild.components.transform).toMatchObject({
    width: 62,
    height: 37,
  });
  expect(f.doc.undo.undoStackLength).toBe(initial + 1);
  expect(f.graph.getNode('parent')!.components.transform).toMatchObject({
    width: 82,
    height: 57,
  });
  expect(f.localScene.isEmpty()).toBe(true);
  await f.doc.undo.undoAsync();
  expect(f.graph.getNode(cancelledChild.id)).toBeUndefined();
  expect(f.graph.getNode('parent')!.components.transform).toMatchObject({
    width: 150,
    height: 100,
  });
});

it('restores exact fractional outputs and refreshes the inverse for each Redo generation', async () => {
  const f = await fixture({ fractional: true });
  await f.begin();
  await f.finish();
  const child = f.child();
  f.doc.ephemeralLive(() =>
    f.graph.updateComponent(
      'parent',
      'transform',
      { width: 300.5 },
      { preserveFractionalTransform: true },
    ),
  );
  const expectUndone = (width: number) => {
    expect(f.graph.getNode(child.id)).toBeUndefined();
    expect(f.graph.getNode('parent')!.components.transform).toMatchObject({
      width,
      height: 100.75,
    });
  };
  await f.doc.undo.undoAsync();
  expectUndone(300.5);

  for (const width of [301.25, 303.75]) {
    f.doc.ephemeralLive(() =>
      f.graph.updateComponent(
        'parent',
        'transform',
        { width },
        { preserveFractionalTransform: true },
      ),
    );
    expectUndone(width);

    await f.doc.undo.redoAsync();
    expect(f.graph.getNode(child.id)?.components.transform).toMatchObject({
      width: 50,
      height: 30,
    });
    expect(f.graph.getNode('parent')!.components.transform).toMatchObject({
      width: 70,
      height: 50,
    });
    await f.doc.undo.undoAsync();
    expectUndone(width);
  }
});

it('rolls back the original tracked insertion if birth materialization fails', async () => {
  const f = await fixture();
  const before = f.doc.undo.undoStackLength;
  const error = new Error('birth materialization failed');
  const reported = vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(f.projection, 'project').mockImplementationOnce(() => {
    throw error;
  });
  await expect(f.begin()).rejects.toThrow('birth materialization failed');
  expect(f.graph.getChildIds('parent')).toEqual([]);
  expect(f.graph.getNode('parent')!.components.transform).toMatchObject({
    width: 150,
    height: 100,
  });
  expect(f.doc.undo.undoStackLength).toBe(before);
  expect(f.localScene.isEmpty()).toBe(true);
  expect(reported).toHaveBeenCalled();
});

it('rolls back each terminal failure and preserves that creation’s own inverse', async () => {
  const f = await fixture();
  const baseline = f.doc.undo.undoStackLength;
  const createdIds = new Set<string>();
  for (const failure of ['invalid-input', 'writer'] as const) {
    await f.begin();
    const child = f.child();
    expect(createdIds.has(child.id), failure).toBe(false);
    createdIds.add(child.id);
    expect(f.doc.undo.undoStackLength, failure).toBe(baseline + 1);
    const projection = vi.spyOn(f.projection, 'project');
    if (failure === 'invalid-input')
      projection.mockReturnValueOnce({
        patches: new Map(),
        passes: 1,
        stageDurations: [],
        diagnostics: [
          {
            kind: 'invalid-input',
            passes: 1,
            stages: [],
            affectedIds: [child.id],
          },
        ],
      });
    else {
      const update = f.graph.updateComponent.bind(f.graph);
      let thrown = false;
      const writer = vi.spyOn(f.graph, 'updateComponent');
      const failingUpdate: typeof f.graph.updateComponent = (
        id,
        key,
        patch,
        options,
      ) => {
        const result = update(id, key, patch, options);
        if (!thrown && id === 'parent' && key === 'transform') {
          thrown = true;
          writer.mockRestore();
          throw new Error('terminal failed');
        }
        return result;
      };
      writer.mockImplementation(failingUpdate);
    }
    try {
      await expect(f.finish()).rejects.toThrow(
        failure === 'invalid-input' ? 'did not converge' : 'terminal failed',
      );
    } finally {
      projection.mockRestore();
    }
    expect(f.graph.getNode(child.id)!.components.transform).toMatchObject({
      width: 5,
      height: 3,
    });
    expect(f.graph.getNode('parent')!.components.transform).toMatchObject({
      width: 25,
      height: 23,
    });
    await f.doc.undo.undoAsync();
    expect(f.graph.getNode(child.id), failure).toBeUndefined();
    expect(f.doc.undo.undoStackLength, failure).toBe(baseline);
    expect(f.localScene.isEmpty(), failure).toBe(true);
    expect(f.graph.getNode('parent')!.components.transform).toMatchObject({
      width: 150,
      height: 100,
    });
    f.system.update();
  }
});

it.each([
  { count: 0, parent: true },
  { count: 10000, parent: true },
  { count: 0, parent: false },
  { count: 10000, parent: false },
])(
  'settles creation beside $count unrelated nodes (parent=$parent) without copying a private geometry owner',
  async ({ count, parent }) => {
    const f = await fixture({ count, parent });
    const unrelated = createNode('frame', {
      transform: { x: 5000, y: 5000, width: 60, height: 60, rotation: 0 },
    });
    f.doc.ephemeralLive(() => f.graph.addNode(unrelated));
    const owner = f.localScene.forOwner('received-private');
    owner.overrideNode(unrelated.id, { transform: { width: 999 } });
    await f.begin();
    await f.finish();
    expect(f.child().components.transform).toMatchObject({
      width: 50,
      height: 30,
    });
    if (parent)
      expect(f.graph.getNode('parent')!.components.transform).toMatchObject({
        width: 70,
        height: 50,
      });
    expect(f.graph.getNode(unrelated.id)!.components.transform.width).toBe(60);
    expect(
      f.localScene.getEffectiveNode(unrelated.id)!.components.transform.width,
    ).toBe(999);
    owner.clear();
  },
);

it('does not recertify a reentrant foreign rollback write even when its scalar matches the initial geometry', async () => {
  const f = await fixture();
  await f.begin();
  const update = f.graph.updateComponent.bind(f.graph);
  const writer = vi.spyOn(f.graph, 'updateComponent');
  let failed = false;
  const reentrant: typeof update = (id, key, patch, options) => {
    update(id, key, patch, options);
    if (id !== 'parent' || key !== 'transform') return;
    if (!failed) {
      failed = true;
      throw new Error('foreign terminal failed');
    }
    update('parent', 'transform', { width: 200 });
    update('parent', 'transform', { width: 25 });
  };
  writer.mockImplementation(reentrant);
  await expect(f.finish()).rejects.toThrow('foreign terminal failed');
  writer.mockRestore();
  await f.doc.undo.undoAsync();
  // `HistoryManager` judges the store's state, not Yjs item history: the
  // creation's own recorded step (150 → 25) still finds 25 in the store and
  // is inverted, whoever wrote that 25 last. (`Y.UndoManager` skipped it,
  // because the item it inserted had been replaced.) The geometry receipt
  // itself certifies nothing the foreign writer produced.
  expect(f.graph.getNode('parent')!.components.transform.width).toBe(150);
});

it.each(['local', 'remote'] as const)(
  'preserves a later %s ABA write to one scalar while reverting the other creation output',
  async (origin) => {
    const f = await fixture();
    await f.begin();
    await f.finish();
    const remote =
      origin === 'remote'
        ? await WorkspaceTesting.openFromUpdate(
            { workspaceId: `creation-peer-${crypto.randomUUID()}` },
            Y.encodeStateAsUpdate(f.doc.ydoc),
          )
        : null;
    try {
      const vector = Y.encodeStateVector(f.doc.ydoc);
      const writer = remote ?? f.doc;
      const graph = writer.getPage(f.page.id)!.sceneGraph;
      writer.ephemeralLive(() =>
        graph.updateComponent('parent', 'transform', { width: 200 }),
      );
      writer.ephemeralLive(() =>
        graph.updateComponent('parent', 'transform', { width: 70 }),
      );
      if (remote)
        WorkspaceTesting.applyYUpdate(
          f.doc,
          Y.encodeStateAsUpdate(remote.ydoc, vector),
        );
      await f.doc.undo.undoAsync();
      expect(f.graph.getNode('parent')!.components.transform).toMatchObject({
        width: 70,
        height: 100,
      });
    } finally {
      await remote?.destroy();
    }
  },
);

it('does not seal an external same-valued field write made by a replaced write capability', async () => {
  const f = await fixture();
  await f.begin();
  const update = f.graph.updateComponent.bind(f.graph);
  let injected = false;
  const spy = vi
    .spyOn(f.graph, 'updateComponent')
    .mockImplementation((id, component, patch, options) => {
      update(id, component, patch, options);
      if (
        !injected &&
        f.graph.getNode('parent')!.components.transform.width === 70
      ) {
        injected = true;
        update('parent', 'transform', { width: 200 });
        update('parent', 'transform', { width: 70 });
      }
    });
  await f.finish();
  spy.mockRestore();
  expect(injected).toBe(true);
  await f.doc.undo.undoAsync();
  expect(f.graph.getNode('parent')!.components.transform.width).toBe(70);
});

it('restores the creation baseline after a later tracked edit has itself been undone', async () => {
  const f = await fixture();
  await f.begin();
  await f.finish();
  await runWorkspaceAction(f.doc, 'Resize parent', (mutation) =>
    mutation
      .scene(f.page.id)
      .updateComponent('parent', 'transform', { width: 200 }),
  );
  await f.doc.undo.undoAsync();
  expect(f.graph.getNode('parent')!.components.transform.width).toBe(70);
  await f.doc.undo.undoAsync();
  expect(f.graph.getNode('parent')!.components.transform).toMatchObject({
    width: 150,
    height: 100,
  });
});

it.each(['local', 'remote'] as const)(
  'preserves an independent %s canonical field authored between birth and terminal settlement',
  async (source) => {
    const f = await fixture();
    await f.begin();
    expect(f.graph.getNode('parent')?.components.transform.width).toBe(25);
    if (source === 'local') {
      f.doc.ephemeralLive(() =>
        f.graph.updateComponent('parent', 'transform', { width: 200 }),
      );
    } else {
      const peer = await WorkspaceTesting.openFromUpdate(
        { workspaceId: `creation-mid-peer-${crypto.randomUUID()}` },
        Y.encodeStateAsUpdate(f.doc.ydoc),
      );
      try {
        const vector = Y.encodeStateVector(f.doc.ydoc);
        const page = peer.getPage(f.page.id);
        if (!page) throw new Error('peer requires the same page');
        peer.ephemeralLive(() =>
          page.sceneGraph.updateComponent('parent', 'transform', {
            width: 200,
          }),
        );
        WorkspaceTesting.applyYUpdate(
          f.doc,
          Y.encodeStateAsUpdate(peer.ydoc, vector),
        );
      } finally {
        await peer.destroy();
      }
    }
    expect(f.graph.getNode('parent')?.components.transform.width).toBe(200);
    await f.finish();
    expect(f.graph.getNode('parent')?.components.transform.width).toBe(70);
    await f.doc.undo.undoAsync();
    expect(f.graph.getNode('parent')?.components.transform).toMatchObject({
      width: 200,
      height: 100,
    });
  },
);

it.each([1, 260])(
  'keeps the original creation inverse after %i intervening tracked edit/Undo cycles before terminal settlement',
  async (cycles) => {
    const f = await fixture();
    await f.begin();
    for (let i = 0; i < cycles; i++) {
      await runWorkspaceAction(f.doc, 'Intervening width', (mutation) =>
        mutation
          .scene(f.page.id)
          .updateComponent('parent', 'transform', { width: 200 }),
      );
      await f.doc.undo.undoAsync();
    }
    expect(f.graph.getNode('parent')?.components.transform.width).toBe(25);
    await f.finish();
    expect(f.graph.getNode('parent')?.components.transform.width).toBe(70);
    await f.doc.undo.undoAsync();
    expect(f.graph.getNode('parent')?.components.transform).toMatchObject({
      width: 150,
      height: 100,
    });
  },
);
