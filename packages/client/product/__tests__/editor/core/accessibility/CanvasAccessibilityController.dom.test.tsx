import type { BaseNode, NodeType } from '@repo/engine/nodes';
import { createInstanceNode, createNode } from '@repo/engine/nodes';
import {
  nodeSceneTarget,
  nodeSceneTargets,
  type ComponentIndexChange,
  type ComponentIndexReader,
  type SceneGraph,
  type SceneTarget,
} from '@repo/engine/scene';
import {
  createStandaloneSceneGraph,
  createTestComponentIndex,
} from '@repo/engine/testing';
import {
  SceneGeometrySystem,
  type CanvasStateProvider,
  type PresenceProvider,
  type SharedEngineContext,
} from '@repo/renderer';
import { LocalScene } from '@repo/engine/scene';
import {
  DEFAULT_FLEX_LAYOUT,
  DEFAULT_FLEX_ITEM_LAYOUT,
} from '@repo/engine/layout';
import { componentLayerId, resolveSceneTarget } from '@repo/engine/scene';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { testCanvasStateProvider } from '../../../../../../renderer/__tests__/interactions/_testCanvasStateProvider';
import { addComponentProperty } from '@/features/editor/core/operations/component-nodes/componentPropertyDefs';
import { setComponentPropertyRef } from '@/features/editor/core/operations/component-nodes/setComponentPropertyRef';
import { setInstanceProperty } from '@/features/editor/core/operations/component-nodes/setInstanceProperty';
import {
  getCurrentLocalScene,
  publishCurrentLocalScene,
  subscribeCurrentLocalScene,
} from '@/features/editor/core/engine/currentLocalScene';
import { createLocalPresenceProvider } from '@/features/editor/core/engine/presenceProvider';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CanvasAccessibilityController } from '@/features/editor/core/accessibility/CanvasAccessibilityController';
import { SpatialMirrorDom } from '@/features/editor/core/accessibility/SpatialMirrorDom';
import { createSceneSelection } from '@/features/editor/core/selection/sceneSelection';

type Provider = Pick<
  CanvasStateProvider,
  | 'getViewport'
  | 'getSelection'
  | 'getEditingState'
  | 'getActiveTool'
  | 'getEditingPathId'
  | 'getComponentIndex'
  | 'getActivePageId'
  | 'subscribe'
> & {
  // The controller needs an OBSERVABLE graph (`subscribeAll`); the standalone
  // `SceneGraph` the harness builds is one, so type it concretely rather than the
  // renderer contract's `SceneGraphLike`.
  getGraph(): SceneGraph;
};

const EMPTY_COMPONENT_INDEX: ComponentIndexReader = {
  resolveComponentSet: () => undefined,
  getComponentSet: () => undefined,
  getVariant: () => undefined,
  getVariantLayer: () => undefined,
  getInstances: () => [],
};

function createLiveTestComponentIndex(graph: SceneGraph) {
  const base = createTestComponentIndex(graph, 'page');
  let listener: ((change: ComponentIndexChange) => void) | null = null;
  const unsubscribe = vi.fn(() => {
    listener = null;
  });
  return {
    reader: {
      ...base,
      subscribeComponentIndex(next: (change: ComponentIndexChange) => void) {
        listener = next;
        return unsubscribe;
      },
    },
    notify(change: ComponentIndexChange) {
      listener?.(change);
    },
    unsubscribe,
  };
}

function sceneNode(
  id: string,
  type: NodeType = 'rect',
  options: { name?: string; visible?: boolean; x?: number; y?: number } = {},
): BaseNode {
  return {
    ...createNode(type, {
      appearance: { visible: options.visible ?? true },
      transform: {
        x: options.x ?? 0,
        y: options.y ?? 0,
        width: 100,
        height: 80,
        rotation: 0,
      },
    }),
    id,
    name: options.name ?? id,
  };
}

function componentInstanceScene() {
  const graph = createStandaloneSceneGraph();
  const setBase = sceneNode('set', 'frame', { name: 'Button' });
  const set = {
    ...setBase,
    components: {
      ...setBase.components,
      componentSet: { defaultVariantId: 'variant', variantAxes: [] },
    },
  };
  const variantBase = sceneNode('variant', 'frame');
  const variant = {
    ...variantBase,
    components: {
      ...variantBase.components,
      componentVariant: { coordinates: {} },
    },
  };
  const instance = {
    ...createInstanceNode({
      componentSetId: set.id,
      variantId: variant.id,
      transform: { x: 200, y: 100, width: 100, height: 80, rotation: 0 },
    }),
    id: 'instance',
  };
  graph.addNode(set);
  graph.addNode(variant, set.id);
  graph.addNode(instance);
  return { graph, set, instance };
}

function makeProvider(
  initialGraph: SceneGraph,
  componentIndex: ComponentIndexReader = EMPTY_COMPONENT_INDEX,
  pageId = 'page',
) {
  let graph = initialGraph;
  let viewport = { x: 0, y: 0, scale: 1 };
  let selection = createSceneSelection();
  let hoveredTarget: SceneTarget | null = null;
  let editingId: string | null = null;
  let editingPathId: string | null = null;
  let activeTool = 'move';
  let listener: (() => void) | null = null;
  const unsubscribe = vi.fn(() => {
    listener = null;
  });
  const subscribe = vi.fn((next: () => void) => {
    listener = next;
    return unsubscribe;
  });
  const provider: Provider = {
    getGraph: () => graph,
    getActivePageId: () => pageId,
    getComponentIndex: () => componentIndex,
    getViewport: () => viewport,
    getSelection: () => ({
      targets: selection.targets,
      hoveredTarget,
      dropTargetFrameId: null,
    }),
    getEditingState: () => ({
      nodeId: editingId,
      cursorPos: 0,
      selectionStart: null,
      selectionEnd: null,
    }),
    getActiveTool: () => ({ activeTool, activeSubTool: activeTool }),
    getEditingPathId: () => editingPathId,
    subscribe,
  };

  return {
    provider,
    subscribe,
    unsubscribe,
    notify: () => listener?.(),
    setGraph: (next: SceneGraph) => {
      graph = next;
    },
    setViewport: (next: typeof viewport) => {
      viewport = next;
    },
    setSelection: (next: ReadonlySet<string>) => {
      selection = createSceneSelection(nodeSceneTargets(next));
    },
    setHovered: (nodeId: string | null) => {
      hoveredTarget = nodeId === null ? null : nodeSceneTarget(nodeId);
    },
    setEditing: (next: string | null) => {
      editingId = next;
    },
    setEditingPathId: (next: string | null) => {
      editingPathId = next;
    },
    setActiveTool: (next: string) => {
      activeTool = next;
    },
  };
}

function localSource(presence: PresenceProvider) {
  return {
    getLocalScene: () => getCurrentLocalScene(presence),
    subscribeLocalScene: (changed: () => void) =>
      subscribeCurrentLocalScene(changed, presence),
  };
}

function childOrder(host: ParentNode, parentId: string): string[] {
  const parent = host.querySelector<HTMLElement>(
    `[data-node-id="${parentId}"]`,
  );
  expect(parent).not.toBeNull();
  const group = parent!.querySelector<HTMLElement>(':scope > [role="group"]');
  expect(group).not.toBeNull();
  return [...group!.children].map(
    (child) => (child as HTMLElement).dataset.nodeId!,
  );
}

function rootOrder(host: ParentNode): string[] {
  const scene = host.querySelector<HTMLElement>(
    '[data-canvas-accessibility-scene]',
  );
  expect(scene).not.toBeNull();
  return [...scene!.children].map(
    (child) => (child as HTMLElement).dataset.nodeId!,
  );
}

describe('CanvasAccessibilityController', () => {
  let frameCallbacks: Map<number, FrameRequestCallback>;
  let nextFrameId: number;

  beforeEach(() => {
    frameCallbacks = new Map();
    nextFrameId = 1;
    // Ordinary controller cases exercise eager materialization, independently
    // of host load. Tests for chunking replace this with a stepping clock.
    vi.spyOn(performance, 'now').mockReturnValue(0);
    vi.stubGlobal(
      'requestAnimationFrame',
      vi.fn((callback: FrameRequestCallback) => {
        const id = nextFrameId++;
        frameCallbacks.set(id, callback);
        return id;
      }),
    );
    vi.stubGlobal(
      'cancelAnimationFrame',
      vi.fn((id: number) => {
        frameCallbacks.delete(id);
      }),
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function flushFrame(): void {
    const callbacks = [...frameCallbacks.values()];
    frameCallbacks.clear();
    for (const callback of callbacks) callback(16);
  }

  /** Drain every scheduled frame (build chunks + dirty flushes) to quiescence. */
  function flushAllFrames(): void {
    let guard = 0;
    while (frameCallbacks.size > 0) {
      if (++guard > 1000) throw new Error('flushAllFrames did not settle');
      flushFrame();
    }
  }

  /**
   * Force the build scheduler to yield: `performance.now` advances 6ms per read,
   * so any tree with more than one node materializes across multiple chunks.
   */
  function installSteppingClock(stepMs = 6): void {
    let t = 0;
    vi.mocked(performance.now).mockImplementation(() => (t += stepMs));
  }

  it('mirrors the effective Hug parent after final creation geometry stays view-local', () => {
    const graph = createStandaloneSceneGraph();
    const parent = createNode('frame', {
      transform: { x: 430, y: 20, width: 26, height: 23, rotation: 0 },
      children: { clipContent: true, flexLayout: DEFAULT_FLEX_LAYOUT },
    });
    parent.id = 'parent';
    const child = createNode('rect', {
      transform: { x: 10, y: 10, width: 6, height: 3, rotation: 0 },
    });
    child.id = 'child';
    graph.addNode(parent);
    graph.addNode(child, parent.id);
    const localScene = new LocalScene(graph);
    const state = makeProvider(graph);
    state.setSelection(new Set([parent.id]));
    const presence = createLocalPresenceProvider();
    const release = publishCurrentLocalScene(localScene, presence);
    const geometry = new SceneGeometrySystem();
    const geometryContext = {
      localScene,
      state: testCanvasStateProvider(graph, {
        ...state.provider,
        commitEphemeral: (write: () => void) => graph.batchUpdate(write),
      } satisfies Partial<CanvasStateProvider>),
    } satisfies Pick<SharedEngineContext, 'localScene' | 'state'>;
    // Test-only omitted ports stay absent; every supplied port is type checked.
    geometry.init(
      geometryContext as typeof geometryContext & SharedEngineContext,
    );
    geometry.update();
    const host = document.createElement('div');
    const controller = new CanvasAccessibilityController(
      host,
      state.provider,
      localSource(presence),
    );
    controller.start();
    graph.updateComponent(child.id, 'transform', { width: 50, height: 30 });
    flushAllFrames();
    geometry.update();
    flushAllFrames();
    expect(
      localScene.getEffectiveNode(parent.id)!.components.transform,
    ).toMatchObject({ width: 70, height: 50 });
    expect(graph.getNode(parent.id)!.components.transform).toMatchObject({
      width: 26,
      height: 23,
    });
    expect(
      host.querySelector<HTMLElement>('[aria-label="' + parent.name + '"]')
        ?.style.width,
    ).toBe('70px');
    expect(
      host.querySelector<HTMLElement>('[aria-label="' + parent.name + '"]')
        ?.style.height,
    ).toBe('50px');
    const corner = host.querySelector<HTMLElement>(
      '[aria-label="' + parent.name + ' — bottom right resize handle"]',
    )!;
    expect(
      parseFloat(corner.style.left) + parseFloat(corner.style.width) / 2,
    ).toBe(500);
    expect(
      parseFloat(corner.style.top) + parseFloat(corner.style.height) / 2,
    ).toBe(70);
    const rightPadding = host.querySelector<HTMLElement>(
      '[aria-label="' + parent.name + ' — right padding handle"]',
    )!;
    expect(
      parseFloat(rightPadding.style.left) +
        parseFloat(rightPadding.style.width) / 2,
    ).toBe(495);
    controller.destroy();
    release();
    geometry.destroy();
  });

  it('retains resolved Boolean instance geometry with an empty or translating LocalScene', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'accessibility-boolean-instance',
    });
    const page = doc.getPages()[0]!;
    const graph = page.sceneGraph;
    const add = (id: string, node: BaseNode, parentId?: string) => {
      node.id = id;
      graph.addNode(node, parentId);
    };
    add(
      'set',
      createNode('frame', {
        componentSet: { defaultVariantId: 'variant', variantAxes: [] },
      }),
    );
    add(
      'variant',
      createNode('frame', {
        transform: { width: 174, height: 100 },
        componentVariant: { coordinates: {} },
        children: {
          flexLayout: {
            ...DEFAULT_FLEX_LAYOUT,
            sizing: { horizontal: 'hug', vertical: 'fixed' },
            distribution: { mode: 'packed', gap: 24 },
          },
        },
      }),
      'set',
    );
    add(
      'label',
      createNode('rect', {
        transform: { x: 10, y: 10, width: 50, height: 40 },
        layoutChild: DEFAULT_FLEX_ITEM_LAYOUT,
        componentLayer: { id: componentLayerId('label') },
      }),
      'variant',
    );
    add(
      'box',
      createNode('rect', {
        transform: { x: 84, y: 10, width: 80, height: 80 },
        layoutChild: DEFAULT_FLEX_ITEM_LAYOUT,
        componentLayer: { id: componentLayerId('box') },
      }),
      'variant',
    );
    add(
      'instance',
      createInstanceNode({
        componentSetId: 'set',
        variantId: 'variant',
        transform: { x: 250, y: 0, width: 174, height: 100, rotation: 0 },
      }),
    );
    const context = { doc, graph, page };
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
    expect(graph.getNode('instance')!.components.transform.width).toBe(174);
    expect(
      resolveSceneTarget({
        graph,
        pageId: page.id,
        components: doc.componentIndex,
        target: nodeSceneTarget('instance'),
      })!.node.components.transform.width,
    ).toBe(100);
    const local = new LocalScene(graph);
    const presence = createLocalPresenceProvider();
    const release = publishCurrentLocalScene(local, presence);
    const state = makeProvider(graph, doc.componentIndex, page.id);
    state.setSelection(new Set(['instance']));
    const host = document.createElement('div');
    const controller = new CanvasAccessibilityController(
      host,
      state.provider,
      localSource(presence),
    );
    const width = () =>
      host.querySelector<HTMLElement>('[data-node-id="instance"]')!.style.width;
    const right = () => {
      const controls = host.querySelectorAll<HTMLElement>(
        '[aria-label$=" — right resize handle"]',
      );
      expect(controls).toHaveLength(1);
      return (
        parseFloat(controls[0]!.style.left) +
        parseFloat(controls[0]!.style.width) / 2
      );
    };
    try {
      controller.start();
      expect(local.isEmpty()).toBe(true);
      expect(width()).toBe('100px');
      expect(right()).toBe(350);
      const drag = local.forOwner('translation');
      drag.overrideNode('instance', { transform: { x: 400 } });
      flushAllFrames();
      expect(width()).toBe('100px');
      expect(right()).toBe(500);
      drag.clear();
      expect(
        (
          await setInstanceProperty(
            { instanceId: 'instance', defId, value: true },
            context,
          )
        ).ok,
      ).toBe(true);
      flushAllFrames();
      expect(width()).toBe('174px');
      expect(right()).toBe(424);
      expect(
        (
          await setInstanceProperty(
            { instanceId: 'instance', defId, value: false },
            context,
          )
        ).ok,
      ).toBe(true);
      flushAllFrames();
      expect(width()).toBe('100px');
      expect(right()).toBe(350);
      graph.batchUpdate(() => {
        for (let index = 0; index < 6; index++)
          graph.addNode(sceneNode(`filler-${index}`));
      });
      flushAllFrames();
      const geometry = local.forOwner('chunk-geometry');
      installSteppingClock();
      geometry.batch(() => {
        geometry.overrideNode('instance', { transform: { x: 400 } });
        for (let index = 0; index < 6; index++)
          geometry.overrideNode(`filler-${index}`, {
            transform: { width: 130 },
          });
      });
      flushFrame();
      expect(canvasRoot(host).getAttribute('aria-busy')).toBe('true');
      expect(
        (
          await setInstanceProperty(
            { instanceId: 'instance', defId, value: true },
            context,
          )
        ).ok,
      ).toBe(true);
      geometry.overrideNode('box', { transform: { width: 90 } });
      geometry.overrideNode('instance', { transform: { x: 600 } });
      graph.updateNode('set', { name: 'Updated component' });
      state.setSelection(new Set(['filler-5']));
      state.setEditing('filler-5');
      state.notify();
      flushAllFrames();
      expect(width()).toBe('184px');
      const instance = host.querySelector<HTMLElement>(
        '[data-node-id="instance"]',
      )!;
      expect(instance.getAttribute('aria-label')).toBe('Updated component');
      expect(instance.getAttribute('aria-selected')).toBe('false');
      const editing = host.querySelector<HTMLElement>(
        '[data-node-id="filler-5"]',
      )!;
      expect(editing.getAttribute('aria-selected')).toBe('true');
      expect(editing.getAttribute('aria-description')).toBe('Editing');
      state.setEditing(null);
      state.setSelection(new Set(['instance']));
      state.notify();
      flushAllFrames();
      expect(right()).toBe(784);
    } finally {
      controller.destroy();
      release();
      await doc.destroy();
    }
  });

  it('resolves every instance root independently beyond one aggregate tree budget', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({
      ...createNode('frame', {
        componentSet: { defaultVariantId: 'variant', variantAxes: [] },
      }),
      id: 'set',
    });
    graph.addNode(
      {
        ...createNode('frame', {
          componentVariant: { coordinates: {} },
          transform: { width: 200, height: 10 },
          children: {
            flexLayout: {
              ...DEFAULT_FLEX_LAYOUT,
              sizing: { horizontal: 'hug', vertical: 'fixed' },
              distribution: { mode: 'packed', gap: 0 },
              padding: { top: 0, right: 0, bottom: 0, left: 0 },
            },
          },
        }),
        id: 'variant',
      },
      'set',
    );
    for (let index = 0; index < 100; index++) {
      graph.addNode(
        {
          ...createNode('rect', {
            transform: { width: 1, height: 1 },
            layoutChild: DEFAULT_FLEX_ITEM_LAYOUT,
            componentLayer: { id: componentLayerId(`layer-${index}`) },
          }),
          id: `layer-${index}`,
        },
        'variant',
      );
      graph.addNode({
        ...createInstanceNode({
          componentSetId: 'set',
          variantId: 'variant',
          transform: {
            x: index * 250,
            y: 0,
            width: 200,
            height: 10,
            rotation: 0,
          },
        }),
        id: `instance-${index}`,
      });
    }
    const state = makeProvider(graph, createTestComponentIndex(graph, 'page'));
    const host = document.createElement('div');
    const controller = new CanvasAccessibilityController(host, state.provider);
    try {
      controller.start();
      flushAllFrames();
      for (let index = 0; index < 100; index++) {
        expect(
          host.querySelector<HTMLElement>(`[data-node-id="instance-${index}"]`)!
            .style.width,
        ).toBe('100px');
      }
    } finally {
      controller.destroy();
    }
  });

  it('does not install a reparent preview transform beneath the committed parent', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(sceneNode('old-parent', 'frame', { x: 100 }));
    graph.addNode(sceneNode('new-parent', 'frame', { x: 500 }));
    graph.addNode(sceneNode('child', 'rect', { x: 10 }), 'old-parent');
    const local = new LocalScene(graph);
    const presence = createLocalPresenceProvider();
    const release = publishCurrentLocalScene(local, presence);
    const state = makeProvider(graph);
    state.setSelection(new Set(['child']));
    const host = document.createElement('div');
    const controller = new CanvasAccessibilityController(
      host,
      state.provider,
      localSource(presence),
    );
    try {
      controller.start();
      const before = host.querySelector<HTMLElement>('[data-node-id="child"]')!
        .style.transform;
      const preview = local.forOwner('reparent');
      preview.batch(() => {
        preview.reparent('child', 'new-parent');
        preview.overrideNode('child', { transform: { x: 40 } });
      });
      flushAllFrames();
      const child = host.querySelector<HTMLElement>('[data-node-id="child"]')!;
      expect(child.closest('[data-node-id="old-parent"]')).not.toBeNull();
      expect(child.style.transform).toBe(before);
      const right = host.querySelector<HTMLElement>(
        '[aria-label$=" — right resize handle"]',
      )!;
      expect(
        parseFloat(right.style.left) + parseFloat(right.style.width) / 2,
      ).toBe(640);
      preview.clear();
      flushAllFrames();
      expect(child.style.transform).toBe(before);
    } finally {
      controller.destroy();
      release();
    }
  });

  it.each([1, 10_000])(
    'coalesces %i derived geometry writes without rebuilding or scanning the page',
    (count) => {
      const graph = createStandaloneSceneGraph();
      graph.batchUpdate(() => {
        for (let index = 0; index < count; index++)
          graph.addNode(sceneNode(`node-${index}`));
      });
      const local = new LocalScene(graph);
      const presence = createLocalPresenceProvider();
      const release = publishCurrentLocalScene(local, presence);
      const state = makeProvider(graph);
      const host = document.createElement('div');
      const controller = new CanvasAccessibilityController(
        host,
        state.provider,
        localSource(presence),
      );
      const owner = local.forOwner('geometry', { role: 'derived-background' });
      try {
        controller.start();
        flushAllFrames();
        const upsert = vi.spyOn(SpatialMirrorDom.prototype, 'upsert');
        const clear = vi.spyOn(SpatialMirrorDom.prototype, 'clear');
        const placeBefore = vi.spyOn(SpatialMirrorDom.prototype, 'placeBefore');
        const allNodes = vi.spyOn(graph, 'getAllNodes');
        const write = (width: number) =>
          owner.batch(() => {
            for (let index = 0; index < count; index++)
              owner.overrideNode(`node-${index}`, { transform: { width } });
          });
        write(120);
        write(130);
        expect(frameCallbacks.size).toBe(1);
        expect(upsert).not.toHaveBeenCalled();
        flushFrame();
        expect(frameCallbacks.size).toBe(0);
        expect(upsert).toHaveBeenCalledTimes(count);
        expect(clear).not.toHaveBeenCalled();
        expect(placeBefore).not.toHaveBeenCalled();
        expect(allNodes).not.toHaveBeenCalled();
        expect(
          host.querySelector<HTMLElement>('[data-node-id="node-0"]')!.style
            .width,
        ).toBe('130px');
        controller.destroy();
        owner.clear();
        expect(frameCallbacks.size).toBe(0);
        expect(upsert).toHaveBeenCalledTimes(count);
      } finally {
        controller.destroy();
        release();
      }
    },
  );

  it('budgets dirty publication while preserving later batches and cancelling disposed chunks', () => {
    const graph = createStandaloneSceneGraph();
    for (let index = 0; index < 10; index++)
      graph.addNode(sceneNode(`node-${index}`));
    const local = new LocalScene(graph);
    const presence = createLocalPresenceProvider();
    const release = publishCurrentLocalScene(local, presence);
    const state = makeProvider(graph);
    const host = document.createElement('div');
    const controller = new CanvasAccessibilityController(
      host,
      state.provider,
      localSource(presence),
    );
    const owner = local.forOwner('geometry', { role: 'derived-background' });
    try {
      controller.start();
      const upsert = vi.spyOn(SpatialMirrorDom.prototype, 'upsert');
      const clear = vi.spyOn(SpatialMirrorDom.prototype, 'clear');
      installSteppingClock();
      owner.batch(() => {
        for (let index = 0; index < 10; index++)
          owner.overrideNode(`node-${index}`, { transform: { width: 120 } });
      });
      flushFrame();
      expect(upsert.mock.calls.length).toBeGreaterThan(0);
      expect(upsert.mock.calls.length).toBeLessThan(10);
      expect(canvasRoot(host).getAttribute('aria-busy')).toBe('true');
      owner.overrideNode('node-0', { transform: { width: 140 } });
      flushAllFrames();
      expect(clear).not.toHaveBeenCalled();
      expect(
        host.querySelector<HTMLElement>('[data-node-id="node-0"]')!.style.width,
      ).toBe('140px');
      for (let index = 1; index < 10; index++)
        expect(
          host.querySelector<HTMLElement>(`[data-node-id="node-${index}"]`)!
            .style.width,
        ).toBe('120px');
      expect(canvasRoot(host).hasAttribute('aria-busy')).toBe(false);
      owner.batch(() => {
        for (let index = 0; index < 10; index++)
          owner.overrideNode(`node-${index}`, { transform: { width: 160 } });
      });
      flushFrame();
      controller.destroy();
      const calls = upsert.mock.calls.length;
      flushAllFrames();
      expect(upsert).toHaveBeenCalledTimes(calls);
      expect(host.querySelector('[data-canvas-accessibility-root]')).toBeNull();
    } finally {
      controller.destroy();
      release();
    }
  });

  it('retains canonical order and names when local geometry and canonical changes share a frame', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(sceneNode('frame', 'frame'));
    graph.addNode(sceneNode('first'), 'frame');
    graph.addNode(sceneNode('second'), 'frame');
    const local = new LocalScene(graph);
    const presence = createLocalPresenceProvider();
    const release = publishCurrentLocalScene(local, presence);
    const state = makeProvider(graph);
    const host = document.createElement('div');
    const controller = new CanvasAccessibilityController(
      host,
      state.provider,
      localSource(presence),
    );
    try {
      controller.start();
      local
        .forOwner('geometry', { role: 'derived-background' })
        .overrideNode('first', { transform: { width: 140 } });
      graph.reorderChildren('frame', ['second', 'first']);
      graph.updateNode('first', { name: 'Renamed' });
      flushAllFrames();
      expect(childOrder(host, 'frame')).toEqual(['second', 'first']);
      const first = host.querySelector<HTMLElement>('[data-node-id="first"]')!;
      expect(first.getAttribute('aria-label')).toBe('Renamed');
      expect(first.style.width).toBe('140px');
    } finally {
      controller.destroy();
      release();
    }
  });

  it('supersedes budgeted old-page dirty chunks when the active graph changes', () => {
    const graph = createStandaloneSceneGraph();
    const nextGraph = createStandaloneSceneGraph();
    for (let index = 0; index < 6; index++) {
      graph.addNode(sceneNode(`node-${index}`));
      nextGraph.addNode(sceneNode(`node-${index}`));
      nextGraph.updateComponent(`node-${index}`, 'transform', { width: 300 });
    }
    const local = new LocalScene(graph);
    const presence = createLocalPresenceProvider();
    const release = publishCurrentLocalScene(local, presence);
    const state = makeProvider(graph);
    const host = document.createElement('div');
    const controller = new CanvasAccessibilityController(
      host,
      state.provider,
      localSource(presence),
    );
    try {
      controller.start();
      installSteppingClock();
      const owner = local.forOwner('geometry');
      owner.batch(() => {
        for (let index = 0; index < 6; index++)
          owner.overrideNode(`node-${index}`, { transform: { width: 140 } });
      });
      flushFrame();
      expect(frameCallbacks.size).toBeGreaterThan(0);
      state.setGraph(nextGraph);
      state.notify();
      flushAllFrames();
      for (let index = 0; index < 6; index++) {
        const nodes = host.querySelectorAll<HTMLElement>(
          `[data-node-id="node-${index}"]`,
        );
        expect(nodes).toHaveLength(1);
        expect(nodes[0]!.style.width).toBe('300px');
      }
      expect(canvasRoot(host).hasAttribute('aria-busy')).toBe(false);
      owner.clear();
      expect(frameCallbacks.size).toBe(0);
    } finally {
      controller.destroy();
      release();
    }
  });

  it.each(['insert', 'reveal'])(
    'budgets a %s of one branch with 10k children without recursive publication',
    (mode) => {
      const graph = createStandaloneSceneGraph();
      const fill = (visible: boolean) =>
        graph.batchUpdate(() => {
          graph.addNode(sceneNode('frame', 'frame', { visible }));
          for (let index = 0; index < 10_000; index++)
            graph.addNode(sceneNode(`child-${index}`), 'frame');
        });
      if (mode === 'reveal') fill(false);
      const state = makeProvider(graph);
      const host = document.createElement('div');
      const controller = new CanvasAccessibilityController(
        host,
        state.provider,
      );
      try {
        controller.start();
        flushAllFrames();
        const upsert = vi.spyOn(SpatialMirrorDom.prototype, 'upsert');
        const clear = vi.spyOn(SpatialMirrorDom.prototype, 'clear');
        installSteppingClock(0.1);
        if (mode === 'insert') fill(true);
        else graph.updateComponent('frame', 'appearance', { visible: true });
        flushFrame();
        expect(upsert.mock.calls.length).toBeGreaterThan(0);
        expect(upsert.mock.calls.length).toBeLessThan(10_001);
        expect(canvasRoot(host).getAttribute('aria-busy')).toBe('true');
        flushAllFrames();
        expect(upsert).toHaveBeenCalledTimes(10_001);
        expect(clear).not.toHaveBeenCalled();
        const children = host.querySelectorAll<HTMLElement>(
          '[data-node-id="frame"] > [role="group"] > [data-node-id]',
        );
        expect([...children].map((child) => child.dataset.nodeId)).toEqual(
          Array.from({ length: 10_000 }, (_, index) => `child-${index}`),
        );
        expect(canvasRoot(host).hasAttribute('aria-busy')).toBe(false);
      } finally {
        controller.destroy();
      }
    },
  );

  it('follows late view-local publication, replacement and page rebinding without observing another view', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(sceneNode('rect'));
    const nextGraph = createStandaloneSceneGraph();
    nextGraph.addNode(sceneNode('rect'));
    nextGraph.updateComponent('rect', 'transform', { width: 400 });
    const main = createLocalPresenceProvider();
    const side = createLocalPresenceProvider();
    const state = makeProvider(graph);
    const host = document.createElement('div');
    const controller = new CanvasAccessibilityController(
      host,
      state.provider,
      localSource(main),
    );
    const width = () =>
      host.querySelector<HTMLElement>('[data-node-id="rect"]')!.style.width;
    controller.start();
    expect(width()).toBe('100px');
    const sideScene = new LocalScene(graph);
    sideScene
      .forOwner('side')
      .overrideNode('rect', { transform: { width: 999 } });
    const releaseSide = publishCurrentLocalScene(sideScene, side);
    expect(width()).toBe('100px');
    const first = new LocalScene(graph);
    const firstOwner = first.forOwner('first');
    firstOwner.overrideNode('rect', { transform: { width: 150 } });
    const releaseFirst = publishCurrentLocalScene(first, main);
    expect(width()).toBe('150px');
    const handle = host.querySelector('[data-node-id="rect"]');
    firstOwner.batch(() => {
      firstOwner.overrideNode('rect', { transform: { width: 160 } });
      firstOwner.overrideNode('rect', { transform: { height: 90 } });
    });
    expect(frameCallbacks.size).toBe(1);
    flushAllFrames();
    expect(width()).toBe('160px');
    expect(host.querySelector('[data-node-id="rect"]')).toBe(handle);
    // Newly inserted identities also receive later local-only geometry changes.
    graph.addNode(sceneNode('later'));
    flushAllFrames();
    firstOwner.overrideNode('later', { transform: { width: 75 } });
    flushAllFrames();
    expect(
      host.querySelector<HTMLElement>('[data-node-id="later"]')!.style.width,
    ).toBe('75px');
    const second = new LocalScene(graph);
    second
      .forOwner('second')
      .overrideNode('rect', { transform: { width: 180 } });
    const releaseSecond = publishCurrentLocalScene(second, main);
    releaseFirst();
    firstOwner.overrideNode('rect', { transform: { width: 190 } });
    flushAllFrames();
    expect(width()).toBe('180px');
    state.setGraph(nextGraph);
    state.notify();
    expect(
      width(),
      'old-page overlay cannot supply geometry for the same new-page ID',
    ).toBe('400px');
    const next = new LocalScene(nextGraph);
    next.forOwner('next').overrideNode('rect', { transform: { width: 420 } });
    const releaseNext = publishCurrentLocalScene(next, main);
    expect(width()).toBe('420px');
    controller.destroy();
    releaseNext();
    releaseSecond();
    releaseSide();
    next
      .forOwner('after-destroy')
      .overrideNode('rect', { transform: { width: 430 } });
    flushAllFrames();
    expect(host.querySelector('[data-canvas-accessibility-root]')).toBeNull();
  });

  function canvasRoot(host: ParentNode): HTMLElement {
    const root = host.querySelector<HTMLElement>(
      '[data-canvas-accessibility-root]',
    );
    expect(root).not.toBeNull();
    return root!;
  }

  /** Ids of every node the mirror should expose: visible, no hidden ancestor. */
  function visibleNodeIds(graph: SceneGraph): Set<string> {
    const ids = new Set<string>();
    const walk = (id: string): void => {
      const node = graph.getNode(id);
      if (!node || !node.components.appearance.visible) return;
      ids.add(id);
      for (const childId of graph.getChildIds(id)) walk(childId);
    };
    for (const rootId of graph.getRootIds()) walk(rootId);
    return ids;
  }

  /** Every node element the mirror rendered, keyed by id (asserts no duplicates). */
  function materializedNodeIds(host: ParentNode): Set<string> {
    const elements = [...host.querySelectorAll<HTMLElement>('[data-node-id]')];
    const ids = new Set<string>();
    for (const element of elements) {
      const id = element.dataset.nodeId!;
      expect(ids.has(id), `duplicate mirror element for ${id}`).toBe(false);
      ids.add(id);
    }
    return ids;
  }

  /** The final mirror must expose exactly the graph's visible nodes, once each. */
  function expectMirrorMatchesGraph(host: ParentNode, graph: SceneGraph): void {
    expect([...materializedNodeIds(host)].sort()).toEqual(
      [...visibleNodeIds(graph)].sort(),
    );
  }

  /** Count of screen-space contextual-control elements the mirror exposes. */
  function contextualControlCount(host: ParentNode): number {
    const layer = host.querySelector<HTMLElement>(
      '[data-canvas-accessibility-contextual]',
    );
    expect(layer).not.toBeNull();
    return layer!.children.length;
  }

  it('materializes the initial graph parent-first in child order and suppresses hidden branches', () => {
    installSteppingClock();
    const graph = createStandaloneSceneGraph();
    graph.addNode(sceneNode('frame', 'frame'));
    graph.addNode(sceneNode('first'), 'frame');
    graph.addNode(sceneNode('second'), 'frame');
    graph.addNode(sceneNode('hidden-frame', 'frame', { visible: false }));
    graph.addNode(sceneNode('hidden-child'), 'hidden-frame');
    const host = document.createElement('div');
    const { provider } = makeProvider(graph);

    new CanvasAccessibilityController(host, provider).start();
    flushAllFrames();

    const frame = host.querySelector<HTMLElement>('[data-node-id="frame"]');
    expect(frame).not.toBeNull();
    expect(childOrder(host, 'frame')).toEqual(['first', 'second']);
    expect(host.querySelector('[data-node-id="hidden-frame"]')).toBeNull();
    expect(host.querySelector('[data-node-id="hidden-child"]')).toBeNull();
  });

  it('renames, moves, and hides nodes without replacing unaffected handles or rewriting descendants', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(sceneNode('frame', 'frame'));
    graph.addNode(
      sceneNode('rect-1', 'rect', { name: 'Rectangle', x: 20, y: 30 }),
      'frame',
    );
    graph.addNode(sceneNode('child'), 'rect-1');
    graph.addNode(sceneNode('stable'));
    const host = document.createElement('div');
    const { provider } = makeProvider(graph);
    const controller = new CanvasAccessibilityController(host, provider);
    controller.start();
    const original = host.querySelector('[data-node-id="rect-1"]');
    const child = host.querySelector('[data-node-id="child"]');
    const stable = host.querySelector('[data-node-id="stable"]');
    const upsert = vi.spyOn(SpatialMirrorDom.prototype, 'upsert');

    graph.updateNode('rect-1', { name: 'Renamed rectangle' });
    flushFrame();
    expect(host.querySelector('[aria-label="Renamed rectangle"]')).toBe(
      original,
    );
    expect(upsert).toHaveBeenCalledTimes(1);

    upsert.mockClear();
    graph.updateComponent('rect-1', 'transform', { x: 320, y: 280 });
    flushFrame();
    // The whole matrix, not a substring of it: an unrotated node's placement is
    // the identity basis plus its position, so this says the move landed AND
    // that nothing else did.
    expect((original as HTMLElement).style.transform).toBe(
      'matrix(1, 0, 0, 1, 320, 280)',
    );
    expect(host.querySelector('[data-node-id="child"]')).toBe(child);
    expect(upsert).toHaveBeenCalledTimes(1);

    graph.updateComponent('frame', 'appearance', { visible: false });
    flushFrame();
    expect(host.querySelector('[data-node-id="frame"]')).toBeNull();
    expect(host.querySelector('[data-node-id="rect-1"]')).toBeNull();
    expect(host.querySelector('[data-node-id="child"]')).toBeNull();
    expect(host.querySelector('[data-node-id="stable"]')).toBe(stable);
  });

  it('projects the canonical effective name of an instance root', () => {
    const { graph, instance } = componentInstanceScene();
    const host = document.createElement('div');
    const { provider } = makeProvider(
      graph,
      createTestComponentIndex(graph, 'page'),
    );

    new CanvasAccessibilityController(host, provider).start();
    expect(
      host
        .querySelector('[data-node-id="instance"]')
        ?.getAttribute('aria-label'),
    ).toBe('Button');

    graph.updateComponent(instance.id, 'instanceOverrides', {
      properties: [
        {
          layerPath: [],
          property: { kind: 'node-field', field: 'name' },
          value: { kind: 'value', value: 'Instance D' },
        },
      ],
    });
    flushFrame();
    expect(
      host
        .querySelector('[data-node-id="instance"]')
        ?.getAttribute('aria-label'),
    ).toBe('Instance D');
  });

  it('refreshes dependent instance roots when their component source changes', () => {
    const { graph, set } = componentInstanceScene();
    const components = createLiveTestComponentIndex(graph);
    const host = document.createElement('div');
    const { provider } = makeProvider(graph, components.reader);
    const controller = new CanvasAccessibilityController(host, provider);
    controller.start();

    graph.updateNode(set.id, { name: 'Primary Button' });
    components.notify({
      pageId: 'page',
      nodeIds: new Set([set.id]),
      componentSetIds: new Set([set.id]),
    });
    flushFrame();
    expect(
      host
        .querySelector('[data-node-id="instance"]')
        ?.getAttribute('aria-label'),
    ).toBe('Primary Button');

    controller.destroy();
    expect(components.unsubscribe).toHaveBeenCalledOnce();
  });

  it('reconciles dirty reparent, add, reveal, and remove branches while retaining live handles', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(sceneNode('left', 'frame'));
    graph.addNode(sceneNode('right', 'frame'));
    graph.addNode(sceneNode('moving', 'frame'), 'left');
    graph.addNode(sceneNode('grandchild'), 'moving');
    graph.addNode(sceneNode('hidden', 'frame', { visible: false }));
    graph.addNode(sceneNode('suppressed'), 'hidden');
    const host = document.createElement('div');
    const { provider } = makeProvider(graph);
    new CanvasAccessibilityController(host, provider).start();
    const moving = host.querySelector('[data-node-id="moving"]');
    const grandchild = host.querySelector('[data-node-id="grandchild"]');
    const left = host.querySelector('[data-node-id="left"]');

    graph.moveNode('moving', 'right');
    flushFrame();
    expect(host.querySelector('[data-node-id="moving"]')).toBe(moving);
    expect(host.querySelector('[data-node-id="grandchild"]')).toBe(grandchild);
    expect(moving?.parentElement?.parentElement).toBe(
      host.querySelector('[data-node-id="right"]'),
    );

    graph.batchUpdate(() => {
      graph.addNode(sceneNode('added', 'frame'), 'right');
      graph.addNode(sceneNode('added-child'), 'added');
    });
    flushFrame();
    expect(
      host.querySelector('[data-node-id="added-child"]')?.parentElement
        ?.parentElement,
    ).toBe(host.querySelector('[data-node-id="added"]'));

    graph.updateComponent('hidden', 'appearance', { visible: true });
    flushFrame();
    expect(
      host.querySelector('[data-node-id="suppressed"]')?.parentElement
        ?.parentElement,
    ).toBe(host.querySelector('[data-node-id="hidden"]'));

    graph.removeNode('moving');
    flushFrame();
    expect(host.querySelector('[data-node-id="moving"]')).toBeNull();
    expect(host.querySelector('[data-node-id="grandchild"]')).toBeNull();
    expect(host.querySelector('[data-node-id="left"]')).toBe(left);
  });

  it('places an indexed add in authoritative graph sibling order', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(sceneNode('frame', 'frame'));
    graph.addNode(sceneNode('first'), 'frame');
    graph.addNode(sceneNode('last'), 'frame');
    const host = document.createElement('div');
    const { provider } = makeProvider(graph);
    new CanvasAccessibilityController(host, provider).start();

    graph.addNode(sceneNode('inserted'), 'frame', 1);
    flushFrame();

    expect(childOrder(host, 'frame')).toEqual(['first', 'inserted', 'last']);
  });

  it('places an indexed reparent in authoritative graph sibling order', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(sceneNode('target', 'frame'));
    graph.addNode(sceneNode('first'), 'target');
    graph.addNode(sceneNode('last'), 'target');
    graph.addNode(sceneNode('source', 'frame'));
    graph.addNode(sceneNode('moving'), 'source');
    const host = document.createElement('div');
    const { provider } = makeProvider(graph);
    new CanvasAccessibilityController(host, provider).start();
    const moving = host.querySelector('[data-node-id="moving"]');

    graph.moveNode('moving', 'target', 1);
    flushFrame();

    expect(childOrder(host, 'target')).toEqual(['first', 'moving', 'last']);
    expect(host.querySelector('[data-node-id="moving"]')).toBe(moving);
  });

  it('applies same-parent reorderChildren without rebuilding handles', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(sceneNode('frame', 'frame'));
    graph.addNode(sceneNode('first'), 'frame');
    graph.addNode(sceneNode('second'), 'frame');
    graph.addNode(sceneNode('third'), 'frame');
    const host = document.createElement('div');
    const { provider } = makeProvider(graph);
    new CanvasAccessibilityController(host, provider).start();
    const handles = new Map(
      ['first', 'second', 'third'].map((id) => [
        id,
        host.querySelector(`[data-node-id="${id}"]`),
      ]),
    );
    const getChildIds = vi.spyOn(graph, 'getChildIds');
    getChildIds.mockClear();
    let dirtyOrder: string[] = [];
    graph.subscribeAll((dirtyIds) => {
      dirtyOrder = [...dirtyIds];
    });

    graph.reorderChildren('frame', ['third', 'second', 'first']);
    flushFrame();

    expect(dirtyOrder).toEqual(['third', 'second', 'first']);
    expect(childOrder(host, 'frame')).toEqual(['third', 'second', 'first']);
    expect(
      getChildIds.mock.calls.filter(([parentId]) => parentId === 'frame'),
    ).toHaveLength(1);
    for (const [id, handle] of handles) {
      expect(host.querySelector(`[data-node-id="${id}"]`)).toBe(handle);
    }
  });

  it('places multiple indexed additions from one batch in graph order', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(sceneNode('frame', 'frame'));
    graph.addNode(sceneNode('first'), 'frame');
    graph.addNode(sceneNode('last'), 'frame');
    const host = document.createElement('div');
    const { provider } = makeProvider(graph);
    new CanvasAccessibilityController(host, provider).start();

    graph.batchUpdate(() => {
      graph.addNode(sceneNode('second'), 'frame', 1);
      graph.addNode(sceneNode('third'), 'frame', 2);
    });
    flushFrame();

    expect(childOrder(host, 'frame')).toEqual([
      'first',
      'second',
      'third',
      'last',
    ]);
  });

  it('orders multiple indexed reparents while preserving the final source order', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(sceneNode('target', 'frame'));
    graph.addNode(sceneNode('first'), 'target');
    graph.addNode(sceneNode('last'), 'target');
    graph.addNode(sceneNode('source', 'frame'));
    graph.addNode(sceneNode('moving-one'), 'source');
    graph.addNode(sceneNode('moving-two'), 'source');
    graph.addNode(sceneNode('remaining'), 'source');
    const host = document.createElement('div');
    const { provider } = makeProvider(graph);
    new CanvasAccessibilityController(host, provider).start();

    graph.batchUpdate(() => {
      graph.moveNode('moving-one', 'target', 1);
      graph.moveNode('moving-two', 'target', 2);
    });
    flushFrame();

    expect(childOrder(host, 'target')).toEqual([
      'first',
      'moving-one',
      'moving-two',
      'last',
    ]);
    expect(childOrder(host, 'source')).toEqual(['remaining']);
  });

  it('orders batched root additions and a root-level indexed reorder', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(sceneNode('first', 'frame'));
    graph.addNode(sceneNode('last', 'frame'));
    const host = document.createElement('div');
    const { provider } = makeProvider(graph);
    new CanvasAccessibilityController(host, provider).start();

    graph.batchUpdate(() => {
      graph.addNode(sceneNode('second', 'frame'), null, 1);
      graph.addNode(sceneNode('third', 'frame'), null, 2);
    });
    flushFrame();
    expect(rootOrder(host)).toEqual(['first', 'second', 'third', 'last']);

    graph.moveNode('last', null, 0);
    flushFrame();
    expect(rootOrder(host)).toEqual(['last', 'first', 'second', 'third']);
  });

  it('skips a hidden sibling while ordering visible handles between anchors', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(sceneNode('frame', 'frame'));
    graph.addNode(sceneNode('first'), 'frame');
    graph.addNode(sceneNode('hidden', 'rect', { visible: false }), 'frame');
    graph.addNode(sceneNode('second'), 'frame');
    graph.addNode(sceneNode('third'), 'frame');
    const host = document.createElement('div');
    const { provider } = makeProvider(graph);
    new CanvasAccessibilityController(host, provider).start();

    graph.reorderChildren('frame', ['third', 'hidden', 'second', 'first']);
    flushFrame();

    expect(childOrder(host, 'frame')).toEqual(['third', 'second', 'first']);
    expect(host.querySelector('[data-node-id="hidden"]')).toBeNull();
  });

  it('reveals a hidden middle sibling at its authoritative graph position', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(sceneNode('frame', 'frame'));
    graph.addNode(sceneNode('first'), 'frame');
    graph.addNode(sceneNode('hidden', 'rect', { visible: false }), 'frame');
    graph.addNode(sceneNode('last'), 'frame');
    const host = document.createElement('div');
    const { provider } = makeProvider(graph);
    new CanvasAccessibilityController(host, provider).start();
    expect(childOrder(host, 'frame')).toEqual(['first', 'last']);

    graph.updateComponent('hidden', 'appearance', { visible: true });
    flushFrame();

    expect(childOrder(host, 'frame')).toEqual(['first', 'hidden', 'last']);
  });

  it('coalesces graph batches into one animation frame', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(sceneNode('one'));
    graph.addNode(sceneNode('two'));
    const host = document.createElement('div');
    const { provider } = makeProvider(graph);
    new CanvasAccessibilityController(host, provider).start();

    graph.updateNode('one', { name: 'One changed' });
    graph.updateNode('two', { name: 'Two changed' });

    expect(requestAnimationFrame).toHaveBeenCalledTimes(1);
    expect(host.querySelector('[aria-label="One changed"]')).toBeNull();
    flushFrame();
    expect(host.querySelector('[aria-label="One changed"]')).not.toBeNull();
    expect(host.querySelector('[aria-label="Two changed"]')).not.toBeNull();
  });

  it('updates a viewport in O(1) without upserting nodes or changing node styles', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(sceneNode('frame', 'frame'));
    graph.addNode(sceneNode('child'), 'frame');
    const host = document.createElement('div');
    const state = makeProvider(graph);
    new CanvasAccessibilityController(host, state.provider).start();
    const child = host.querySelector<HTMLElement>('[data-node-id="child"]')!;
    const transform = child.style.transform;
    const upsert = vi.spyOn(SpatialMirrorDom.prototype, 'upsert');

    state.setViewport({ x: 10, y: 20, scale: 2 });
    state.notify();

    expect(
      host.querySelector<HTMLElement>('[data-canvas-accessibility-scene]')
        ?.style.transform,
    ).toBe('translate(10px, 20px) scale(2)');
    expect(child.style.transform).toBe(transform);
    expect(upsert).not.toHaveBeenCalled();
    expect(requestAnimationFrame).not.toHaveBeenCalled();
  });

  it('reprojects contextual controls when only hover presentation changes', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(sceneNode('selected'));
    const host = document.createElement('div');
    const state = makeProvider(graph);
    new CanvasAccessibilityController(host, state.provider).start();
    state.setSelection(new Set(['selected']));
    state.notify();
    const setControls = vi.spyOn(
      SpatialMirrorDom.prototype,
      'setContextualControls',
    );

    state.setHovered('selected');
    state.notify();

    expect(setControls).toHaveBeenCalledTimes(1);
  });

  it('reprojects contextual controls when the active tool changes', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(sceneNode('selected'));
    const host = document.createElement('div');
    const state = makeProvider(graph);
    new CanvasAccessibilityController(host, state.provider).start();
    state.setSelection(new Set(['selected']));
    state.notify();
    const setControls = vi.spyOn(
      SpatialMirrorDom.prototype,
      'setContextualControls',
    );

    state.notify();
    expect(setControls).not.toHaveBeenCalled();
    state.setActiveTool('frame');
    state.notify();

    expect(setControls).toHaveBeenCalledTimes(1);
  });

  it('reprojects contextual controls when a child of the selection changes', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(sceneNode('parent', 'frame'));
    graph.addNode(sceneNode('child'), 'parent');
    graph.addNode(sceneNode('unrelated'));
    const host = document.createElement('div');
    const state = makeProvider(graph);
    new CanvasAccessibilityController(host, state.provider).start();
    state.setSelection(new Set(['parent']));
    state.notify();
    flushFrame();
    const setControls = vi.spyOn(
      SpatialMirrorDom.prototype,
      'setContextualControls',
    );

    graph.updateComponent('unrelated', 'transform', { x: 5 });
    flushFrame();
    expect(setControls).not.toHaveBeenCalled();
    graph.updateComponent('child', 'transform', { x: 5 });
    flushFrame();

    expect(setControls).toHaveBeenCalledTimes(1);
  });

  it('reprojects only selection and editing diagnostics whose runtime state changed', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(sceneNode('selected'));
    graph.addNode(sceneNode('editing'));
    graph.addNode(sceneNode('unaffected'));
    const host = document.createElement('div');
    const state = makeProvider(graph);
    new CanvasAccessibilityController(host, state.provider).start();
    const upsert = vi.spyOn(SpatialMirrorDom.prototype, 'upsert');

    state.setSelection(new Set(['selected']));
    state.setEditing('editing');
    state.notify();
    flushFrame();

    expect(upsert).toHaveBeenCalledTimes(2);
    expect(upsert.mock.calls.map(([descriptor]) => descriptor)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'selected',
          selected: true,
          editing: false,
        }),
        expect.objectContaining({
          id: 'editing',
          selected: false,
          editing: true,
        }),
      ]),
    );
    expect(
      upsert.mock.calls.some(([descriptor]) => descriptor.id === 'unaffected'),
    ).toBe(false);
  });

  it('reprojects selection controls when text editing visibility changes', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(sceneNode('text', 'text'));
    const host = document.createElement('div');
    const state = makeProvider(graph);
    new CanvasAccessibilityController(host, state.provider).start();

    state.setSelection(new Set(['text']));
    state.notify();
    expect(
      host.querySelectorAll('[aria-label$="resize handle"]'),
    ).not.toHaveLength(0);

    state.setEditing('text');
    state.notify();

    expect(host.querySelectorAll('[aria-label$="resize handle"]')).toHaveLength(
      0,
    );
    expect(host.querySelectorAll('[aria-label$="rotation"]')).toHaveLength(4);
  });

  it('carries live selection state to aria-selected across the reconcile path', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(sceneNode('rect', 'rect', { name: 'Rectangle' }));
    const host = document.createElement('div');
    const state = makeProvider(graph);
    new CanvasAccessibilityController(host, state.provider).start();
    const node = host.querySelector<HTMLElement>('[data-node-id="rect"]')!;
    expect(node.getAttribute('aria-selected')).toBe('false');

    state.setSelection(new Set(['rect']));
    state.notify();
    expect(canvasRoot(host).getAttribute('aria-busy')).toBe('true');
    expect(node.getAttribute('aria-selected')).toBe('false');
    flushFrame();
    expect(canvasRoot(host).hasAttribute('aria-busy')).toBe(false);

    expect(host.querySelector<HTMLElement>('[data-node-id="rect"]')).toBe(node);
    expect(node.getAttribute('aria-selected')).toBe('true');
    expect(node.hasAttribute('aria-description')).toBe(false);

    state.setSelection(new Set());
    state.notify();
    expect(canvasRoot(host).getAttribute('aria-busy')).toBe('true');
    expect(node.getAttribute('aria-selected')).toBe('true');
    flushFrame();
    expect(canvasRoot(host).hasAttribute('aria-busy')).toBe(false);

    expect(node.getAttribute('aria-selected')).toBe('false');
  });

  it('unsubscribes and rebuilds parent-first when the graph identity changes', () => {
    const first = createStandaloneSceneGraph();
    first.addNode(sceneNode('old'));
    const second = createStandaloneSceneGraph();
    second.addNode(sceneNode('new-parent', 'frame'));
    second.addNode(sceneNode('new-child'), 'new-parent');
    const subscribeToFirst = first.subscribeAll.bind(first);
    const firstUnsubscribe = vi.fn();
    const firstSubscribe = vi
      .spyOn(first, 'subscribeAll')
      .mockImplementation((listener) => {
        const unsubscribe = subscribeToFirst(listener);
        return () => {
          firstUnsubscribe();
          unsubscribe();
        };
      });
    const secondSubscribe = vi.spyOn(second, 'subscribeAll');
    const host = document.createElement('div');
    const state = makeProvider(first);
    new CanvasAccessibilityController(host, state.provider).start();
    state.setGraph(second);
    state.notify();

    expect(firstUnsubscribe).toHaveBeenCalledTimes(1);
    expect(firstSubscribe).toHaveBeenCalledTimes(1);
    expect(secondSubscribe).toHaveBeenCalledTimes(1);
    expect(host.querySelector('[data-node-id="old"]')).toBeNull();
    expect(
      host.querySelector('[data-node-id="new-child"]')?.parentElement
        ?.parentElement,
    ).toBe(host.querySelector('[data-node-id="new-parent"]'));

    first.updateNode('old', { name: 'Stale callback' });
    expect(requestAnimationFrame).not.toHaveBeenCalled();
    second.updateNode('new-child', { name: 'Live callback' });
    expect(requestAnimationFrame).toHaveBeenCalledTimes(1);
  });

  it('ignores a cancelled old-graph frame without consuming new-graph dirty work', () => {
    const first = createStandaloneSceneGraph();
    first.addNode(sceneNode('old'));
    const second = createStandaloneSceneGraph();
    second.addNode(sceneNode('new', 'rect', { name: 'New node' }));
    const host = document.createElement('div');
    const state = makeProvider(first);
    new CanvasAccessibilityController(host, state.provider).start();

    first.updateNode('old', { name: 'Queued old work' });
    const oldCallback = [...frameCallbacks.values()][0]!;
    state.setGraph(second);
    state.notify();
    second.updateNode('new', { name: 'Legitimate new work' });
    const newCallback = [...frameCallbacks.values()][0]!;
    expect(host.querySelector('[aria-label="Legitimate new work"]')).toBeNull();

    oldCallback(16);

    expect(host.querySelector('[aria-label="Legitimate new work"]')).toBeNull();
    newCallback(17);
    expect(
      host.querySelector('[aria-label="Legitimate new work"]'),
    ).not.toBeNull();
  });

  it('has idempotent start/destroy and ignores queued or stale callbacks after destroy', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(sceneNode('rect'));
    const graphSubscribe = vi.spyOn(graph, 'subscribeAll');
    const host = document.createElement('div');
    const state = makeProvider(graph);
    const controller = new CanvasAccessibilityController(host, state.provider);

    controller.start();
    controller.start();
    expect(graphSubscribe).toHaveBeenCalledTimes(1);
    expect(state.subscribe).toHaveBeenCalledTimes(1);
    expect(
      host.querySelectorAll('[data-canvas-accessibility-root]'),
    ).toHaveLength(1);

    graph.updateNode('rect', { name: 'Queued' });
    expect(requestAnimationFrame).toHaveBeenCalledTimes(1);
    expect(canvasRoot(host).getAttribute('aria-busy')).toBe('true');
    const staleCallback = [...frameCallbacks.values()][0]!;
    controller.destroy();
    controller.destroy();
    expect(frameCallbacks.size).toBe(0);
    state.notify();
    graph.updateNode('rect', { name: 'After destroy' });
    staleCallback(16);
    flushFrame();

    expect(cancelAnimationFrame).toHaveBeenCalledTimes(1);
    expect(state.unsubscribe).toHaveBeenCalledTimes(1);
    expect(host.querySelector('[data-canvas-accessibility-root]')).toBeNull();
    controller.start();
    expect(graphSubscribe).toHaveBeenCalledTimes(1);
  });

  it('keeps the mirror busy while a queued transform still exposes previous geometry', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(sceneNode('rect', 'rect', { x: 20, y: 30 }));
    const host = document.createElement('div');
    const { provider } = makeProvider(graph);
    const controller = new CanvasAccessibilityController(host, provider);
    controller.start();
    const root = canvasRoot(host);
    const node = host.querySelector<HTMLElement>('[data-node-id="rect"]')!;
    expect(root.hasAttribute('aria-busy')).toBe(false);
    expect(node.style.transform).toBe('matrix(1, 0, 0, 1, 20, 30)');
    expect(node.style.width).toBe('100px');
    const mutations = new MutationObserver(() => {});
    mutations.observe(root, {
      attributes: true,
      attributeFilter: ['aria-busy'],
    });

    graph.updateComponent('rect', 'transform', { x: 320, y: 280, width: 60 });
    graph.updateComponent('rect', 'transform', { x: 321 });
    graph.updateComponent('rect', 'transform', { x: 322 });

    expect(root.getAttribute('aria-busy')).toBe('true');
    expect(mutations.takeRecords()).toHaveLength(1);
    expect(frameCallbacks.size).toBe(1);
    expect(node.style.transform).toBe('matrix(1, 0, 0, 1, 20, 30)');
    expect(node.style.width).toBe('100px');
    flushFrame();
    expect(host.querySelector('[data-node-id="rect"]')).toBe(node);
    expect(node.style.transform).toBe('matrix(1, 0, 0, 1, 322, 280)');
    expect(node.style.width).toBe('60px');
    expect(root.hasAttribute('aria-busy')).toBe(false);
    expect(mutations.takeRecords()).toHaveLength(1);
    mutations.disconnect();
    controller.destroy();
  });

  it('keeps the mirror busy when the initial build completes before queued dirty publication', () => {
    installSteppingClock();
    const graph = createStandaloneSceneGraph();
    for (let index = 0; index < 3; index++)
      graph.addNode(sceneNode(`n${index}`));
    const host = document.createElement('div');
    const { provider } = makeProvider(graph);
    const controller = new CanvasAccessibilityController(host, provider);
    controller.start();
    const root = canvasRoot(host);
    const node = host.querySelector<HTMLElement>('[data-node-id="n0"]')!;
    const completeInitialBuild = [...frameCallbacks.values()][0]!;
    frameCallbacks.clear();
    graph.updateComponent('n0', 'transform', { x: 42 });

    completeInitialBuild(16);

    expect(materializedNodeIds(host).size).toBe(3);
    expect(root.getAttribute('aria-busy')).toBe('true');
    expect(node.style.transform).toBe('matrix(1, 0, 0, 1, 0, 0)');
    flushFrame();
    expect(node.style.transform).toBe('matrix(1, 0, 0, 1, 42, 0)');
    expect(root.hasAttribute('aria-busy')).toBe(false);
    controller.destroy();
  });

  it('keeps new graph publication busy when cancelled old build and dirty callbacks fire', () => {
    installSteppingClock();
    const first = createStandaloneSceneGraph();
    const second = createStandaloneSceneGraph();
    for (let index = 0; index < 3; index++) {
      first.addNode(sceneNode(`old-${index}`));
      second.addNode(sceneNode(`new-${index}`));
    }
    const host = document.createElement('div');
    const state = makeProvider(first);
    const controller = new CanvasAccessibilityController(host, state.provider);
    controller.start();
    first.updateComponent('old-0', 'transform', { x: 20 });
    const staleCallbacks = [...frameCallbacks.values()];

    state.setGraph(second);
    state.notify();
    second.updateComponent('new-0', 'transform', { x: 42 });
    const root = canvasRoot(host);
    const node = host.querySelector<HTMLElement>('[data-node-id="new-0"]')!;
    for (const callback of staleCallbacks) callback(16);

    expect(root.getAttribute('aria-busy')).toBe('true');
    expect(node.style.transform).toBe('matrix(1, 0, 0, 1, 0, 0)');
    expect(host.querySelector('[data-node-id="old-0"]')).toBeNull();
    flushAllFrames();
    expectMirrorMatchesGraph(host, second);
    expect(node.style.transform).toBe('matrix(1, 0, 0, 1, 42, 0)');
    expect(root.hasAttribute('aria-busy')).toBe(false);
    controller.destroy();
  });

  it('exposes aria-busy while a chunked build runs and clears it on completion', () => {
    installSteppingClock();
    const graph = createStandaloneSceneGraph();
    for (let i = 0; i < 6; i++) graph.addNode(sceneNode(`n${i}`));
    const host = document.createElement('div');
    const { provider } = makeProvider(graph);

    new CanvasAccessibilityController(host, provider).start();

    // The first chunk did bounded work and yielded — the build is not complete.
    const root = canvasRoot(host);
    expect(root.getAttribute('aria-busy')).toBe('true');
    expect(materializedNodeIds(host).size).toBeLessThan(6);

    flushAllFrames();

    expect(root.hasAttribute('aria-busy')).toBe(false);
    expectMirrorMatchesGraph(host, graph);
  });

  it('keeps the selection contextual controls when an unrelated node changes mid-build', () => {
    installSteppingClock();
    const graph = createStandaloneSceneGraph();
    graph.addNode(sceneNode('selected', 'rect', { name: 'Selected target' }));
    for (let i = 0; i < 15; i++) graph.addNode(sceneNode(`other-${i}`));
    const host = document.createElement('div');
    const state = makeProvider(graph);
    state.setSelection(new Set(['selected']));

    new CanvasAccessibilityController(host, state.provider).start();

    // The selected branch is prioritized, so its handles are projected on the
    // first (partial) chunk while the build is still running.
    expect(canvasRoot(host).getAttribute('aria-busy')).toBe('true');
    const projected = contextualControlCount(host);
    expect(projected).toBeGreaterThan(0);

    // An UNRELATED (non-selected) node changes mid-build. The dirty flush folds
    // into a fresh rebuild that clears the whole mirror — including the
    // screen-space contextual layer — so the selection's handles MUST be
    // repopulated even though no dirty id is in the selection.
    graph.updateNode('other-0', { name: 'Unrelated change' });
    flushAllFrames();

    expect(canvasRoot(host).hasAttribute('aria-busy')).toBe(false);
    expect(contextualControlCount(host)).toBe(projected);
  });

  it('materializes the selected branch first so it is present before the build completes', () => {
    installSteppingClock();
    const graph = createStandaloneSceneGraph();
    for (let i = 0; i < 6; i++) graph.addNode(sceneNode(`early-${i}`));
    graph.addNode(sceneNode('selected', 'rect', { name: 'Selected target' }));
    const host = document.createElement('div');
    const state = makeProvider(graph);
    state.setSelection(new Set(['selected']));

    new CanvasAccessibilityController(host, state.provider).start();

    // Declared LAST in graph order, but its branch is prioritized, so it exists
    // in the very first (partial) chunk — the readiness a name query relies on.
    expect(canvasRoot(host).getAttribute('aria-busy')).toBe('true');
    expect(host.querySelector('[aria-label="Selected target"]')).not.toBeNull();

    flushAllFrames();
    expectMirrorMatchesGraph(host, graph);
  });

  it('folds a rename during a pending build into the result with no duplicate element', () => {
    installSteppingClock();
    const graph = createStandaloneSceneGraph();
    graph.addNode(sceneNode('frame', 'frame'));
    for (let i = 0; i < 6; i++) graph.addNode(sceneNode(`child-${i}`), 'frame');
    const host = document.createElement('div');
    const { provider } = makeProvider(graph);
    new CanvasAccessibilityController(host, provider).start();
    expect(canvasRoot(host).getAttribute('aria-busy')).toBe('true');

    // A rename lands while chunks are still pending.
    graph.updateNode('child-4', { name: 'Renamed child' });
    flushAllFrames();

    expect(host.querySelectorAll('[data-node-id="child-4"]')).toHaveLength(1);
    expect(
      host
        .querySelector('[aria-label="Renamed child"]')
        ?.getAttribute('data-node-id'),
    ).toBe('child-4');
    expect(canvasRoot(host).hasAttribute('aria-busy')).toBe(false);
    expectMirrorMatchesGraph(host, graph);
  });

  it('reconciles reparent, reveal, and delete during a pending build without duplicates', () => {
    installSteppingClock();
    const graph = createStandaloneSceneGraph();
    graph.addNode(sceneNode('left', 'frame'));
    graph.addNode(sceneNode('right', 'frame'));
    for (let i = 0; i < 4; i++) graph.addNode(sceneNode(`left-${i}`), 'left');
    graph.addNode(sceneNode('moving', 'frame'), 'left');
    graph.addNode(sceneNode('hidden', 'frame', { visible: false }));
    graph.addNode(sceneNode('doomed'));
    const host = document.createElement('div');
    const { provider } = makeProvider(graph);
    new CanvasAccessibilityController(host, provider).start();
    expect(canvasRoot(host).getAttribute('aria-busy')).toBe('true');

    // A burst of structural edits while the build is mid-flight.
    graph.moveNode('moving', 'right');
    graph.updateComponent('hidden', 'appearance', { visible: true });
    graph.removeNode('doomed');
    flushAllFrames();

    expect(host.querySelector('[data-node-id="doomed"]')).toBeNull();
    expect(
      host.querySelector('[data-node-id="moving"]')?.parentElement
        ?.parentElement,
    ).toBe(host.querySelector('[data-node-id="right"]'));
    expect(host.querySelector('[data-node-id="hidden"]')).not.toBeNull();
    expectMirrorMatchesGraph(host, graph);
  });

  it('materializes exactly the visible active-page semantic count, excluding hidden branches', () => {
    installSteppingClock();
    const graph = createStandaloneSceneGraph();
    graph.addNode(sceneNode('frame', 'frame'));
    graph.addNode(sceneNode('visible-child'), 'frame');
    graph.addNode(sceneNode('hidden-frame', 'frame', { visible: false }));
    graph.addNode(sceneNode('suppressed'), 'hidden-frame');
    graph.addNode(sceneNode('root-rect'));
    const host = document.createElement('div');
    const { provider } = makeProvider(graph);
    new CanvasAccessibilityController(host, provider).start();

    flushAllFrames();

    // frame + visible-child + root-rect (hidden-frame and its child are excluded).
    expect(materializedNodeIds(host).size).toBe(3);
    expectMirrorMatchesGraph(host, graph);
  });

  it('writes exactly one node style for a single-node update and none for a viewport change', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(sceneNode('frame', 'frame'));
    graph.addNode(sceneNode('child'), 'frame');
    const host = document.createElement('div');
    const state = makeProvider(graph);
    // No stepping clock here: the tiny build completes synchronously in start().
    new CanvasAccessibilityController(host, state.provider).start();
    const child = host.querySelector<HTMLElement>('[data-node-id="child"]')!;
    const upsert = vi.spyOn(SpatialMirrorDom.prototype, 'upsert');

    // A single-node update writes exactly one node's style.
    graph.updateComponent('child', 'transform', { x: 42, y: 7 });
    flushFrame();
    expect(upsert).toHaveBeenCalledTimes(1);
    expect(upsert.mock.calls[0]![0].id).toBe('child');
    const settledTransform = child.style.transform;
    expect(settledTransform).toBe('matrix(1, 0, 0, 1, 42, 7)');

    // A viewport change writes zero node styles — the node transform is untouched.
    upsert.mockClear();
    state.setViewport({ x: 10, y: 20, scale: 2 });
    state.notify();
    expect(upsert).not.toHaveBeenCalled();
    expect(child.style.transform).toBe(settledTransform);
    expect(
      host.querySelector<HTMLElement>('[data-canvas-accessibility-scene]')
        ?.style.transform,
    ).toBe('translate(10px, 20px) scale(2)');
  });
});
