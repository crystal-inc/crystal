import { expect, it } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { createNode } from '@repo/engine/nodes';
import { LocalScene } from '@repo/engine/scene';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import {
  beginInteractionOps,
  drainInteractionOps,
  setInteractionCostRecording,
} from '@repo/renderer/interactions/interactionCost';
import { captureScenePresentation } from '@/features/agent/ui/scene-presentation/captureScenePresentation';
import { createPageCanvasSession } from '@/features/editor/core/workspace/createPageCanvasSession';
import {
  captureAgentCanvasGeometry,
  createAgentCanvasGeometrySource,
  readAgentCanvasGeometry,
} from '@/features/agent/ui/agentCanvasGeometry';

it('uses actual affine scene geometry and retains old immutable local geometry after delete', async () => {
  const doc = await WorkspaceTesting.open({
    workspaceId: 'animation-geometry',
  });
  const page = doc.getPages()[0]!;
  const parent = createNode('frame', {
    transform: { x: 0, y: 0, width: 200, height: 200, rotation: 90 },
  });
  page.sceneGraph.addNode(parent);
  const child = createNode('rect', {
    transform: { x: 100, y: 0, width: 10, height: 10 },
  });
  page.sceneGraph.addNode(child, parent.id);
  const view = createPageCanvasSession(
    doc,
    page,
    {
      viewId: 'test',
      paneId: 'main',
      resource: { kind: 'canvas', key: 'test' },
    },
    () => true,
  );
  const corners = readAgentCanvasGeometry(view.session, child.id)!;
  const expected = [
    { x: 200, y: 100 },
    { x: 200, y: 110 },
    { x: 190, y: 110 },
    { x: 190, y: 100 },
  ];
  expected.forEach((p, i) => {
    expect(corners[i]!.x).toBeCloseTo(p.x);
    expect(corners[i]!.y).toBeCloseTo(p.y);
  });
  const local = new LocalScene(page.sceneGraph);
  const owner = local.forOwner(Symbol('layout'));
  owner.overrideNode(child.id, { transform: { width: 30 } });
  const detach = view.session.attachRenderer(
    {
      id: 'test',
      beginReset: async () => {},
      endReset: () => {},
      resync: () => {},
      settleApplied: async () => true,
    },
    local,
  );
  const actual = readAgentCanvasGeometry(view.session, child.id);
  const before = captureAgentCanvasGeometry(view.session);
  page.sceneGraph.updateComponent(parent.id, 'transform', { x: 200 });
  page.sceneGraph.removeNode(child.id);
  owner.clear();
  expect(readAgentCanvasGeometry(view.session, child.id)).toBeNull();
  expect(before(child.id)).toEqual(actual);
  detach();
  view.close();
  await doc.destroy();
});

it('captures resolved cross-page variant geometry even after the source changes and the instance is removed', async () => {
  const doc = await WorkspaceTesting.open({
    workspaceId: 'animation-instance',
  });
  const page = doc.getPages()[0]!;
  const sources = doc.getPage(doc.addPage('Sources'))!;
  const set = createNode('frame', {
    componentSet: { defaultVariantId: 'variant', variantAxes: [] },
  });
  sources.sceneGraph.addNode({ ...set, id: 'set' });
  const variant = createNode('frame', {
    transform: { width: 240, height: 90 },
    componentVariant: { coordinates: {} },
  });
  sources.sceneGraph.addNode({ ...variant, id: 'variant' }, 'set');
  const instance = createNode('frame', {
    transform: { x: 500, y: 300, width: 100, height: 100 },
    instance: { componentSetId: 'set', variantId: 'variant' },
    instanceOverrides: { properties: [] },
  });
  page.sceneGraph.addNode({ ...instance, id: 'instance' });
  const view = createPageCanvasSession(
    doc,
    page,
    {
      viewId: 'test',
      paneId: 'main',
      resource: { kind: 'canvas', key: 'test' },
    },
    () => true,
  );
  const live = readAgentCanvasGeometry(view.session, 'instance');
  const captured = captureAgentCanvasGeometry(view.session);
  expect(live).toEqual([
    { x: 500, y: 300 },
    { x: 740, y: 300 },
    { x: 740, y: 390 },
    { x: 500, y: 390 },
  ]);
  expect(captured('instance')).toEqual(live);
  const local = new LocalScene(page.sceneGraph);
  const extra = createNode('rect');
  page.sceneGraph.addNode(extra);
  const detach = view.session.attachRenderer(
    {
      id: 'geometry-dependencies',
      beginReset: async () => {},
      endReset: () => {},
      resync: () => {},
      settleApplied: async () => true,
    },
    local,
  );
  const observed = createAgentCanvasGeometrySource(view.session);
  let updates = 0;
  let deferCanonical = false;
  const off = observed.subscribeInvalidation((origin, beginRead) => {
    updates++;
    if (origin !== 'canonical' || !deferCanonical) {
      beginRead();
      observed.read('instance');
    }
  });
  expect(observed.read('instance')).toEqual(live);
  local
    .forOwner(Symbol('drag'))
    .overrideNode(extra.id, { transform: { x: 15 } });
  expect(updates).toBe(1);
  page.sceneGraph.updateComponent(extra.id, 'transform', { y: 16 });
  expect(updates).toBe(2);
  deferCanonical = true;
  page.sceneGraph.updateComponent(extra.id, 'transform', { y: 17 });
  local
    .forOwner(Symbol('second drag'))
    .overrideNode(extra.id, { transform: { x: 25 } });
  expect(updates).toBe(4);
  off();
  detach();
  sources.sceneGraph.updateComponent('variant', 'transform', {
    width: 400,
    height: 140,
  });
  page.sceneGraph.removeNode('instance');
  sources.sceneGraph.removeNode('set');
  expect(captured('instance')).toEqual(live);
  view.close();
  await doc.destroy();
});

it('captures new frame backgrounds regardless of width and keeps root creation ordinary', async () => {
  const doc = await WorkspaceTesting.open({
    workspaceId: 'animation-sections',
  });
  const page = doc.getPages()[0]!;
  const parent = createNode('frame', {
    transform: { width: 400, height: 800 },
    children: {
      flexLayout: {
        ...DEFAULT_FLEX_LAYOUT,
        padding: { top: 0, bottom: 0, left: 20, right: 20 },
      },
    },
  });
  page.sceneGraph.addNode(parent);
  const existing = createNode('frame', {
    transform: { width: 400, height: 100 },
  });
  page.sceneGraph.addNode(existing, parent.id);
  const view = createPageCanvasSession(
    doc,
    page,
    {
      viewId: 'sections',
      paneId: 'main',
      resource: { kind: 'canvas', key: 'sections' },
    },
    () => true,
  );
  const classify = captureScenePresentation(view.session);
  const section = createNode('frame', {
    transform: { width: 360, height: 200 },
  });
  const narrow = createNode('frame', {
    transform: { width: 120, height: 200 },
  });
  const top = createNode('frame', { transform: { width: 400, height: 200 } });
  page.sceneGraph.addNode(section, parent.id);
  page.sceneGraph.addNode(narrow, parent.id);
  page.sceneGraph.addNode(top);
  const batch = classify([section.id, narrow.id, existing.id, top.id]);
  expect(batch.frames.map((frame) => frame.nodeId)).toEqual([
    section.id,
    narrow.id,
  ]);
  expect(
    batch.frames.every(
      (frame) => frame.fromHeight === 0 && frame.toHeight === 200,
    ),
  ).toBe(true);
  expect(new Set(batch.inserted.map((item) => item.nodeId))).toEqual(
    new Set([section.id, narrow.id, top.id]),
  );
  expect(classify([section.id, narrow.id, existing.id, top.id])).toEqual({
    frames: [],
    inserted: [],
  });
  view.close();
  await doc.destroy();
});

it('captures a growing frame inside a canvas Section and retargets late layout without repeating insertions', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: 'growth-in-section' });
  const page = doc.getPages()[0]!;
  const graph = page.sceneGraph;
  graph.addNode({ ...createNode('section'), id: 'canvas-section' });
  graph.addNode(
    {
      ...createNode('frame', { transform: { width: 400, height: 200 } }),
      id: 'landing',
    },
    'canvas-section',
  );
  graph.addNode(
    {
      ...createNode('frame', { transform: { width: 400, height: 200 } }),
      id: 'hero',
    },
    'landing',
  );
  const view = createPageCanvasSession(
    doc,
    page,
    {
      viewId: 'late',
      paneId: 'main',
      resource: { kind: 'canvas', key: 'late' },
    },
    () => true,
  );
  const local = new LocalScene(graph);
  const owner = local.forOwner(Symbol('layout'));
  const detach = view.session.attachRenderer(
    {
      id: 'late',
      beginReset: async () => {},
      endReset() {},
      resync() {},
      settleApplied: async () => true,
    },
    local,
  );
  const read = captureScenePresentation(view.session);
  graph.updateComponent('landing', 'transform', { height: 400 });
  graph.addNode(
    {
      ...createNode('frame', {
        transform: { y: 200, width: 400, height: 200 },
      }),
      id: 'next-section',
    },
    'landing',
  );
  graph.addNode({ ...createNode('rect'), id: 'new-content' }, 'next-section');
  const first = read(['landing', 'next-section', 'new-content']);
  expect(
    first.frames.map((frame) => [
      frame.nodeId,
      frame.fromHeight,
      frame.toHeight,
    ]),
  ).toEqual([
    ['landing', 200, 400],
    ['next-section', 0, 200],
  ]);
  expect(first.inserted.map((item) => item.nodeId)).toEqual(['new-content']);
  expect(first.frames.some((frame) => frame.nodeId === 'hero')).toBe(false);
  expect(read(['landing', 'next-section', 'new-content'])).toEqual({
    frames: [],
    inserted: [],
  });
  owner.overrideNode('landing', { transform: { height: 600 } });
  const settled = read(['landing', 'next-section', 'new-content']);
  expect(settled.frames.map((frame) => [frame.nodeId, frame.toHeight])).toEqual(
    [['landing', 600]],
  );
  expect(settled.inserted).toEqual([]);
  expect(graph.getNode('landing')!.components.transform.height).toBe(400);
  owner.clear();
  detach();
  view.close();
  await doc.destroy();
});

it('waits for a late height projection before consuming a new content insertion', async () => {
  const doc = await WorkspaceTesting.open({
    workspaceId: 'growth-late-height',
  });
  const page = doc.getPages()[0]!;
  const graph = page.sceneGraph;
  graph.addNode({
    ...createNode('frame', { transform: { width: 400, height: 200 } }),
    id: 'landing',
  });
  const view = createPageCanvasSession(
    doc,
    page,
    {
      viewId: 'late-height',
      paneId: 'main',
      resource: { kind: 'canvas', key: 'late-height' },
    },
    () => true,
  );
  const local = new LocalScene(graph);
  const owner = local.forOwner(Symbol('layout'));
  const detach = view.session.attachRenderer(
    {
      id: 'late-height',
      beginReset: async () => {},
      endReset() {},
      resync() {},
      settleApplied: async () => true,
    },
    local,
  );
  const read = captureScenePresentation(view.session);
  graph.addNode({ ...createNode('rect'), id: 'new-content' }, 'landing');
  expect(read(['new-content'])).toEqual({ frames: [], inserted: [] });
  owner.overrideNode('landing', { transform: { height: 400 } });
  const batch = read(['new-content']);
  expect(batch.frames.map((frame) => frame.nodeId)).toEqual(['landing']);
  expect(batch.inserted.map((item) => item.nodeId)).toEqual(['new-content']);
  owner.clear();
  detach();
  view.close();
  await doc.destroy();
});

it('collects generic inserted subtrees in layer order even when the containing frame does not grow', async () => {
  const doc = await WorkspaceTesting.open({
    workspaceId: 'generic-insert-blocks',
  });
  const page = doc.getPages()[0]!;
  const graph = page.sceneGraph;
  graph.addNode({
    ...createNode('frame', { transform: { width: 600, height: 800 } }),
    id: 'root',
  });
  graph.addNode({ ...createNode('rect'), id: 'existing' }, 'root');
  const view = createPageCanvasSession(
    doc,
    page,
    {
      viewId: 'blocks',
      paneId: 'main',
      resource: { kind: 'canvas', key: 'blocks' },
    },
    () => true,
  );
  const read = captureScenePresentation(view.session);
  graph.addNode({ ...createNode('group'), id: 'wrapper' }, 'root');
  graph.addNode({ ...createNode('rect'), id: 'first' }, 'wrapper');
  graph.addNode({ ...createNode('group'), id: 'second' }, 'wrapper');
  graph.addNode({ ...createNode('rect'), id: 'inside-second' }, 'second');
  graph.addNode({ ...createNode('ellipse'), id: 'third' }, 'wrapper');
  const batch = read(['third', 'inside-second', 'second', 'first', 'wrapper']);
  expect(batch.frames).toEqual([]);
  expect(batch.inserted.map((item) => item.nodeId)).toEqual([
    'first',
    'second',
    'third',
  ]);
  expect(
    batch.inserted.some(
      (item) => item.nodeId === 'existing' || item.nodeId === 'inside-second',
    ),
  ).toBe(false);
  expect(
    read(['third', 'inside-second', 'second', 'first', 'wrapper']).inserted,
  ).toEqual([]);
  view.close();
  await doc.destroy();
});

it('invalidates related local and committed transforms and retains broad invalidation for unknown dependencies', async () => {
  const doc = await WorkspaceTesting.open({
    workspaceId: 'drag-overlay-geometry',
  });
  const page = doc.getPages()[0]!;
  const graph = page.sceneGraph;
  const first = createNode('frame');
  const second = createNode('frame', {
    transform: { x: 200, y: 100, width: 500, height: 400 },
  });
  const dragged = createNode('rect');
  const targets = Array.from({ length: 20 }, () => createNode('rect'));
  graph.batchUpdate(() => {
    graph.addNode(first);
    graph.addNode(second);
    graph.addNode(dragged);
    for (const target of targets) graph.addNode(target, first.id);
  });
  const view = createPageCanvasSession(
    doc,
    page,
    {
      viewId: 'agent',
      paneId: 'main',
      resource: { kind: 'canvas', key: 'agent' },
    },
    () => true,
  );
  const local = new LocalScene(graph);
  const drag = local.forOwner(Symbol('pointer drag'));
  const detach = view.session.attachRenderer(
    {
      id: 'agent',
      beginReset: async () => {},
      endReset: () => {},
      resync: () => {},
      settleApplied: async () => true,
    },
    local,
  );
  const geometry = createAgentCanvasGeometrySource(view.session);
  let notifications = 0;
  let deferCanonical = false;
  let quad: ReturnType<typeof geometry.read> = null;
  const render = () => {
    notifications++;
    for (const target of targets) geometry.read(target.id);
    quad = geometry.read(targets[0]!.id);
  };
  const off = geometry.subscribeInvalidation((origin, beginRead) => {
    if (origin !== 'canonical' || !deferCanonical) {
      beginRead();
      render();
    }
  });
  try {
    setInteractionCostRecording(true);
    beginInteractionOps();
    render();
    expect(drainInteractionOps().effectiveSceneGraph).toBe(1);
    setInteractionCostRecording(false);
    for (let x = 1; x <= 16; x++)
      drag.overrideNode(dragged.id, { transform: { x } });
    expect(notifications).toBe(1);
    drag.overrideNode(first.id, { transform: { x: 82 } });
    expect(notifications).toBe(2);
    expect(quad).toEqual(readAgentCanvasGeometry(view.session, targets[0]!.id));
    deferCanonical = true;
    graph.updateComponent(first.id, 'transform', { y: 17 });
    const beforeDrag = quad;
    drag.overrideNode(first.id, { transform: { x: 98 } });
    expect(quad).not.toEqual(beforeDrag);
    expect(quad).toEqual(readAgentCanvasGeometry(view.session, targets[0]!.id));

    graph.moveNode(targets[0]!.id, second.id, 0);
    const beforeNewParentMove = quad;
    drag.overrideNode(second.id, { transform: { y: 170 } });
    expect(quad).not.toEqual(beforeNewParentMove);
    expect(quad).toEqual(readAgentCanvasGeometry(view.session, targets[0]!.id));
    deferCanonical = false;
    graph.moveNode(targets[0]!.id, first.id, 0);

    drag.reparent(targets[0]!.id, second.id);
    const beforeSecondMove = quad;
    drag.overrideNode(second.id, { transform: { y: 300 } });
    expect(quad).not.toEqual(beforeSecondMove);
    expect(quad).toEqual(readAgentCanvasGeometry(view.session, targets[0]!.id));
    const ghost = createNode('rect');
    expect(geometry.read(ghost.id)).toBeNull();
    const beforeGhost = notifications;
    drag.addGhost(ghost, null);
    expect(notifications).toBe(beforeGhost + 1);
    expect(geometry.read(ghost.id)).toEqual(
      readAgentCanvasGeometry(view.session, ghost.id),
    );
    const n = notifications;
    graph.updateComponent(dragged.id, 'transform', { y: 20 });
    expect(notifications).toBe(n);
    graph.updateComponent(first.id, 'transform', { x: 101 });
    expect(notifications).toBe(n + 1);
    graph.batchUpdate(() => {
      graph.updateComponent(dragged.id, 'transform', { x: 71 });
      graph.updateComponent(dragged.id, 'appearance', { visible: false });
    });
    expect(notifications).toBe(n + 2);
    geometry.read('missing-target');
    graph.updateComponent(dragged.id, 'transform', { x: 73 });
    expect(notifications).toBe(n + 3);
    const beforeDetach = quad;
    detach();
    expect(quad).not.toEqual(beforeDetach);
    expect(quad).toEqual(readAgentCanvasGeometry(view.session, targets[0]!.id));
  } finally {
    setInteractionCostRecording(false);
    off();
    const afterUnsubscribe = notifications;
    drag.overrideNode(first.id, { transform: { y: 10 } });
    expect(notifications).toBe(afterUnsubscribe);
    detach();
    view.close();
    await doc.destroy();
  }
});

it('keeps synchronous geometry refreshes scoped after a canonical change', async () => {
  const doc = await WorkspaceTesting.open({
    workspaceId: 'synchronous-overlay-geometry',
  });
  const page = doc.getPages()[0]!;
  const graph = page.sceneGraph;
  const target = createNode('frame');
  const unrelated = createNode('rect');
  graph.batchUpdate(() => {
    graph.addNode(target);
    graph.addNode(unrelated);
  });
  const view = createPageCanvasSession(
    doc,
    page,
    {
      viewId: 'import',
      paneId: 'main',
      resource: { kind: 'canvas', key: 'import' },
    },
    () => true,
  );
  const local = new LocalScene(graph);
  const drag = local.forOwner(Symbol('pointer drag'));
  const detach = view.session.attachRenderer(
    {
      id: 'import',
      beginReset: async () => {},
      endReset: () => {},
      resync: () => {},
      settleApplied: async () => true,
    },
    local,
  );
  const geometry = createAgentCanvasGeometrySource(view.session);
  let quad = geometry.read(target.id);
  let refreshes = 0;
  const off = geometry.subscribe(() => {
    refreshes++;
    quad = geometry.read(target.id);
  });
  try {
    graph.updateComponent(target.id, 'transform', { x: 20 });
    expect(quad?.[0].x).toBe(20);
    drag.overrideNode(unrelated.id, { transform: { x: 10 } });
    expect(refreshes).toBe(1);
    drag.overrideNode(target.id, { transform: { x: 30 } });
    expect(refreshes).toBe(2);
    expect(quad?.[0].x).toBe(30);
  } finally {
    off();
    detach();
    view.close();
    await doc.destroy();
  }
});

it('reads nothing, without throwing, while the canvas shows no page', async () => {
  const doc = await WorkspaceTesting.open({
    workspaceId: 'animation-detached',
  });
  const page = doc.getPages()[0]!;
  const frame = createNode('frame', {
    transform: { x: 0, y: 0, width: 100, height: 100 },
  });
  page.sceneGraph.addNode(frame);
  const view = createPageCanvasSession(
    doc,
    page,
    {
      viewId: 'detached',
      paneId: 'main',
      resource: { kind: 'canvas', key: 'detached' },
    },
    () => true,
  );
  const presentation = captureScenePresentation(view.session);
  const source = createAgentCanvasGeometrySource(view.session);
  // Releasing the view's attachment detaches its canvas scene.
  const detach = view.attach();
  detach();
  expect(view.session.binding.state.scene.getState().graph).toBeNull();
  try {
    expect(readAgentCanvasGeometry(view.session, frame.id)).toBeNull();
    expect(captureAgentCanvasGeometry(view.session)(frame.id)).toBeNull();
    expect(source.read(frame.id)).toBeNull();
    expect(presentation([frame.id])).toEqual({ frames: [], inserted: [] });
    expect(captureScenePresentation(view.session)([frame.id])).toEqual({
      frames: [],
      inserted: [],
    });
  } finally {
    view.close();
    await doc.destroy();
  }
});

it('answers a standing scene once and follows the page, its layout and a component on another page', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: 'corner-reuse' });
  const page = doc.getPages()[0]!;
  const sources = doc.getPage(doc.addPage('Sources'))!;
  sources.sceneGraph.addNode({
    ...createNode('frame', {
      componentSet: { defaultVariantId: 'variant', variantAxes: [] },
    }),
    id: 'set',
  });
  sources.sceneGraph.addNode(
    {
      ...createNode('frame', {
        transform: { width: 240, height: 90 },
        componentVariant: { coordinates: {} },
      }),
      id: 'variant',
    },
    'set',
  );
  page.sceneGraph.addNode({
    ...createNode('frame', {
      instance: { componentSetId: 'set', variantId: 'variant' },
      instanceOverrides: { properties: [] },
    }),
    id: 'instance',
  });
  const view = createPageCanvasSession(
    doc,
    page,
    {
      viewId: 'reuse',
      paneId: 'main',
      resource: { kind: 'canvas', key: 'reuse' },
    },
    () => true,
  );
  const local = new LocalScene(page.sceneGraph);
  const detach = view.session.attachRenderer(
    {
      id: 'reuse',
      beginReset: async () => {},
      endReset: () => {},
      resync: () => {},
      settleApplied: async () => true,
    },
    local,
  );
  const geometry = createAgentCanvasGeometrySource(view.session);
  const moves = [
    () => page.sceneGraph.updateComponent('instance', 'transform', { x: 40 }),
    () =>
      local
        .forOwner(Symbol('layout'))
        .overrideNode('instance', { transform: { y: 70 } }),
    () =>
      sources.sceneGraph.updateComponent('variant', 'transform', {
        width: 400,
      }),
    () => detach(),
  ];
  for (const move of moves) {
    const before = geometry.read('instance');
    expect(geometry.read('instance')).toBe(before);
    move();
    expect(geometry.read('instance')).not.toEqual(before);
    expect(geometry.read('instance')).toEqual(
      readAgentCanvasGeometry(view.session, 'instance'),
    );
  }
  view.close();
  await doc.destroy();
});

it.each([
  'a layer moved by a preview',
  'its parent moved by a preview',
  'a layer a preview adds',
  'a layer moved in the document',
  'a write opened while another is announced',
  'the page removed',
] as const)(
  'answers what the scene shows before, inside and after a write: %s',
  async (write) => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'open-write' });
    const page = doc.getPages()[0]!;
    doc.addPage('Other');
    const graph = page.sceneGraph;
    graph.addNode({
      ...createNode('frame', {
        transform: { x: 1, y: 2, width: 100, height: 100 },
      }),
      id: 'parent',
    });
    graph.addNode(
      {
        ...createNode('rect', {
          transform: { x: 3, y: 4, width: 10, height: 10 },
        }),
        id: 'child',
      },
      'parent',
    );
    const view = createPageCanvasSession(
      doc,
      page,
      {
        viewId: 'open-write',
        paneId: 'main',
        resource: { kind: 'canvas', key: 'open-write' },
      },
      () => true,
    );
    const local = new LocalScene(graph);
    const detach = view.session.attachRenderer(
      {
        id: 'open-write',
        beginReset: async () => {},
        endReset: () => {},
        resync: () => {},
        settleApplied: async () => true,
      },
      local,
    );
    const geometry = createAgentCanvasGeometrySource(view.session);
    const unsubscribe = geometry.subscribeInvalidation(() => {});
    const preview = local.forOwner(Symbol('preview'));
    const other = local.forOwner(Symbol('other'));
    const id = write === 'a layer a preview adds' ? 'added' : 'child';
    const answers: { source: unknown; scene: unknown }[] = [];
    const answer = () =>
      answers.push({
        source: geometry.read(id),
        scene: readAgentCanvasGeometry(view.session, id),
      });
    answer();
    switch (write) {
      case 'a layer moved by a preview':
        preview.batch(() => {
          preview.overrideNode('child', { transform: { x: 72 } });
          answer();
        });
        break;
      case 'its parent moved by a preview':
        preview.batch(() => {
          preview.overrideNode('parent', { transform: { x: 72 } });
          answer();
        });
        break;
      case 'a layer a preview adds':
        preview.batch(() => {
          preview.addGhost({ ...createNode('rect'), id }, null);
          answer();
        });
        break;
      case 'a layer moved in the document':
        graph.batchUpdate(() => {
          graph.updateComponent('child', 'transform', { x: 72 });
          answer();
        });
        break;
      case 'a write opened while another is announced': {
        const stop = local.subscribe(() => {
          stop();
          answer();
          preview.batch(() => {
            preview.overrideNode('child', { transform: { x: 93 } });
            answer();
          });
        });
        other.overrideNode('parent', { transform: { y: 8 } });
        break;
      }
      case 'the page removed':
        doc.removePage(page.id);
        break;
    }
    answer();
    expect(answers.map(({ source }) => source)).toEqual(
      answers.map(({ scene }) => scene),
    );
    expect(answers.at(-1)!.scene).not.toEqual(answers[0]!.scene);
    unsubscribe();
    detach();
    view.close();
    await doc.destroy();
  },
);
