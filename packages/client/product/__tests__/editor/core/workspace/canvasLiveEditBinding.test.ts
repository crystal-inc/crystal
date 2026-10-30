import { expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import {
  createTestNode,
  createStandaloneSceneGraph,
  createTestComponentIndex,
} from '@repo/engine/testing';
import { buildTextDocFragment, createInstanceNode } from '@repo/engine/nodes';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  DEFAULT_FLEX_LAYOUT,
} from '@repo/engine/layout';
import { createSetPropertyIntent } from '@repo/engine/operations';
import { LocalScene, nodeSceneTarget } from '@repo/engine/scene';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { DeltaSerializerV2 } from '@repo/renderer/render-core/delta/DeltaSerializerV2';
import {
  materializeSceneGeometry,
  SceneLiveEditSession,
  getActiveAuthoredEditProjection,
  type GesturePresence,
} from '@repo/renderer';
import { createPageCanvasSession } from '@/features/editor/core/workspace/createPageCanvasSession';
import { createCanvasLiveEditBinding } from '@/features/editor/core/workspace/canvasLiveEditBinding';
import { LocalPresenceProvider } from '@/features/editor/core/engine/localPresence';
import { WorldTransformCache } from '@repo/engine/geometry';
import { RemoteSceneProjection } from '../../../../../../renderer/src/core/RemoteSceneProjection';
import { visibleSceneRead } from '../../../../../../renderer/src/rendering/helpers/visibleSceneRead';

async function setup() {
  const doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
  const page = doc.getPages()[0]!;
  const graph = page.sceneGraph;
  graph.addNode({
    ...createTestNode('frame', {
      transform: { x: 300, y: 200, width: 210, height: 20, rotation: 0 },
      children: {
        clipContent: false,
        flexLayout: {
          ...DEFAULT_FLEX_LAYOUT,
          direction: 'horizontal',
          sizing: { horizontal: 'hug', vertical: 'hug' },
          distribution: { mode: 'packed', gap: 10 },
          padding: { top: 0, right: 0, bottom: 0, left: 0 },
        },
      },
    }),
    id: 'parent',
  });
  for (const [id, x] of [
    ['first', 0],
    ['second', 110],
  ] as const) {
    graph.addNode(
      {
        ...createTestNode('rect', {
          transform: { x, y: 0, width: 100, height: 20, rotation: 0 },
          layoutChild: {
            ...DEFAULT_FLEX_ITEM_LAYOUT,
            sizing: { horizontal: 'fixed', vertical: 'fixed' },
          },
        }),
        id,
      },
      'parent',
    );
  }
  materializeSceneGeometry(graph, ['parent']);
  const localScene = new LocalScene(graph);
  const canvas = createPageCanvasSession(
    doc,
    page,
    {
      viewId: 'property-preview',
      paneId: 'side',
      resource: { kind: 'canvas', key: doc.id },
    },
    () => true,
  );
  const metricsRead = vi.fn(() => null);
  const detach = canvas.session.attachRenderer(
    {
      id: 'property-preview',
      beginReset: async () => {},
      endReset() {},
      resync() {},
      settleApplied: async () => true,
    },
    localScene,
    { snapshot: () => null, metrics: metricsRead },
  );
  const binding = createCanvasLiveEditBinding(canvas.session, graph);
  const wire = new DeltaSerializerV2(graph, localScene, {
    pageId: page.id,
    components: doc.componentIndex,
  });
  wire.serializeBulk();
  doc.undo.stopCapturing();
  return {
    doc,
    graph,
    localScene,
    binding,
    wire,
    metricsRead,
    canvas: canvas.session,
    async dispose() {
      binding.dispose();
      wire.dispose();
      detach();
      canvas.close();
      await doc.destroy();
    },
  };
}

// IMPORTANT: exercise the mounted Properties binding, not a manually configured
// renderer session. Every geometric field must carry its layout consequences
// before release, through the same effective scene the wire renders.
it('previews property rotation, parent Hug size and sibling placement as one scene, then commits one Undo', async () => {
  const s = await setup();
  try {
    const canonical = Y.encodeStateAsUpdate(s.doc.ydoc);
    const history = s.doc.undo.undoStackLength;
    const owner = s.binding.begin();
    s.binding.write(
      'Rotation',
      [
        createSetPropertyIntent(
          nodeSceneTarget('first'),
          {
            kind: 'component-field',
            component: 'transform',
            path: ['rotation'],
          },
          90,
        ),
      ],
      owner,
    );
    expect(
      s.localScene.getEffectiveNode('first')?.components.transform,
    ).toMatchObject({
      x: -40,
      y: 40,
      width: 100,
      height: 20,
      rotation: 90,
    });
    expect(
      s.localScene.getEffectiveNode('parent')?.components.transform,
    ).toMatchObject({ width: 130, height: 100 });
    expect(
      s.localScene.getEffectiveNode('second')?.components.transform.x,
    ).toBe(30);
    expect(Y.encodeStateAsUpdate(s.doc.ydoc)).toEqual(canonical);
    expect(s.doc.undo.undoStackLength).toBe(history);
    s.wire.serializeIncremental();
    const preview = new Map(
      ['first', 'second', 'parent'].map((id) => {
        const local = s.localScene.getEffectiveNode(id)!.components.transform;
        expect(s.wire.projectedTransform(id) ?? local).toEqual(local);
        return [id, local] as const;
      }),
    );
    await s.binding.commit('Rotation', owner);
    expect(s.localScene.isEmpty()).toBe(true);
    expect(s.doc.undo.undoStackLength).toBe(history + 1);
    expect(s.graph.getNode('first')?.components.transform.rotation).toBe(90);
    s.wire.serializeIncremental();
    for (const [id, beforeRelease] of preview) {
      expect(
        s.wire.projectedTransform(id) ??
          s.graph.getNode(id)!.components.transform,
      ).toEqual(beforeRelease);
    }
    s.doc.undo.undo();
    expect(s.graph.getNode('first')?.components.transform.rotation).toBe(0);
  } finally {
    await s.dispose();
  }
});

it('previews fixed size consequences and cancels only its own source and geometry', async () => {
  const s = await setup();
  try {
    const privateOwner = s.localScene.forOwner(Symbol('private-preview'));
    privateOwner.overrideNode('second', { appearance: { opacity: 0.4 } });
    const canonical = Y.encodeStateAsUpdate(s.doc.ydoc);
    const owner = s.binding.begin();
    s.binding.write(
      'Width',
      [
        createSetPropertyIntent(
          nodeSceneTarget('first'),
          {
            kind: 'component-field',
            component: 'transform',
            path: ['width'],
          },
          150,
        ),
      ],
      owner,
    );
    expect(
      s.localScene.getEffectiveNode('first')?.components.transform.width,
    ).toBe(150);
    expect(
      s.localScene.getEffectiveNode('parent')?.components.transform.width,
    ).toBe(260);
    expect(
      s.localScene.getEffectiveNode('second')?.components.transform.x,
    ).toBe(160);
    s.binding.cancel(owner);
    expect(
      s.localScene.getEffectiveNode('first')?.components.transform.width,
    ).toBe(100);
    expect(
      s.localScene.getEffectiveNode('parent')?.components.transform.width,
    ).toBe(210);
    expect(
      s.localScene.getEffectiveNode('second')?.components.transform.x,
    ).toBe(110);
    expect(
      s.localScene.getEffectiveNode('second')?.components.appearance.opacity,
    ).toBe(0.4);
    expect(Y.encodeStateAsUpdate(s.doc.ydoc)).toEqual(canonical);
    privateOwner.clear();
    expect(s.localScene.isEmpty()).toBe(true);
  } finally {
    await s.dispose();
  }
});

it('keeps appearance-only scrubs independent of geometry and view text resources', async () => {
  const s = await setup();
  try {
    const owner = s.binding.begin();
    s.binding.write(
      'Opacity',
      [
        createSetPropertyIntent(
          nodeSceneTarget('first'),
          {
            kind: 'component-field',
            component: 'appearance',
            path: ['opacity'],
          },
          0.4,
        ),
      ],
      owner,
    );
    expect(
      s.localScene.getEffectiveNode('first')?.components.appearance.opacity,
    ).toBe(0.4);
    expect(
      s.localScene.getEffectiveNode('parent')?.components.transform.width,
    ).toBe(210);
    expect(s.metricsRead).not.toHaveBeenCalled();
    await s.binding.commit('Opacity', owner);
    expect(s.graph.getNode('first')?.components.appearance.opacity).toBe(0.4);
    expect(s.metricsRead).not.toHaveBeenCalled();
  } finally {
    await s.dispose();
  }
});

it('refreshes an active geometric preview when a canonical sibling changes without another scrub sample', async () => {
  const s = await setup();
  try {
    const owner = s.binding.begin();
    s.binding.write(
      'Rotation',
      [
        createSetPropertyIntent(
          nodeSceneTarget('first'),
          {
            kind: 'component-field',
            component: 'transform',
            path: ['rotation'],
          },
          90,
        ),
      ],
      owner,
    );
    s.metricsRead.mockClear();
    s.graph.addNode({ ...createTestNode('rect'), id: 'unrelated' });
    s.graph.updateComponent('unrelated', 'transform', { width: 200 });
    expect(s.metricsRead).not.toHaveBeenCalled();
    s.graph.updateComponent('second', 'transform', { width: 150 });
    expect(
      s.localScene.getEffectiveNode('second')?.components.transform.width,
    ).toBe(150);
    expect(
      s.localScene.getEffectiveNode('parent')?.components.transform,
    ).toMatchObject({ width: 180, height: 100 });
    s.wire.serializeIncremental();
    for (const id of ['first', 'second', 'parent']) {
      const local = s.localScene.getEffectiveNode(id)!.components.transform;
      expect(s.wire.projectedTransform(id) ?? local).toEqual(local);
    }
    s.binding.cancel(owner);
    expect(s.graph.getNode('first')?.components.transform.rotation).toBe(0);
    expect(s.graph.getNode('second')?.components.transform.width).toBe(150);
  } finally {
    await s.dispose();
  }
});

it('refreshes instance-derived geometry when its component source changes on another page', async () => {
  const s = await setup();
  try {
    const source = s.doc.getPage(s.doc.addPage('Components'))!.sceneGraph;
    source.addNode({
      ...createTestNode('frame', {
        componentSet: { defaultVariantId: 'variant', variantAxes: [] },
      }),
      id: 'set',
    });
    source.addNode(
      {
        ...createTestNode('frame', {
          componentVariant: { coordinates: {} },
          transform: { x: 0, y: 0, width: 100, height: 20, rotation: 0 },
        }),
        id: 'variant',
      },
      'set',
    );
    s.graph.removeNode('first');
    s.graph.addNode(
      {
        ...createInstanceNode({
          componentSetId: 'set',
          variantId: 'variant',
          transform: { x: 0, y: 0, width: 100, height: 20, rotation: 0 },
        }),
        id: 'first',
      },
      'parent',
    );
    const owner = s.binding.begin();
    s.binding.write(
      'Opacity',
      [
        createSetPropertyIntent(
          nodeSceneTarget('first'),
          {
            kind: 'component-field',
            component: 'appearance',
            path: ['opacity'],
          },
          0.4,
        ),
      ],
      owner,
    );
    const canonicalVersion = s.graph.getVersion();
    source.updateComponent('variant', 'transform', { height: 60 });
    expect(s.graph.getVersion()).toBe(canonicalVersion);
    expect(
      s.localScene.getEffectiveNode('parent')?.components.transform.height,
    ).toBe(60);
    expect(
      s.localScene.getEffectiveNode('first')?.components.instanceOverrides
        ?.properties,
    ).toMatchObject([{ value: { kind: 'value', value: 0.4 } }]);
    s.binding.cancel(owner);
    expect(s.localScene.isEmpty()).toBe(true);
  } finally {
    await s.dispose();
  }
});

it('updates a root pose without remeasuring the layout inside it', async () => {
  const s = await setup();
  try {
    const owner = s.binding.begin();
    s.binding.write(
      'Rotation',
      [
        createSetPropertyIntent(
          nodeSceneTarget('parent'),
          {
            kind: 'component-field',
            component: 'transform',
            path: ['rotation'],
          },
          90,
        ),
      ],
      owner,
    );
    expect(
      s.localScene.getEffectiveNode('parent')?.components.transform.rotation,
    ).toBe(90);
    expect(
      s.localScene.getEffectiveNode('first')?.components.transform,
    ).toMatchObject({ x: 0, y: 0, width: 100, height: 20 });
    expect(
      s.localScene.getEffectiveNode('second')?.components.transform.x,
    ).toBe(110);
    expect(s.metricsRead).not.toHaveBeenCalled();
    s.binding.cancel(owner);
  } finally {
    await s.dispose();
  }
});

it('releases its preview immediately when its target is removed', async () => {
  const s = await setup();
  try {
    const owner = s.binding.begin();
    s.binding.write(
      'Width',
      [
        createSetPropertyIntent(
          nodeSceneTarget('first'),
          {
            kind: 'component-field',
            component: 'transform',
            path: ['width'],
          },
          150,
        ),
      ],
      owner,
    );
    s.graph.removeNode('first');
    expect(s.localScene.isEmpty()).toBe(true);
    await s.binding.commit('Width', owner);
    expect(s.graph.getNode('first')).toBeUndefined();
  } finally {
    await s.dispose();
  }
});

it.each(['local-scene', 'presence'] as const)(
  'keeps evaluated %s geometry out of every authored publication',
  async (backend) => {
    const s = await setup();
    const presence = s.canvas.presence;
    const publishAuthored = presence.publishLocalAuthoredEdit;
    if (!publishAuthored)
      throw new Error('The workspace view must publish authored edits');
    const publish = vi.fn((frame: GesturePresence | null) =>
      publishAuthored.call(presence, frame),
    );
    presence.publishLocalAuthoredEdit = publish;
    const edit = new SceneLiveEditSession({
      state: s.canvas.state,
      preview:
        backend === 'presence'
          ? {
              kind: 'presence',
              presence: s.canvas.presence,
              gestureKind: 'local-transform',
            }
          : {
              kind: 'local-scene',
              scene: s.localScene.forOwner(Symbol('private-geometry')),
              presence: s.canvas.presence,
              publishAuthoredEdit: true,
            },
    });
    try {
      edit.begin();
      edit.preview([
        createSetPropertyIntent(
          nodeSceneTarget('first'),
          {
            kind: 'component-field',
            component: 'transform',
            path: ['rotation'],
          },
          90,
        ),
      ]);
      if (backend === 'presence') {
        expect(
          s.canvas.presence.getLocalPresence()?.overrides.get('parent')
            ?.transform,
        ).toMatchObject({ width: 130, height: 100 });
      } else {
        expect(
          s.localScene.getEffectiveNode('parent')?.components.transform,
        ).toMatchObject({ width: 130, height: 100 });
      }
      expect(
        getActiveAuthoredEditProjection(s.canvas.presence)?.overrides.get(
          'parent',
        )?.transform,
      ).toMatchObject({ width: 130, height: 100 });
      const frames = publish.mock.calls
        .map(([frame]) => frame)
        .filter((frame) => frame !== null)
        .filter((frame) => frame.overrides.size > 0);
      expect(frames.length).toBeGreaterThan(0);
      for (const frame of frames) {
        expect([...frame.overrides.keys()]).toEqual(['first']);
        expect(frame.overrides.get('first')?.transform).toMatchObject({
          rotation: 90,
          x: 0,
          y: 0,
        });
      }
    } finally {
      edit.cancel();
      presence.publishLocalAuthoredEdit = publishAuthored;
      await s.dispose();
    }
  },
);

it('keeps a geometric source preview usable when text exceeds synchronous measurement admission', async () => {
  const s = await setup();
  try {
    const text = createTestNode('text', {
      transform: { x: 0, y: 0, width: 100, height: 20, rotation: 0 },
    });
    if (!text.components.text)
      throw new Error('The text factory must supply text defaults');
    text.components.text = {
      ...text.components.text,
      doc: buildTextDocFragment([
        { runs: [{ text: 'x'.repeat(5000), marks: [] }] },
      ]),
      autoResize: 'auto-height',
    };
    text.id = 'long-text';
    s.graph.addNode(text);
    const detach = s.canvas.attachRenderer(
      {
        id: 'text-preview',
        beginReset: async () => {},
        endReset() {},
        resync() {},
        settleApplied: async () => true,
      },
      s.localScene,
      {
        snapshot: () => null,
        metrics: () => ({
          internFont: () => 0,
          measureText: (request) => ({
            revision: request.revision,
            logicalSize: { width: 100, height: 20 },
            firstLine: { blockSize: 20, baselineFromTop: 15 },
          }),
        }),
      },
    );
    const canonical = Y.encodeStateAsUpdate(s.doc.ydoc);
    const owner = s.binding.begin();
    expect(() =>
      s.binding.write(
        'Width',
        [
          createSetPropertyIntent(
            nodeSceneTarget(text.id),
            {
              kind: 'component-field',
              component: 'transform',
              path: ['width'],
            },
            400,
          ),
        ],
        owner,
      ),
    ).not.toThrow();
    expect(
      s.localScene.getEffectiveNode(text.id)?.components.transform,
    ).toMatchObject({ width: 400, height: 20 });
    expect(Y.encodeStateAsUpdate(s.doc.ydoc)).toEqual(canonical);
    s.binding.cancel(owner);
    detach();
  } finally {
    await s.dispose();
  }
});

it('gives a receiving peer the same body and chrome geometry from the actual source-only property frame', async () => {
  const s = await setup();
  const receiverGraph = createStandaloneSceneGraph();
  for (const node of s.graph.getAllNodes().values())
    receiverGraph.addNode(node, node.parentId);
  const receiverScene = new LocalScene(receiverGraph);
  const pageId = s.canvas.state.getActivePageId();
  const components = createTestComponentIndex(receiverGraph, pageId);
  const receiverWire = new DeltaSerializerV2(receiverGraph, receiverScene, {
    pageId,
    components,
  });
  receiverWire.serializeBulk();
  const frames: GesturePresence[] = [];
  const publish = s.canvas.presence.publishLocalAuthoredEdit;
  if (!publish) throw new Error('Workspace authored publication is required');
  s.canvas.presence.publishLocalAuthoredEdit = (frame) => {
    if (frame && frame.overrides.size > 0) frames.push(frame);
    publish.call(s.canvas.presence, frame);
  };
  let remote: RemoteSceneProjection | undefined;
  const world = new WorldTransformCache();
  try {
    const owner = s.binding.begin();
    s.binding.write(
      'Rotation',
      [
        createSetPropertyIntent(
          nodeSceneTarget('first'),
          {
            kind: 'component-field',
            component: 'transform',
            path: ['rotation'],
          },
          90,
        ),
      ],
      owner,
    );
    const frame = frames.at(-1);
    if (!frame) throw new Error('The property binding must publish its source');
    expect([...frame.overrides.keys()]).toEqual(['first']);
    class ReceivingPresence extends LocalPresenceProvider {
      active = true;
      publishLocalAuthoredEdit = vi.fn();
      publishLocalScenePreview = vi.fn();
      getRemoteCollaborators() {
        return this.active
          ? [
              {
                id: 'peer',
                connectionId: 'peer',
                viewId: 'peer',
                userId: 'peer',
                name: 'Peer',
                color: 0,
                pageId,
                cursor: null,
                selectedNodeIds: ['first'],
                gesture: frame,
              },
            ]
          : [];
      }
    }
    const presence = new ReceivingPresence();
    const state = {
      getGraph: () => receiverGraph,
      getActivePageId: () => pageId,
      getComponentIndex: () => components,
      subscribe: () => () => {},
    };
    const canonicalVersion = receiverGraph.getVersion();
    remote = new RemoteSceneProjection(
      state,
      presence,
      receiverScene,
      () => {},
    );
    receiverWire.serializeIncremental();
    const visible = visibleSceneRead({
      state,
      presence,
      localScene: receiverScene,
      worldTransformCache: world,
    });
    for (const id of ['first', 'second', 'parent']) {
      const local = visible.graph.getNode(id)!.components.transform;
      const body = receiverWire.projectedTransform(id) ?? local;
      expect.soft(local).toEqual(body);
      expect
        .soft(local)
        .toEqual(s.localScene.getEffectiveNode(id)!.components.transform);
    }

    const localEdit = new SceneLiveEditSession({
      state: {
        ...state,
        isEditable: () => true,
        commitEditIntents: async () => {},
      },
      preview: {
        kind: 'local-scene',
        scene: receiverScene.forOwner(Symbol('local-priority')),
      },
    });
    localEdit.begin();
    localEdit.preview([
      createSetPropertyIntent(
        nodeSceneTarget('first'),
        {
          kind: 'component-field',
          component: 'transform',
          path: ['rotation'],
        },
        15,
      ),
    ]);
    expect(
      receiverScene.getEffectiveNode('first')?.components.transform.rotation,
    ).toBe(15);
    localEdit.cancel();
    expect(
      receiverScene.getEffectiveNode('first')?.components.transform.rotation,
    ).toBe(90);
    presence.active = false;
    remote.update();
    expect(receiverScene.isEmpty()).toBe(true);
    expect(receiverGraph.getVersion()).toBe(canonicalVersion);
    expect(presence.publishLocalAuthoredEdit).not.toHaveBeenCalled();
    expect(presence.publishLocalScenePreview).not.toHaveBeenCalled();
  } finally {
    remote?.dispose();
    receiverWire.dispose();
    world.dispose();
    receiverGraph.destroy();
    s.canvas.presence.publishLocalAuthoredEdit = publish;
    await s.dispose();
  }
});
