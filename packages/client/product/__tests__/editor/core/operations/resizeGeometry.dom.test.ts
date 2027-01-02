import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { expect, it } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import {
  buildTextDocFragment,
  createInstanceNode,
  createNode,
} from '@repo/engine/nodes';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  DEFAULT_FLEX_LAYOUT,
} from '@repo/engine/layout';
import {
  componentLayerId,
  LocalScene,
  resolveSceneTarget,
} from '@repo/engine/scene';
import { WorldTransformCache } from '@repo/engine/geometry';
import {
  LayoutLiveEditSession,
  materializeSceneGeometry,
  SceneGeometryProjection,
  SceneGeometrySystem,
  type CanvasStateProvider,
  type SharedEngineContext,
} from '@repo/renderer';
import { setActiveTextLayoutMetricsProvider } from '@repo/renderer/text-metrics';
import { addComponentProperty } from '@/features/editor/core/operations/component-nodes/componentPropertyDefs';
import { setComponentPropertyRef } from '@/features/editor/core/operations/component-nodes/setComponentPropertyRef';
import { setInstanceProperty } from '@/features/editor/core/operations/component-nodes/setInstanceProperty';
import { createAutoLayoutEditIntents } from '@/features/editor/core/operations/createAutoLayoutEditIntents';
import { createLayoutChildSizingIntent } from '@/features/editor/core/operations/createLayoutChildEditIntents';
import { LocalPresenceProvider } from '@/features/editor/core/engine/localPresence';
import { commitEditIntents } from '@/features/editor/core/workspace/semanticEdits';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import { TransformInteraction } from '../../../../../../renderer/src/interactions/gestures/TransformInteraction';
import { graphGeometryRead } from '../../../../../../renderer/src/systems/sceneGeometry/readPlan';
import { drainNodeChanges } from '../../../../../../renderer/__tests__/_nodeChanges';
import { nodeSelection } from '../../../../../../renderer/__tests__/_sceneSelection';
import { testCanvasStateProvider } from '../../../../../../renderer/__tests__/interactions/_testCanvasStateProvider';
import { KeyboardEmitter } from '../../../../../../renderer/src/core/KeyboardEmitter';

async function fixture() {
  const doc = await WorkspaceTesting.open({
    workspaceId: `resize-${crypto.randomUUID()}`,
  });
  const page = doc.getPages()[0]!;
  const graph = page.sceneGraph;
  const localScene = new LocalScene(graph);
  const selected = new Set<string>();
  const pending = new Set(['__all__']);
  let pendingCalls = 0;
  let measuredBytes = 0;
  const presence = new LocalPresenceProvider();
  const keyboard = new KeyboardEmitter();
  const worldTransformCache = new WorldTransformCache();
  const state = testCanvasStateProvider(
    graph,
    {
      isEditable: () => true,
      getGraph: () => graph,
      getActivePageId: () => page.id,
      getComponentIndex: () => doc.componentIndex,
      getSelection: () => nodeSelection(selected),
      getViewport: () => ({ x: 0, y: 0, scale: 1 }),
      getEditingState: () => ({
        nodeId: null,
        cursorPos: 0,
        selectionStart: null,
        selectionEnd: null,
      }),
      canProjectDerivedGeometry: () => true,
      getGeometryPublicationPermit: (
        source: Parameters<typeof doc.captureAuthoredGeometrySource>[0],
      ) => doc.captureAuthoredGeometrySource(source),
      commitEphemeral: (write: () => void) => doc.ephemeralLive(write),
      subscribe: () => () => {},
      commit: async (label, action) => {
        await runWorkspaceAction(doc, label, (mutation) =>
          action(mutation.scene(page.id), mutation),
        );
      },
      commitEditIntents: (label, intents) =>
        commitEditIntents(label, intents, graph, doc),
    } satisfies Partial<CanvasStateProvider>,
    page.id,
  );
  // The fixture omits unused engine ports and checks every supplied port.
  const context = {
    state,
    localScene,
    keyboard,
    worldTransformCache,
    presence,
    getPlugin: () => undefined,
    dirtyTracker: {
      markNode: (id: string) => {
        pending.add(id);
        pendingCalls++;
      },
    },
  } satisfies Pick<
    SharedEngineContext,
    | 'state'
    | 'localScene'
    | 'keyboard'
    | 'worldTransformCache'
    | 'presence'
    | 'getPlugin'
  > & {
    dirtyTracker: Pick<SharedEngineContext['dirtyTracker'], 'markNode'>;
  };
  // Test-only partial context: preserve the checked types of supplied ports.
  const engineContext = context as typeof context & SharedEngineContext;
  const system = new SceneGeometrySystem();
  system.init(engineContext);
  const unsubscribe = localScene.subscribe(() => pending.add('__all__'));
  /** Run one frame; `false` when the canvas would have slept instead. */
  const frame = () => {
    const { nodes: changed, nodeTouches } = drainNodeChanges(graph);
    const nodes = new Set([...pending, ...changed]);
    pending.clear();
    if (nodes.size === 0) return false;
    measuredBytes = 0;
    system.update({
      nodes,
      nodeTouches,
      isEmpty: false,
      viewport: false,
      selection: false,
      background: false,
      cursor: false,
      editing: false,
      tokens: false,
      presence: false,
    });
    expect(measuredBytes).toBeLessThanOrEqual(4096);
    return true;
  };
  const settle = () => {
    let frames = 0;
    while (frames < 40 && frame()) frames++;
    expect(frames).toBeLessThan(40);
    expect(system.getDiagnostics()).toEqual([]);
  };
  const resize = async (id: string, width: number, height?: number) => {
    selected.clear();
    selected.add(id);
    const root = graph.getNode(id)!.components.transform;
    const x = root.x + root.width,
      y = root.y + (height === undefined ? root.height / 2 : root.height);
    const targetX = root.x + width;
    const targetY = height === undefined ? y : root.y + height;
    const interaction = new TransformInteraction(engineContext);
    const pointer = (type: string, clientX: number, clientY = y) =>
      new PointerEvent(type, { clientX, clientY });
    const rect = new DOMRect(0, 0);
    try {
      expect(
        interaction.onPointerDown(pointer('pointerdown', x), { x, y }, rect),
      ).toBe(true);
      measuredBytes = 0;
      interaction.onPointerMove(
        pointer('pointermove', targetX, targetY),
        { x: targetX, y: targetY },
        rect,
      );
      expect(measuredBytes).toBeLessThanOrEqual(4096);
      measuredBytes = 0;
      await interaction.onPointerUp(pointer('pointerup', targetX, targetY));
      expect(measuredBytes).toBeLessThanOrEqual(4096);
    } finally {
      interaction.destroy();
    }
  };
  return {
    doc,
    page,
    graph,
    state,
    localScene,
    frame,
    settle,
    resize,
    markDirty: (id: string) => pending.add(id),
    get pendingCalls() {
      return pendingCalls;
    },
    measureText: ({
      revision,
      boxWidth,
      document,
    }: {
      revision: number;
      boxWidth: number;
      document: Uint8Array;
    }) => {
      measuredBytes += document.byteLength;
      return {
        revision,
        logicalSize: { width: boxWidth, height: boxWidth < 800 ? 100 : 20.25 },
        firstLine: { blockSize: 20, baselineFromTop: 16 },
      };
    },
    async destroy() {
      unsubscribe();
      system.destroy();
      localScene.clearAll();
      keyboard.destroy();
      presence.clearLocal();
      worldTransformCache.dispose();
      await doc.destroy();
    },
  };
}

it('keeps a Boolean instance override private when a later parent resize reflows its Fill sibling', async () => {
  const f = await fixture();
  try {
    const flex = {
      ...DEFAULT_FLEX_LAYOUT,
      padding: { top: 10, right: 10, bottom: 10, left: 10 },
      distribution: { mode: 'packed' as const, gap: 24 },
    };
    const item = {
      ...DEFAULT_FLEX_ITEM_LAYOUT,
      sizing: { horizontal: 'fixed' as const, vertical: 'fixed' as const },
    };
    const add = (
      id: string,
      node: ReturnType<typeof createNode>,
      parent: string | null = null,
    ) => {
      node.id = id;
      f.graph.addNode(node, parent);
    };
    add(
      'outer',
      createNode('frame', {
        transform: { width: 390, height: 150 },
        children: {
          flexLayout: {
            ...flex,
            sizing: { horizontal: 'fixed', vertical: 'fixed' },
            distribution: { mode: 'packed', gap: 10 },
          },
        },
      }),
    );
    add(
      'set',
      createNode('frame', {
        transform: { width: 174, height: 100 },
        componentSet: { defaultVariantId: 'main', variantAxes: [] },
        layoutChild: item,
        children: {
          flexLayout: {
            ...flex,
            sizing: { horizontal: 'fixed', vertical: 'fixed' },
            padding: { top: 0, right: 0, bottom: 0, left: 0 },
            distribution: { mode: 'packed', gap: 0 },
          },
        },
      }),
      'outer',
    );
    add(
      'main',
      createNode('frame', {
        transform: { width: 174, height: 100 },
        componentVariant: { coordinates: {} },
        layoutChild: {
          ...item,
          sizing: { horizontal: 'hug', vertical: 'fixed' },
        },
        children: {
          flexLayout: {
            ...flex,
            sizing: { horizontal: 'hug', vertical: 'fixed' },
          },
        },
      }),
      'set',
    );
    add(
      'label',
      createNode('rect', {
        transform: { width: 50, height: 40 },
        layoutChild: item,
        componentLayer: { id: componentLayerId('label') },
      }),
      'main',
    );
    add(
      'box',
      createNode('rect', {
        transform: { width: 80, height: 80 },
        layoutChild: item,
        componentLayer: { id: componentLayerId('box') },
      }),
      'main',
    );
    const instance = createInstanceNode({
      componentSetId: 'set',
      variantId: 'main',
      transform: { x: 194, y: 10, width: 174, height: 100, rotation: 0 },
    });
    instance.components.layoutChild = item;
    add('instance', instance, 'outer');

    const session = new LayoutLiveEditSession({
      state: f.state,
      localScene: f.localScene,
    });
    try {
      session.begin();
      session.preview([
        createLayoutChildSizingIntent(
          { kind: 'node', nodeId: 'set' },
          f.graph.getNode('set')!,
          'horizontal',
          'fill',
        ),
      ]);
      await session.commit('Fill');
    } finally {
      session.cancel();
    }
    f.settle();
    const context = { doc: f.doc, page: f.page, graph: f.graph };
    const property = await addComponentProperty(
      { setId: 'set', name: 'Show label', type: 'boolean', defaultValue: true },
      context,
    );
    expect(property.ok).toBe(true);
    const defId = property.data!.defId;
    expect(
      (
        await setComponentPropertyRef(
          { nodeId: 'label', field: 'visible', defId },
          context,
        )
      ).ok,
    ).toBe(true);
    expect(
      (
        await setInstanceProperty(
          { instanceId: 'instance', defId, value: false },
          context,
        )
      ).ok,
    ).toBe(true);
    f.settle();
    const resolvedWidth = () =>
      resolveSceneTarget({
        graph: f.graph,
        pageId: f.page.id,
        components: f.doc.componentIndex,
        target: { kind: 'node', nodeId: 'instance' },
      })!.node.components.transform.width;
    const rawInstance = f.graph.getNode('instance')!.components.transform;
    const rawFill = f.graph.getNode('set')!.components.transform;
    expect(rawInstance.width).toBe(174);
    expect(resolvedWidth()).toBe(100);
    expect(rawFill.width).toBe(186);
    const undoBefore = f.doc.undo.undoStackLength;
    await f.resize('outer', 430);
    f.settle();
    expect(f.graph.getNode('outer')!.components.transform.width).toBe(430);
    expect(f.graph.getNode('instance')!.components.transform).toEqual(
      rawInstance,
    );
    expect(f.graph.getNode('set')!.components.transform).toEqual(rawFill);
    expect(
      f.localScene.getEffectiveNode('set')!.components.transform.width,
    ).toBe(300);
    expect(f.doc.undo.undoStackLength).toBe(undoBefore + 1);
    f.doc.undo.undo();
    f.settle();
    expect(f.graph.getNode('outer')!.components.transform.width).toBe(390);
    expect(f.graph.getNode('set')!.components.transform).toEqual(rawFill);
    expect(resolvedWidth()).toBe(100);
  } finally {
    await f.destroy();
  }
});

it('commits a resize with a deferred text tail, resumes within 4KiB per frame and keeps one Undo', async () => {
  const f = await fixture();
  try {
    const root = createNode('frame', {
      transform: { width: 800, height: 150 },
      children: {
        flexLayout: {
          ...DEFAULT_FLEX_LAYOUT,
          direction: 'vertical',
          sizing: { horizontal: 'fixed', vertical: 'fixed' },
          padding: { top: 0, right: 0, bottom: 0, left: 0 },
          distribution: { mode: 'packed', gap: 0 },
        },
      },
    });
    f.graph.addNode(root);
    const ids: string[] = [];
    for (let index = 0; index < 80; index++) {
      const text = createNode('text', {
        transform: { width: 100, height: 7 },
        layoutChild: {
          ...DEFAULT_FLEX_ITEM_LAYOUT,
          sizing: { horizontal: 'fill', vertical: 'fixed' },
        },
      });
      text.components.text!.autoResize = 'auto-height';
      text.components.text!.doc = buildTextDocFragment([
        { runs: [{ text: 'A wrapping paragraph. '.repeat(6), marks: [] }] },
      ]);
      f.graph.addNode(text, root.id);
      ids.push(text.id);
    }
    const outside = createNode('text', { transform: { width: 20, height: 7 } });
    f.graph.addNode(outside);
    setActiveTextLayoutMetricsProvider({
      internFont: () => 0,
      measureText: f.measureText,
    });

    f.settle();
    // A provider of its own has measured nothing yet: more than one budget.
    const projection = new SceneGeometryProjection({
      textLayoutMetrics: { internFont: () => 0, measureText: f.measureText },
    });
    const result = projection.project(graphGeometryRead(f.graph), {
      invalidatedIds: [root.id],
    });
    expect(result.diagnostics.length).toBeGreaterThan(0);
    expect(
      result.diagnostics.every(({ kind }) => kind === 'text-measurement-limit'),
    ).toBe(true);
    const unrelated = f.graph.getNode(outside.id)!.components.transform;
    const undoBefore = f.doc.undo.undoStackLength;
    await f.resize(root.id, 600);
    expect(f.graph.getNode(root.id)!.components.transform.width).toBe(600);
    expect(f.doc.undo.undoStackLength).toBe(undoBefore + 1);
    const pendingBefore = f.pendingCalls;
    f.settle();
    expect(f.pendingCalls).toBeGreaterThan(pendingBefore);
    expect(f.graph.getNode(root.id)!.components.transform.width).toBe(600);
    for (const id of ids)
      expect(
        f.localScene.getEffectiveNode(id)!.components.transform,
      ).toMatchObject({ width: 600, height: 100 });
    expect(f.graph.getNode(outside.id)!.components.transform).toEqual(
      unrelated,
    );
    expect(f.doc.undo.undoStackLength).toBe(undoBefore + 1);
    f.doc.undo.undo();
    f.settle();
    expect(f.graph.getNode(root.id)!.components.transform.width).toBe(800);
    for (const id of ids)
      expect(
        f.localScene.getEffectiveNode(id)!.components.transform,
      ).toMatchObject({ width: 800, height: 20.25 });
    expect(f.graph.getNode(outside.id)!.components.transform).toEqual(
      unrelated,
    );
    expect(f.doc.undo.undoStackLength).toBe(undoBefore);
    // A commit that does not track its outputs cannot leave a tail, so it
    // measures with the whole-scene budget and completes in one transaction.
    const plan = materializeSceneGeometry(f.graph, [root.id]);
    expect(plan.diagnostics).toEqual([]);
    for (const id of ids)
      expect(f.graph.getNode(id)!.components.transform).toMatchObject({
        width: 800,
        height: 20.25,
      });
  } finally {
    setActiveTextLayoutMetricsProvider(null);
    await f.destroy();
  }
});

it.each([
  { framesBeforeUndo: Infinity, when: 'once every text has settled' },
  { framesBeforeUndo: 0, when: 'before any later frame' },
  { framesBeforeUndo: 2, when: 'while text is still owed' },
])(
  'undoes and redoes a layout edit with deferred text as one step, $when',
  async ({ framesBeforeUndo }) => {
    const f = await fixture();
    try {
      const column = createNode('frame', {
        transform: { width: 800, height: 80 * 20.25 },
        children: {
          flexLayout: {
            ...DEFAULT_FLEX_LAYOUT,
            direction: 'vertical',
            sizing: { horizontal: 'fixed', vertical: 'hug' },
            padding: { top: 0, right: 0, bottom: 0, left: 0 },
            distribution: { mode: 'packed', gap: 0 },
          },
        },
      });
      f.graph.addNode(column);
      const ids = [column.id];
      for (let index = 0; index < 80; index++) {
        const text = createNode('text', {
          transform: { y: index * 20.25, width: 800, height: 20.25 },
          layoutChild: {
            ...DEFAULT_FLEX_ITEM_LAYOUT,
            sizing: { horizontal: 'fill', vertical: 'fixed' },
          },
        });
        text.components.text!.autoResize = 'auto-height';
        text.components.text!.doc = buildTextDocFragment([
          { runs: [{ text: 'A wrapping paragraph. '.repeat(6), marks: [] }] },
        ]);
        f.graph.addNode(text, column.id);
        ids.push(text.id);
      }
      setActiveTextLayoutMetricsProvider({
        internFont: () => 0,
        measureText: f.measureText,
      });
      f.settle();
      f.doc.undo.clear();
      const padding = () =>
        f.graph.getNode(column.id)!.components.children!.flexLayout!.padding
          .left;
      const boxes = () =>
        ids.map((id) => {
          const { x, y, width, height } =
            f.localScene.getEffectiveNode(id)!.components.transform;
          return { x, y, width, height };
        });
      const steps = () => [f.doc.undo.undoStackLength, f.doc.undo.canRedo()];
      const before = boxes();
      const edited = [
        { x: 0, y: 0, width: 800, height: 8000 },
        ...ids.slice(1).map((_, index) => ({
          x: 100,
          y: index * 100,
          width: 700,
          height: 100,
        })),
      ];

      const session = new LayoutLiveEditSession(f);
      session.begin();
      session.preview(
        createAutoLayoutEditIntents(
          [
            resolveSceneTarget({
              graph: f.graph,
              pageId: f.page.id,
              components: f.doc.componentIndex,
              target: { kind: 'node', nodeId: column.id },
            })!,
          ],
          { padding: { left: 100 } },
          () => f.graph.getChildren(column.id),
        ),
      );
      await session.commit('Edit padding');
      expect(padding()).toBe(100);
      expect(steps()).toEqual([1, false]);
      if (framesBeforeUndo === Infinity) {
        f.settle();
        expect(boxes()).toEqual(edited);
      } else {
        for (let index = 0; index < framesBeforeUndo; index++)
          expect(f.frame()).toBe(true);
        // The case under test: some text has not been measured yet.
        expect(boxes()).not.toEqual(edited);
      }
      expect(steps()).toEqual([1, false]);

      await f.doc.undo.undoAsync();
      expect(padding()).toBe(0);
      f.settle();
      expect(boxes()).toEqual(before);
      expect(steps()).toEqual([0, true]);

      await f.doc.undo.redoAsync();
      expect(padding()).toBe(100);
      f.settle();
      expect(boxes()).toEqual(edited);
      expect(steps()).toEqual([1, false]);
    } finally {
      setActiveTextLayoutMetricsProvider(null);
      await f.destroy();
    }
  },
);

it('preserves canonical and effective Right Bottom through settled Undo and Redo', async () => {
  const f = await constraintSequenceFixture();
  try {
    await f.resize('parent', 240, 180);
    f.settle();
    expect(f.graph.getNode('absolute')!.components.transform).toMatchObject({
      x: 140,
      y: 70,
    });
    expect(
      f.localScene.getEffectiveNode('absolute')!.components.transform,
    ).toMatchObject({ x: 140, y: 70 });
    expect(f.doc.undo.undoStackLength).toBe(1);
    await f.doc.undo.undoAsync();
    // Native history already restored the consequence. Background projection
    // must not apply the reversed parent delta to that restored field again.
    expect(f.graph.getNode('absolute')!.components.transform).toMatchObject({
      x: 100,
      y: 40,
    });
    f.settle();
    expect(f.graph.getNode('absolute')!.components.transform).toMatchObject({
      x: 100,
      y: 40,
    });
    expect(
      f.localScene.getEffectiveNode('absolute')!.components.transform,
    ).toMatchObject({ x: 100, y: 40 });
    expect(f.doc.undo.undoStackLength).toBe(0);
    for (let index = 0; index < 3; index++) {
      await f.doc.undo.redoAsync();
      f.settle();
      expect(f.graph.getNode('absolute')!.components.transform).toMatchObject({
        x: 140,
        y: 70,
      });
      expect(
        f.localScene.getEffectiveNode('absolute')!.components.transform,
      ).toMatchObject({ x: 140, y: 70 });
      await f.doc.undo.undoAsync();
      f.settle();
      expect(f.graph.getNode('absolute')!.components.transform).toMatchObject({
        x: 100,
        y: 40,
      });
      expect(
        f.localScene.getEffectiveNode('absolute')!.components.transform,
      ).toMatchObject({ x: 100, y: 40 });
    }
  } finally {
    await f.destroy();
  }
});

async function constraintSequenceFixture(horizontal: 'max' | 'scale' = 'max') {
  const f = await fixture();
  f.doc.ydoc.transact(() => {
    f.graph.addNode({
      ...createNode('frame', {
        transform: { x: 300, y: 100, width: 200, height: 150 },
        children: {
          flexLayout: {
            ...DEFAULT_FLEX_LAYOUT,
            sizing: { horizontal: 'fixed', vertical: 'fixed' },
            padding: { top: 10, right: 10, bottom: 10, left: 10 },
          },
        },
      }),
      id: 'parent',
    });
    f.graph.addNode(
      {
        ...createNode('rect', {
          transform: { width: 20, height: 20 },
          layoutChild: { ...DEFAULT_FLEX_ITEM_LAYOUT },
        }),
        id: 'flow',
      },
      'parent',
    );
    f.graph.addNode(
      {
        ...createNode('rect', {
          transform: { x: 100, y: 40, width: 60, height: 60 },
          constraints: { horizontal, vertical: 'max' },
          layoutChild: {
            ...DEFAULT_FLEX_ITEM_LAYOUT,
            participation: 'absolute',
          },
        }),
        id: 'absolute',
      },
      'parent',
    );
    f.graph.addNode({
      ...createNode('rect', {
        transform: { x: 900, y: 500, width: 100, height: 100 },
      }),
      id: 'unrelated',
    });
  }, {});
  f.settle();
  f.doc.undo.clear();
  return f;
}
it('received joint canonical consequence stays exact across consecutive packets', async () => {
  const f = await constraintSequenceFixture();
  try {
    for (const [width, height, x, y] of [
      [240, 180, 140, 70],
      [280, 210, 180, 100],
    ]) {
      f.doc.ydoc.transact(() => {
        f.graph.updateComponent('parent', 'transform', { width, height });
        f.graph.updateComponent('absolute', 'transform', { x, y });
      }, {});
      f.settle();
      expect(f.graph.getNode('absolute')!.components.transform).toMatchObject({
        x,
        y,
        width: 60,
        height: 60,
      });
      expect(
        f.localScene.getEffectiveNode('absolute')!.components.transform,
      ).toMatchObject({ x, y, width: 60, height: 60 });
    }
    expect(f.doc.undo.undoStackLength).toBe(0);
  } finally {
    await f.destroy();
  }
});
it('received partial axis acknowledges x while untouched y still reflows privately', async () => {
  const f = await constraintSequenceFixture();
  try {
    const other = f.localScene.forOwner(Symbol('other-private-owner'));
    other.overrideNode('unrelated', { transform: { width: 321.25 } });
    f.doc.ydoc.transact(() => {
      f.graph.updateComponent('parent', 'transform', {
        width: 240,
        height: 180,
      });
      f.graph.updateComponent('absolute', 'transform', { x: 140 });
    }, {});
    f.settle();
    expect(f.graph.getNode('absolute')!.components.transform).toMatchObject({
      x: 140,
      y: 40,
    });
    expect(
      f.localScene.getEffectiveNode('absolute')!.components.transform,
    ).toMatchObject({ x: 140, y: 70 });
    expect(f.graph.getNode('unrelated')!.components.transform.width).toBe(100);
    expect(
      f.localScene.getEffectiveNode('unrelated')!.components.transform.width,
    ).toBe(321.25);
    expect(f.doc.undo.undoStackLength).toBe(0);
    other.clear();
  } finally {
    await f.destroy();
  }
});
it('partial scale position does not acknowledge the untouched extent in the same axis', async () => {
  const f = await constraintSequenceFixture('scale');
  try {
    f.doc.ydoc.transact(() => {
      f.graph.updateComponent('parent', 'transform', { width: 240 });
      f.graph.updateComponent('absolute', 'transform', { x: 120 });
    }, {});
    f.settle();
    expect(f.graph.getNode('absolute')!.components.transform).toMatchObject({
      x: 120,
      width: 60,
    });
    expect(
      f.localScene.getEffectiveNode('absolute')!.components.transform,
    ).toMatchObject({ x: 120, width: 72 });
  } finally {
    await f.destroy();
  }
});
it('later independent child x preserves the still-pending scale extent', async () => {
  const f = await constraintSequenceFixture('scale');
  try {
    f.doc.ydoc.transact(() => {
      f.graph.updateComponent('parent', 'transform', { width: 240 });
      f.graph.updateComponent('absolute', 'transform', { x: 120 });
    }, {});
    await runWorkspaceAction(f.doc, 'Move absolute child', (mutation) =>
      mutation
        .scene(f.page.id)
        .updateComponent('absolute', 'transform', { x: 300 }),
    );
    f.settle();
    expect(f.graph.getNode('absolute')!.components.transform).toMatchObject({
      x: 300,
      width: 60,
    });
    expect(
      f.localScene.getEffectiveNode('absolute')!.components.transform,
    ).toMatchObject({ x: 300, width: 72 });
  } finally {
    await f.destroy();
  }
});
it('parent-only authored resize and Undo still derive uncommitted child fields', async () => {
  const f = await constraintSequenceFixture();
  try {
    await runWorkspaceAction(f.doc, 'Resize parent', (mutation) =>
      mutation
        .scene(f.page.id)
        .updateComponent('parent', 'transform', { width: 240, height: 180 }),
    );
    f.settle();
    expect(f.graph.getNode('absolute')!.components.transform).toMatchObject({
      x: 100,
      y: 40,
    });
    expect(
      f.localScene.getEffectiveNode('absolute')!.components.transform,
    ).toMatchObject({ x: 140, y: 70 });
    expect(f.doc.undo.undoStackLength).toBe(1);
    await f.doc.undo.undoAsync();
    f.settle();
    expect(
      f.localScene.getEffectiveNode('absolute')!.components.transform,
    ).toMatchObject({ x: 100, y: 40 });
    await f.doc.undo.redoAsync();
    f.settle();
    expect(
      f.localScene.getEffectiveNode('absolute')!.components.transform,
    ).toMatchObject({ x: 140, y: 70 });
  } finally {
    await f.destroy();
  }
});

it('received independent child x before projection retains its new basis and pending extent', async () => {
  const f = await constraintSequenceFixture('scale');
  try {
    f.doc.ydoc.transact(() => {
      f.graph.updateComponent('parent', 'transform', { width: 240 });
      f.graph.updateComponent('absolute', 'transform', { x: 120 });
    }, {});
    f.doc.ydoc.transact(
      () => f.graph.updateComponent('absolute', 'transform', { x: 300 }),
      {},
    );
    f.settle();
    expect(f.graph.getNode('absolute')!.components.transform).toMatchObject({
      x: 300,
      width: 60,
    });
    expect(
      f.localScene.getEffectiveNode('absolute')!.components.transform,
    ).toMatchObject({ x: 300, width: 72 });
  } finally {
    await f.destroy();
  }
});
it('deleting a joint-write child retires its baseline before the same ID is reused', async () => {
  const f = await constraintSequenceFixture();
  try {
    f.doc.ydoc.transact(() => {
      f.graph.updateComponent('parent', 'transform', {
        width: 240,
        height: 180,
      });
      f.graph.updateComponent('absolute', 'transform', { x: 140, y: 70 });
    }, {});
    f.doc.ydoc.transact(() => f.graph.removeNode('absolute'), {});
    f.settle();
    f.doc.ydoc.transact(
      () =>
        f.graph.addNode(
          {
            ...createNode('rect', {
              transform: { x: 100, y: 40, width: 60, height: 60 },
              constraints: { horizontal: 'max', vertical: 'max' },
              layoutChild: {
                ...DEFAULT_FLEX_ITEM_LAYOUT,
                participation: 'absolute',
              },
            }),
            id: 'absolute',
          },
          'parent',
        ),
      {},
    );
    f.settle();
    f.doc.ydoc.transact(
      () =>
        f.graph.updateComponent('parent', 'transform', {
          width: 280,
          height: 210,
        }),
      {},
    );
    f.settle();
    expect(f.graph.getNode('absolute')!.components.transform).toMatchObject({
      x: 100,
      y: 40,
    });
    expect(
      f.localScene.getEffectiveNode('absolute')!.components.transform,
    ).toMatchObject({ x: 140, y: 70 });
  } finally {
    await f.destroy();
  }
});
it('graph rebind retires pending joint baselines for reused public node IDs', async () => {
  const f = await constraintSequenceFixture();
  const next = createStandaloneSceneGraph();
  try {
    f.doc.ydoc.transact(() => {
      f.graph.updateComponent('parent', 'transform', {
        width: 240,
        height: 180,
      });
      f.graph.updateComponent('absolute', 'transform', { x: 140, y: 70 });
    }, {});
    next.addNode({
      ...createNode('frame', { transform: { width: 200, height: 150 } }),
      id: 'parent',
    });
    next.addNode(
      {
        ...createNode('rect', {
          transform: { x: 100, y: 40, width: 60, height: 60 },
          constraints: { horizontal: 'max', vertical: 'max' },
        }),
        id: 'absolute',
      },
      'parent',
    );
    Object.assign(f.state, { getGraph: () => next });
    f.localScene.rebind(next);
    f.markDirty('__all__');
    f.settle();
    next.updateComponent('parent', 'transform', { width: 240, height: 180 });
    f.markDirty('parent');
    f.settle();
    expect(next.getNode('absolute')!.components.transform).toMatchObject({
      x: 100,
      y: 40,
    });
    expect(
      f.localScene.getEffectiveNode('absolute')!.components.transform,
    ).toMatchObject({ x: 140, y: 70 });
  } finally {
    await f.destroy();
    next.destroy();
  }
});
