import { canonicalTransformWriteFacts } from '../../src/systems/sceneGeometry/causalGeometry';
import type {
  PresenceProvider,
  AuthoredScenePreview,
} from '../../src/core/PresenceProvider';
import { describe, expect, it, vi } from 'vitest';
import { createNode, createInstanceNode } from '@repo/engine/nodes';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  DEFAULT_FLEX_LAYOUT,
  type FlexLayout,
} from '@repo/engine/layout';
import {
  LocalScene,
  componentLayerId,
  type ComponentIndexReader,
} from '@repo/engine/scene';
import {
  createStandaloneSceneGraph,
  createTestComponentIndex,
  createTestSceneGraphsByPage,
} from '@repo/engine/testing';
import { testCanvasStateProvider } from '../interactions/_testCanvasStateProvider';
import type { CanvasStateProvider } from '../../src/types';
import {
  LayoutLiveEditSession,
  materializeSceneGeometry,
} from '../../src/systems/SceneGeometryProjection';
import {
  createSetPropertyIntent,
  type LayoutEditIntent,
} from '@repo/engine/operations';

const EMPTY_COMPONENT_INDEX: ComponentIndexReader = {
  resolveComponentSet: () => undefined,
  getComponentSet: () => undefined,
  getVariant: () => undefined,
  getVariantLayer: () => undefined,
  getInstances: () => [],
};

const CURRENT_LAYOUT: FlexLayout = {
  ...DEFAULT_FLEX_LAYOUT,
  sizing: { horizontal: 'fixed', vertical: 'fixed' },
  distribution: { mode: 'packed', gap: 8 },
  padding: { top: 0, right: 0, bottom: 0, left: 0 },
};

function setLayoutGap(nodeId: string, value: number) {
  return createSetPropertyIntent(
    { kind: 'node', nodeId },
    {
      kind: 'component-field',
      component: 'children',
      path: ['flexLayout'],
    },
    { ...CURRENT_LAYOUT, distribution: { mode: 'packed', gap: value } },
  );
}

function setup() {
  const graph = createStandaloneSceneGraph();
  const frame = createNode('frame', {
    transform: { x: 0, y: 0, width: 100, height: 40, rotation: 0 },
    children: {
      clipContent: false,
      flexLayout: CURRENT_LAYOUT,
    },
  });
  graph.addNode(frame);
  const first = createNode('rect', {
    transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
  });
  const second = createNode('rect', {
    transform: { x: 18, y: 0, width: 10, height: 10, rotation: 0 },
  });
  graph.addNode(first, frame.id);
  graph.addNode(second, frame.id);
  const localScene = new LocalScene(graph);
  const listeners = new Set<() => void>();
  const commit = vi.fn(
    async (_label: string, action: (scene: typeof graph) => void) =>
      action(graph),
  );
  const state = {
    getGraph: () => graph,
    getActivePageId: () => 'page',
    getComponentIndex: () => EMPTY_COMPONENT_INDEX,
    commit,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  } as unknown as CanvasStateProvider;
  const notify = () => listeners.forEach((listener) => listener());
  return { graph, frame, first, second, localScene, state, commit, notify };
}

describe('LayoutLiveEditSession', () => {
  it('keeps a Fill path contour aligned through materialization, preview, cancellation and commit', async () => {
    const { graph, frame, localScene, state } = setup();
    for (const id of graph.getChildIds(frame.id)) graph.removeNode(id);
    const path = createNode('path', {
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
      layoutChild: {
        ...DEFAULT_FLEX_ITEM_LAYOUT,
        sizing: { horizontal: 'fill', vertical: 'fill' },
      },
      path: {
        fillRule: 'nonzero',
        subPaths: [
          {
            closed: false,
            vertices: [
              {
                x: 0,
                y: 0,
                handleIn: null,
                handleOut: null,
                vertexType: 'straight',
              },
              {
                x: 10,
                y: 10,
                handleIn: null,
                handleOut: null,
                vertexType: 'straight',
              },
            ],
          },
        ],
      },
    });
    graph.addNode(path, frame.id);
    materializeSceneGeometry(graph, [frame.id]);
    expect(graph.getNode(path.id)?.components.transform).toMatchObject({
      width: 100,
      height: 40,
    });
    expect(
      graph.getNode(path.id)?.components.path?.subPaths[0]?.vertices[1],
    ).toMatchObject({ x: 100, y: 40 });
    // Settled layout is idempotent; it must not scale baked coordinates twice.
    materializeSceneGeometry(graph, [frame.id]);
    expect(
      graph.getNode(path.id)?.components.path?.subPaths[0]?.vertices[1],
    ).toMatchObject({ x: 100, y: 40 });
    const session = new LayoutLiveEditSession({ state, localScene });
    const width = createSetPropertyIntent(
      { kind: 'node', nodeId: frame.id },
      { kind: 'component-field', component: 'transform', path: ['width'] },
      200,
    );
    session.begin();
    session.preview([width]);
    expect(
      localScene.getEffectiveNode(path.id)?.components.path?.subPaths[0]
        ?.vertices[1],
    ).toMatchObject({ x: 200, y: 40 });
    expect(
      graph.getNode(path.id)?.components.path?.subPaths[0]?.vertices[1],
    ).toMatchObject({ x: 100, y: 40 });
    session.cancel();
    expect(
      localScene.getEffectiveNode(path.id)?.components.path?.subPaths[0]
        ?.vertices[1],
    ).toMatchObject({ x: 100, y: 40 });
    const committedSession = new LayoutLiveEditSession({ state, localScene });
    committedSession.begin();
    committedSession.preview([width]);
    await committedSession.commit('Resize Auto Layout');
    expect(graph.getNode(path.id)?.components.transform.width).toBe(200);
    expect(
      graph.getNode(path.id)?.components.path?.subPaths[0]?.vertices[1],
    ).toMatchObject({ x: 200, y: 40 });
    graph.destroy();
  });

  it('materializes nothing when a commit names no surviving node', () => {
    // Deleting a page root leaves no ancestor to reflow. Unsettled geometry
    // elsewhere on the page (this hugging frame) is not the commit's to write.
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 999, height: 999, rotation: 0 },
      children: {
        clipContent: false,
        flexLayout: {
          ...DEFAULT_FLEX_LAYOUT,
          sizing: { horizontal: 'hug', vertical: 'hug' },
        },
      },
    });
    graph.addNode(frame);
    graph.addNode(
      createNode('rect', {
        transform: { x: 0, y: 0, width: 50, height: 30, rotation: 0 },
      }),
      frame.id,
    );
    const version = graph.getVersion();
    const roots = vi.spyOn(graph, 'getRootIds');

    const result = materializeSceneGeometry(graph, []);

    expect(result).toMatchObject({ passes: 0, diagnostics: [] });
    expect(result.patches.size).toBe(0);
    expect(roots).not.toHaveBeenCalled();
    expect(graph.getVersion()).toBe(version);
    expect(graph.getNode(frame.id)?.components.transform.width).toBe(999);
  });

  it('reflows a reactivated hidden Fill child without mutating its authored sizing', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 200, height: 100, rotation: 0 },
      children: {
        clipContent: false,
        flexLayout: {
          ...DEFAULT_FLEX_LAYOUT,
          sizing: { horizontal: 'hug', vertical: 'hug' },
        },
      },
    });
    const child = createNode('rect', {
      transform: { x: 0, y: 0, width: 50, height: 30, rotation: 0 },
      appearance: { visible: false },
      layoutChild: {
        ...DEFAULT_FLEX_ITEM_LAYOUT,
        sizing: { horizontal: 'fill', vertical: 'fixed' },
      },
    });
    graph.addNode(frame);
    graph.addNode(child, frame.id);

    materializeSceneGeometry(graph, [frame.id]);
    graph.updateComponent(child.id, 'appearance', { visible: true });
    const result = materializeSceneGeometry(graph, [child.id]);

    expect(result.diagnostics).toEqual([]);
    expect(graph.getNode(frame.id)?.components.transform.width).toBe(200);
    expect(graph.getNode(child.id)?.components.transform).toMatchObject({
      x: 10,
      width: 180,
    });
    expect(
      graph.getNode(child.id)?.components.layoutChild?.sizing.horizontal,
    ).toBe('fill');
    expect(
      graph.getNode(frame.id)?.components.children?.flexLayout?.sizing
        .horizontal,
    ).toBe('hug');
  });

  it('projects a gap without canonical writes, then commits the latest plan once', async () => {
    const { graph, frame, first, second, localScene, state, commit, notify } =
      setup();
    const session = new LayoutLiveEditSession({
      state,
      localScene,
      owner: Symbol('layout'),
    });
    session.begin();
    notify();
    session.preview([setLayoutGap(frame.id, 8)]);
    expect(localScene.getEffectiveNode(second.id)?.components.transform.x).toBe(
      18,
    );
    notify();

    session.preview([setLayoutGap(frame.id, 20)]);
    expect(
      graph.getNode(frame.id)?.components.children?.flexLayout?.distribution
        .gap,
    ).toBe(8);
    expect(graph.getNode(second.id)?.components.transform.x).toBe(18);
    expect(
      localScene.getEffectiveNode(frame.id)?.components.children?.flexLayout
        ?.distribution.gap,
    ).toBe(20);
    expect(localScene.getEffectiveNode(second.id)?.components.transform.x).toBe(
      30,
    );

    graph.updateComponent(frame.id, 'children', { clipContent: true });
    notify();
    const preview = localScene.getEffectiveNode(frame.id)?.components.children;
    expect(preview?.flexLayout?.distribution.gap).toBe(20);
    expect(preview?.clipContent).toBe(true);
    expect(localScene.getEffectiveNode(first.id)?.components.transform.y).toBe(
      0,
    );
    expect(localScene.getEffectiveNode(second.id)?.components.transform.x).toBe(
      30,
    );

    await session.commit('Edit gap');

    expect(commit).toHaveBeenCalledOnce();
    const committed = graph.getNode(frame.id)?.components.children;
    expect(committed?.flexLayout?.distribution.gap).toBe(20);
    expect(committed?.clipContent).toBe(true);
    expect(graph.getNode(second.id)?.components.transform.x).toBe(30);
    expect(localScene.isEmpty()).toBe(true);
  });

  it('commits an optional layout-child field deletion with its geometry plan', async () => {
    const { graph, first, localScene, state, commit } = setup();
    graph.updateComponent(first.id, 'layoutChild', {
      ...DEFAULT_FLEX_ITEM_LAYOUT,
      bounds: { horizontal: { max: 20 }, vertical: {} },
    });
    const session = new LayoutLiveEditSession({ state, localScene });
    session.begin();
    session.preview([
      createSetPropertyIntent(
        { kind: 'node', nodeId: first.id },
        {
          kind: 'component-field',
          component: 'layoutChild',
          path: ['bounds'],
        },
        { horizontal: {}, vertical: {} },
      ),
    ]);

    expect(
      localScene.getEffectiveNode(first.id)?.components.layoutChild?.bounds
        .horizontal.max,
    ).toBeUndefined();
    await session.commit('Clear max width');

    expect(commit).toHaveBeenCalledTimes(1);
    expect(
      graph.getNode(first.id)?.components.layoutChild?.bounds.horizontal.max,
    ).toBeUndefined();
  });

  it('does not retain an invalid preview and clears a later valid preview on cancel', () => {
    const { graph, frame, first, second, localScene, state, commit } = setup();
    const session = new LayoutLiveEditSession({
      state,
      localScene,
      owner: Symbol('layout'),
    });
    session.begin();

    expect(() => session.preview([setLayoutGap(first.id, 20)])).toThrow(
      'Edit intent rejected: unsupported',
    );
    expect(localScene.isEmpty()).toBe(true);
    session.preview([setLayoutGap(frame.id, 20)]);
    expect(localScene.getEffectiveNode(second.id)?.components.transform.x).toBe(
      30,
    );
    expect(graph.getNode(second.id)?.components.transform.x).toBe(18);
    expect(
      localScene.getEffectiveNode(frame.id)?.components.children?.flexLayout
        ?.distribution.gap,
    ).toBe(20);

    session.cancel();

    expect(localScene.isEmpty()).toBe(true);
    expect(localScene.getEffectiveNode(second.id)?.components.transform.x).toBe(
      18,
    );
    expect(commit).not.toHaveBeenCalled();
  });

  it('cancels without an empty commit when every edited target is deleted', async () => {
    const { graph, frame, localScene, state, commit, notify } = setup();
    const session = new LayoutLiveEditSession({
      state,
      localScene,
      owner: Symbol('layout'),
    });
    session.begin();
    session.preview([setLayoutGap(frame.id, 20)]);

    graph.removeNode(frame.id);
    notify();
    await session.commit('Edit gap');

    expect(localScene.isEmpty()).toBe(true);
    expect(commit).not.toHaveBeenCalled();
  });

  it('previews the complete geometry pipeline for a fill group', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 300, height: 100, rotation: 0 },
      children: {
        clipContent: false,
        flexLayout: {
          ...CURRENT_LAYOUT,
          distribution: { mode: 'packed', gap: 0 },
        },
      },
    });
    const group = createNode('group', {
      transform: { x: 0, y: 0, width: 100, height: 40, rotation: 0 },
      layoutChild: {
        ...DEFAULT_FLEX_ITEM_LAYOUT,
        sizing: { horizontal: 'fill', vertical: 'fixed' },
      },
    });
    const first = createNode('rect', {
      transform: { x: 0, y: 0, width: 40, height: 40, rotation: 0 },
    });
    const second = createNode('rect', {
      transform: { x: 60, y: 0, width: 40, height: 40, rotation: 0 },
    });
    graph.addNode(frame);
    graph.addNode(group, frame.id);
    graph.addNode(first, group.id);
    graph.addNode(second, group.id);
    const localScene = new LocalScene(graph);
    const state = {
      getGraph: () => graph,
      getActivePageId: () => 'page',
      getComponentIndex: () => EMPTY_COMPONENT_INDEX,
      commit: vi.fn(),
      subscribe: () => () => {},
    } as unknown as CanvasStateProvider;
    const session = new LayoutLiveEditSession({ state, localScene });
    session.begin();

    session.preview([
      createSetPropertyIntent(
        { kind: 'node', nodeId: frame.id },
        {
          kind: 'component-field',
          component: 'children',
          path: ['flexLayout'],
        },
        {
          ...CURRENT_LAYOUT,
          distribution: { mode: 'packed', gap: 0 },
          padding: { top: 0, right: 50, bottom: 0, left: 50 },
        },
      ),
    ]);

    expect(
      localScene.getEffectiveNode(group.id)?.components.transform.width,
    ).toBe(200);
    expect(
      localScene.getEffectiveNode(first.id)?.components.transform.width,
    ).toBe(80);
    expect(
      localScene.getEffectiveNode(second.id)?.components.transform,
    ).toMatchObject({ x: 120, width: 80 });
    expect(graph.getNode(first.id)?.components.transform.width).toBe(40);
    session.cancel();
  });

  it('lets a frame inside a fill group place its own layers when the group scales', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 300, height: 100, rotation: 0 },
      children: {
        clipContent: false,
        flexLayout: {
          ...CURRENT_LAYOUT,
          distribution: { mode: 'packed', gap: 0 },
        },
      },
    });
    const group = createNode('group', {
      transform: { x: 0, y: 0, width: 100, height: 40, rotation: 0 },
      layoutChild: {
        ...DEFAULT_FLEX_ITEM_LAYOUT,
        sizing: { horizontal: 'fill', vertical: 'fixed' },
      },
    });
    const first = createNode('rect', {
      transform: { x: 0, y: 0, width: 40, height: 40, rotation: 0 },
    });
    const nested = createNode('frame', {
      transform: { x: 60, y: 0, width: 40, height: 40, rotation: 0 },
    });
    const pinned = createNode('rect', {
      transform: { x: 5, y: 5, width: 10, height: 10, rotation: 0 },
    });
    const scaled = createNode('rect', {
      transform: { x: 20, y: 5, width: 10, height: 10, rotation: 0 },
      constraints: { horizontal: 'scale', vertical: 'min' },
    });
    graph.addNode(frame);
    graph.addNode(group, frame.id);
    graph.addNode(first, group.id);
    graph.addNode(nested, group.id);
    graph.addNode(pinned, nested.id);
    graph.addNode(scaled, nested.id);
    const localScene = new LocalScene(graph);
    const state = {
      getGraph: () => graph,
      getActivePageId: () => 'page',
      getComponentIndex: () => EMPTY_COMPONENT_INDEX,
      commit: vi.fn(),
      subscribe: () => () => {},
    } as unknown as CanvasStateProvider;
    const session = new LayoutLiveEditSession({ state, localScene });
    session.begin();

    session.preview([
      createSetPropertyIntent(
        { kind: 'node', nodeId: frame.id },
        {
          kind: 'component-field',
          component: 'children',
          path: ['flexLayout'],
        },
        {
          ...CURRENT_LAYOUT,
          distribution: { mode: 'packed', gap: 0 },
          padding: { top: 0, right: 50, bottom: 0, left: 50 },
        },
      ),
    ]);

    const box = (id: string) => {
      const { x, y, width, height } =
        localScene.getEffectiveNode(id)!.components.transform;
      return { x, y, width, height };
    };
    // The group doubles in width; the nested frame scales with it.
    expect(box(nested.id)).toEqual({ x: 120, y: 0, width: 80, height: 40 });
    // Inside it, the frame's own constraints decide, once.
    expect(box(pinned.id)).toEqual({ x: 5, y: 5, width: 10, height: 10 });
    expect(box(scaled.id)).toEqual({ x: 40, y: 5, width: 20, height: 10 });
    session.cancel();
  });

  it('reflows wrapped siblings when a fill child becomes absolute', async () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 160, height: 160, rotation: 0 },
      children: {
        clipContent: false,
        flexLayout: {
          ...CURRENT_LAYOUT,
          wrap: true,
          distribution: { mode: 'packed', gap: 10 },
          padding: { top: 10, right: 10, bottom: 10, left: 10 },
        },
      },
    });
    graph.addNode(frame);
    const widths = [60, 60, 60, 60] as const;
    const children = widths.map((width, index) => {
      const child = createNode('rect', {
        transform: {
          x: index % 2 === 0 ? 10 : 80,
          y: index < 2 ? 10 : 80,
          width,
          height: 60,
          rotation: 0,
        },
        layoutChild: {
          ...DEFAULT_FLEX_ITEM_LAYOUT,
          sizing: { horizontal: 'fixed', vertical: 'fixed' },
        },
      });
      graph.addNode(child, frame.id);
      return child;
    });
    const localScene = new LocalScene(graph);
    const state = {
      getGraph: () => graph,
      getActivePageId: () => 'page',
      getComponentIndex: () => EMPTY_COMPONENT_INDEX,
      commit: vi.fn(
        async (_label: string, action: (scene: typeof graph) => void) =>
          action(graph),
      ),
      subscribe: () => () => {},
    } as unknown as CanvasStateProvider;
    const commitIntents = async (intents: readonly LayoutEditIntent[]) => {
      const edit = new LayoutLiveEditSession({ state, localScene });
      edit.begin();
      edit.preview(intents);
      await edit.commit('Edit layout child');
    };
    for (const child of children) {
      await commitIntents([
        createSetPropertyIntent(
          { kind: 'node', nodeId: child.id },
          {
            kind: 'component-field',
            component: 'layoutChild',
            path: ['sizing'],
          },
          { horizontal: 'fill', vertical: 'fixed' },
        ),
      ]);
    }
    await commitIntents([
      createSetPropertyIntent(
        { kind: 'node', nodeId: children[0]!.id },
        {
          kind: 'component-field',
          component: 'layoutChild',
          path: ['bounds'],
        },
        { horizontal: { max: 62 }, vertical: {} },
      ),
    ]);
    graph.updateComponent(children[1]!.id, 'appearance', { opacity: 0 });
    await commitIntents([
      createSetPropertyIntent(
        { kind: 'node', nodeId: children[1]!.id },
        {
          kind: 'component-field',
          component: 'layoutChild',
          path: ['participation'],
        },
        'absolute',
      ),
      createSetPropertyIntent(
        { kind: 'node', nodeId: children[1]!.id },
        {
          kind: 'component-field',
          component: 'layoutChild',
          path: ['sizing'],
        },
        { horizontal: 'fixed', vertical: 'fixed' },
      ),
    ]);

    expect(
      graph.getNode(children[1]!.id)?.components.layoutChild?.participation,
    ).toBe('absolute');
    expect(graph.getNode(children[2]!.id)?.components.transform.y).toBe(10);
  });
  it.each([
    [undefined, 20, 30],
    ['replace' as const, 8, 18],
  ])(
    'keeps default panel accumulation and supports complete preview replacement (%s)',
    async (previewMode, expectedGap, expectedChildX) => {
      const { graph, frame, second, localScene, state } = setup();
      const session = new LayoutLiveEditSession({
        state,
        localScene,
        previewMode,
      });
      session.begin();
      session.preview([setLayoutGap(frame.id, 20)]);
      session.preview([
        createSetPropertyIntent(
          { kind: 'node', nodeId: frame.id },
          {
            kind: 'component-field',
            component: 'children',
            path: ['flexLayout', 'padding', 'top'],
          },
          4,
        ),
      ]);
      expect(
        localScene.getEffectiveNode(frame.id)!.components.children!.flexLayout!
          .distribution.gap,
      ).toBe(expectedGap);
      expect(
        localScene.getEffectiveNode(second.id)!.components.transform.x,
      ).toBe(expectedChildX);
      await session.commit('Layout');
      expect(
        graph.getNode(frame.id)!.components.children!.flexLayout!.distribution
          .gap,
      ).toBe(expectedGap);
      expect(
        graph.getNode(frame.id)!.components.children!.flexLayout!.padding.top,
      ).toBe(4);
    },
  );

  it('removes source and derived previews when the replacement set becomes empty', async () => {
    const { graph, frame, second, localScene, state } = setup();
    const session = new LayoutLiveEditSession({
      state,
      localScene,
      previewMode: 'replace',
    });
    session.begin();
    session.preview([setLayoutGap(frame.id, 20)]);
    expect(localScene.getEffectiveNode(second.id)!.components.transform.x).toBe(
      30,
    );
    session.preview([]);
    expect(localScene.isEmpty()).toBe(true);
    await session.commit('Layout');
    expect(
      graph.getNode(frame.id)!.components.children!.flexLayout!.distribution
        .gap,
    ).toBe(8);
    expect(graph.getNode(second.id)!.components.transform.x).toBe(18);
  });
});

it('publishes one complete authored layout frame without private owner fields and scopes its commit', async () => {
  const f = setup();
  const frames: (AuthoredScenePreview | null)[] = [];
  const events: string[] = [];
  const presence: PresenceProvider = {
    getLocalPresence: () => null,
    setLocalPresence: () => {},
    getRemotePresences: () => new Map(),
    subscribe: () => () => {},
    setLocalKey: () => {},
    setSharedKey: () => {},
    getKeyedPresences: () => new Map(),
    subscribeKeyed: () => () => {},
    publishLocalScenePreview: (frame) => frames.push(frame),
    beginAuthoredCommit: (id) => {
      events.push(id);
      return () => {
        expect(frames.at(-1)).not.toBeNull();
        events.push('end');
      };
    },
  };
  f.localScene.forOwner('private-plugin').overrideNode(f.first.id, {
    transform: { width: 777 },
    appearance: { opacity: 0.3 },
  });
  const edit = new LayoutLiveEditSession({
    state: f.state,
    localScene: f.localScene,
    presence,
    previewId: 'layout-preview',
  });
  edit.begin();
  edit.preview([setLayoutGap(f.frame.id, 20)]);
  expect(frames).toHaveLength(1);
  expect(
    frames[0]!.overrides.get(f.frame.id)?.children?.flexLayout?.distribution
      .gap,
  ).toBe(20);
  expect(frames[0]!.overrides.get(f.second.id)?.transform?.x).toBe(30);
  expect(frames[0]!.overrides.get(f.first.id)?.appearance).toBeUndefined();
  expect(f.graph.getNode(f.second.id)!.components.transform.x).toBe(18);
  await edit.commit('Gap');
  expect(events).toEqual(['layout-preview', 'end']);
  expect(frames.at(-1)).toBeNull();
});

function instanceSiblingLayout() {
  const graph = createStandaloneSceneGraph();
  const add = (
    id: string,
    node: ReturnType<typeof createNode>,
    parent: string | null = null,
  ) => {
    node.id = id;
    graph.addNode(node, parent);
  };
  const item: typeof DEFAULT_FLEX_ITEM_LAYOUT = {
    ...DEFAULT_FLEX_ITEM_LAYOUT,
    sizing: { horizontal: 'fixed', vertical: 'fixed' },
  };
  const hug: FlexLayout = {
    ...DEFAULT_FLEX_LAYOUT,
    sizing: { horizontal: 'hug', vertical: 'hug' },
    padding: { top: 10, right: 10, bottom: 10, left: 10 },
    distribution: { mode: 'packed', gap: 10 },
  };
  add(
    'outer',
    createNode('frame', {
      transform: { x: 0, y: 0, width: 390, height: 150, rotation: 0 },
      children: {
        clipContent: false,
        flexLayout: {
          ...hug,
          sizing: { horizontal: 'fixed', vertical: 'fixed' },
        },
      },
    }),
  );
  add(
    'set',
    createNode('frame', {
      transform: { x: 10, y: 10, width: 160, height: 100, rotation: 0 },
      componentSet: { defaultVariantId: 'main', variantAxes: [] },
      layoutChild: item,
      children: {
        clipContent: false,
        flexLayout: {
          ...hug,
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
      transform: { x: 0, y: 0, width: 160, height: 100, rotation: 0 },
      componentVariant: { coordinates: {} },
      layoutChild: {
        ...item,
        sizing: { horizontal: 'hug', vertical: 'fixed' },
      },
      children: { clipContent: false, flexLayout: hug },
    }),
    'set',
  );
  add(
    'label',
    createNode('rect', {
      transform: { x: 10, y: 10, width: 50, height: 40, rotation: 0 },
      layoutChild: item,
      componentLayer: { id: componentLayerId('label-layer') },
    }),
    'main',
  );
  add(
    'nested',
    createNode('frame', {
      transform: { x: 70, y: 10, width: 80, height: 80, rotation: 0 },
      layoutChild: item,
      componentLayer: { id: componentLayerId('nested-layer') },
    }),
    'main',
  );
  const instance = createInstanceNode({
    componentSetId: 'set',
    variantId: 'main',
    transform: { x: 180, y: 10, width: 170, height: 120, rotation: 0 },
  });
  instance.components.layoutChild = item;
  add('instance', instance, 'outer');
  const localScene = new LocalScene(graph);
  const components = createTestComponentIndex(graph, 'page');
  const state = testCanvasStateProvider(
    graph,
    {
      getGraph: () => graph,
      getComponentIndex: () => components,
      commit: (async (_label, action) => {
        await action(graph, createTestSceneGraphsByPage(graph, 'page'));
      }) satisfies CanvasStateProvider['commit'],
      subscribe: () => () => {},
    },
    'page',
  );
  const padding = (nodeId: string, side: 'left' | 'right', value: number) =>
    createSetPropertyIntent(
      { kind: 'node', nodeId },
      {
        kind: 'component-field',
        component: 'children',
        path: ['flexLayout', 'padding', side],
      },
      value,
    );
  const fill = createSetPropertyIntent(
    { kind: 'node', nodeId: 'set' },
    {
      kind: 'component-field',
      component: 'layoutChild',
      path: ['sizing', 'horizontal'],
    },
    'fill',
  );
  const edit = new LayoutLiveEditSession({ state, localScene });
  edit.begin();
  return { graph, localScene, edit, fill, padding };
}

it('reserves resolved instance dimensions in one layout preview and canonical Fill commit without reading private owners', async () => {
  const f = instanceSiblingLayout();
  const privateOwner = f.localScene.forOwner('unrelated-private-owner');
  privateOwner.overrideNode('label', { transform: { width: 999 } });
  try {
    f.edit.preview([f.fill]);
    expect(
      f.localScene.getEffectiveNode('set')!.components.transform.width,
    ).toBe(200);
    expect(f.graph.getNode('set')!.components.transform.width).toBe(160);
    await f.edit.commit('Fill beside instance');
    expect(f.graph.getNode('set')!.components.transform.width).toBe(200);
    expect(f.graph.getNode('label')!.components.transform.width).toBe(50);
  } finally {
    f.edit.cancel();
    privateOwner.clear();
    f.graph.destroy();
  }
});

it('resolves planned source-layout edits before reserving their instance sibling in the same commit', async () => {
  const f = instanceSiblingLayout();
  try {
    f.edit.preview([f.fill, f.padding('main', 'right', 30)]);
    expect(
      f.localScene.getEffectiveNode('set')!.components.transform.width,
    ).toBe(180);
    await f.edit.commit('Fill and source padding');
    expect(f.graph.getNode('main')!.components.transform.width).toBe(180);
    expect(f.graph.getNode('set')!.components.transform.width).toBe(180);
  } finally {
    f.edit.cancel();
    f.graph.destroy();
  }
});

it('resolves planned instance overrides before reserving a Fill sibling', async () => {
  const f = instanceSiblingLayout();
  try {
    f.edit.preview([f.fill, f.padding('instance', 'left', 30)]);
    expect(
      f.localScene.getEffectiveNode('set')!.components.transform.width,
    ).toBe(180);
    await f.edit.commit('Fill and instance padding');
    expect(f.graph.getNode('set')!.components.transform.width).toBe(180);
    expect(
      f.graph.getNode('main')!.components.children!.flexLayout!.padding.left,
    ).toBe(10);
    expect(
      f.graph.getNode('instance')!.components.instanceOverrides!.properties,
    ).toHaveLength(1);
  } finally {
    f.edit.cancel();
    f.graph.destroy();
  }
});

it('rejects a cyclic instance projection without committing a fallback box', async () => {
  const f = instanceSiblingLayout();
  const cycle = createInstanceNode({
    componentSetId: 'set',
    variantId: 'main',
    transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
  });
  cycle.components.componentLayer = { id: componentLayerId('cycle-layer') };
  f.graph.addNode(cycle, 'main');
  try {
    expect(() => f.edit.preview([f.fill])).toThrow(
      'Instance geometry projection did not converge',
    );
    f.edit.cancel();
    expect(f.graph.getNode('set')!.components.transform.width).toBe(160);
    expect(
      f.graph.getNode('set')!.components.layoutChild!.sizing.horizontal,
    ).toBe('fixed');
    expect(f.localScene.isEmpty()).toBe(true);
  } finally {
    f.edit.cancel();
    f.graph.destroy();
  }
});

it('classifies only actual canonical transform differences at the shared geometry-input seam', () => {
  const before = createNode('rect', {
    transform: { x: 0, y: 0, width: 100, height: 80, rotation: 0 },
  });
  expect(canonicalTransformWriteFacts(before, undefined)).toEqual([]);
  expect(canonicalTransformWriteFacts(before, before)).toEqual([]);
  const after = {
    ...before,
    components: {
      ...before.components,
      transform: { ...before.components.transform, width: 120, rotation: 45 },
    },
  };
  const field = (name: string) => ({
    kind: 'field',
    nodeId: before.id,
    component: 'transform',
    field: name,
    replaced: true,
  });
  expect(canonicalTransformWriteFacts(before, after)).toEqual([
    field('width'),
    field('basis'),
  ]);
  const signedZero = {
    ...before,
    components: {
      ...before.components,
      transform: { ...before.components.transform, x: -0 },
    },
  };
  expect(canonicalTransformWriteFacts(before, signedZero)).toEqual([
    field('x'),
  ]);
});
