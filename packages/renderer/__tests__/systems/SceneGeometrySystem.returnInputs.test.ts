import { expect, it } from 'vitest';
import {
  buildTextDocFragment,
  createInstanceNode,
  createNode,
} from '@repo/engine/nodes';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import { LocalScene, type ComponentIndexChange } from '@repo/engine/scene';
import {
  createStandaloneSceneGraph,
  createTestComponentIndex,
} from '@repo/engine/testing';
import { DirtyTracker } from '../../src/core/DirtyTracker';
import {
  SceneGeometryProjection,
  SceneGeometrySystem,
} from '../../src/systems/SceneGeometryProjection';
import { clearTextIntrinsicMetricsCache } from '../../src/systems/sceneGeometry/textIntrinsicSize';
import type { TextLayoutMetricsProvider } from '../../src/text-metrics/types';
import { fixtureState } from './invariants/_fixedFreeGeometryFixture';

function pages() {
  const view = createStandaloneSceneGraph();
  const source = createStandaloneSceneGraph();
  let active = view;
  let height = 20;
  const metrics: TextLayoutMetricsProvider = {
    internFont: () => 0,
    measureText: ({ revision }) => ({
      revision,
      logicalSize: { width: 80, height },
      firstLine: { blockSize: 20, baselineFromTop: 16 },
    }),
  };
  const index = createTestComponentIndex(source, 'source');
  const listeners = new Set<(change: ComponentIndexChange) => void>();
  const components = {
    ...index,
    resolveComponentSet: () =>
      index.resolveComponentSet({ pageId: 'source', nodeId: 'set' }),
    subscribeComponentIndex(listener: (change: ComponentIndexChange) => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const scene = new LocalScene(view);
  const state = {
    ...fixtureState(
      view,
      () => null,
      () => true,
    ),
    getGraph: () => active,
    getActivePageId: () => (active === view ? 'view' : 'source'),
    getComponentIndex: () => components,
    commitEphemeral: (write: () => void) => active.batchUpdate(write),
  };
  const system = new SceneGeometrySystem(
    new SceneGeometryProjection({ textLayoutMetrics: metrics }),
  );
  const tracker = new DirtyTracker(state);
  system.init({
    state,
    localScene: scene,
    dirtyTracker: tracker,
    requestRender() {},
  } as never);
  const show = (graph: typeof view) => {
    active = graph;
    scene.rebind(graph);
    tracker.markAll();
    system.update(tracker.flush());
  };
  return {
    view,
    source,
    scene,
    show,
    fontArrived() {
      height = 60;
      clearTextIntrinsicMetricsCache(metrics);
    },
    sourceChanged(id: string) {
      for (const listener of listeners)
        listener({
          pageId: 'source',
          componentSetIds: new Set(['set']),
          dependentInstances: [{ pageId: 'view', nodeId: id }],
        });
    },
    close() {
      system.destroy();
      tracker.dispose();
      scene.clearAll();
      view.destroy();
      source.destroy();
    },
  };
}

it('remeasures text when a new face reached the renderer just before leaving the page', () => {
  const p = pages();
  try {
    const text = createNode('text', { transform: { width: 80, height: 7 } });
    text.components.text!.autoResize = 'auto-height';
    text.components.text!.doc = buildTextDocFragment([
      { runs: [{ text: 'Hello', marks: [] }] },
    ]);
    p.view.addNode(text);
    p.show(p.view);
    const height = () =>
      p.scene.getEffectiveNode(text.id)!.components.transform.height;
    expect(height()).toBe(20);
    p.fontArrived();
    p.show(p.source);
    p.show(p.view);
    expect(height()).toBe(60);
  } finally {
    p.close();
  }
});

it('applies an instance source change received between the last layout and a page switch', () => {
  const p = pages();
  try {
    const set = createNode('frame', {
      componentSet: { defaultVariantId: 'variant', variantAxes: [] },
    });
    set.id = 'set';
    p.source.addNode(set);
    const variant = createNode('frame', {
      componentVariant: { coordinates: {} },
      transform: { width: 40, height: 20 },
    });
    variant.id = 'variant';
    p.source.addNode(variant, set.id);
    const parent = createNode('frame', {
      transform: { width: 10, height: 10 },
      children: {
        flexLayout: {
          ...DEFAULT_FLEX_LAYOUT,
          padding: { top: 0, right: 0, bottom: 0, left: 0 },
          distribution: { mode: 'packed', gap: 0 },
        },
      },
    });
    p.view.addNode(parent);
    const instance = createInstanceNode({
      componentSetId: set.id,
      variantId: variant.id,
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    });
    p.view.addNode(instance, parent.id);
    p.show(p.view);
    const width = () =>
      p.scene.getEffectiveNode(parent.id)!.components.transform.width;
    expect(width()).toBe(40);
    p.source.updateComponent(variant.id, 'transform', { width: 80 });
    p.sourceChanged(instance.id);
    p.show(p.source);
    p.show(p.view);
    expect(width()).toBe(80);
  } finally {
    p.close();
  }
});
