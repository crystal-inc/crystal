import { afterEach, expect, it } from 'vitest';
import {
  DEFAULT_FLEX_LAYOUT,
  DEFAULT_FLEX_ITEM_LAYOUT,
} from '@repo/engine/layout';
import {
  buildTextDocFragment,
  createNode,
  createInstanceNode,
} from '@repo/engine/nodes';
import { LocalScene } from '@repo/engine/scene';
import {
  createStandaloneSceneGraph,
  createTestComponentIndex,
} from '@repo/engine/testing';
import { SceneGeometrySystem } from '../../src/systems/SceneGeometryProjection';
import { setActiveTextLayoutMetricsProvider } from '../../src/text-metrics';
import { drainNodeChanges } from '../_nodeChanges';

// Wrapping text starts at its authored width, then fills a wider section.
// Remote inserts leave derived boxes private, as MCP-authored content does.
function wrappingSections(measuredHeight: number) {
  const graph = createStandaloneSceneGraph();
  const root = createNode('frame', {
    transform: { width: 800, height: 7 },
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
  root.id = 'root';
  graph.addNode(root);
  const textIds: string[] = [];
  for (let index = 0; index < 40; index += 1) {
    const section = createNode('frame', {
      transform: { width: 100, height: 7 },
      children: { flexLayout: root.components.children!.flexLayout! },
      layoutChild: {
        ...DEFAULT_FLEX_ITEM_LAYOUT,
        sizing: { horizontal: 'fill', vertical: 'fixed' },
      },
    });
    section.id = `section-${String(index).padStart(2, '0')}`;
    graph.addNode(section, root.id);
    const text = createNode('text', {
      transform: { width: 100, height: 7 },
      layoutChild: {
        ...DEFAULT_FLEX_ITEM_LAYOUT,
        sizing: { horizontal: 'fill', vertical: 'fixed' },
      },
    });
    text.id = `text-${String(index).padStart(2, '0')}`;
    text.components.text!.autoResize = 'auto-height';
    text.components.text!.doc = buildTextDocFragment([
      { runs: [{ text: 'A wrapping paragraph. '.repeat(6), marks: [] }] },
    ]);
    graph.addNode(text, section.id);
    textIds.push(text.id);
  }
  const scene = new LocalScene(graph);
  const pending = new Set(['__all__']);
  let geometryPending = false;
  let projectionEnabled = true;
  // Match useCanvasEngine: a LocalScene change requests a whole-scene resync.
  const unsubscribe = scene.subscribe(() => pending.add('__all__'));
  let measuredBytes = 0;
  setActiveTextLayoutMetricsProvider({
    internFont: () => 0,
    measureText: ({ revision, boxWidth, document }) => {
      measuredBytes += document.byteLength;
      const height = boxWidth < 800 ? 100 : measuredHeight;
      return {
        revision,
        logicalSize: { width: 800, height },
        firstLine: { blockSize: 20, baselineFromTop: 16 },
      };
    },
  });
  const system = new SceneGeometrySystem();
  system.init({
    state: {
      getGraph: () => graph,
      canProjectDerivedGeometry: () => projectionEnabled,
      getEditingState: () => ({ nodeId: null }),
      commitEphemeral: (write: () => void) => graph.batchUpdate(write),
    },
    localScene: scene,
    dirtyTracker: {
      markNode: (id: string) => pending.add(id),
      markGeometryPending: () => {
        geometryPending = true;
      },
    },
  } as never);
  const frame = () => {
    const { nodes: changed, nodeTouches } = drainNodeChanges(graph);
    const nodes = new Set([...pending, ...changed]);
    pending.clear();
    const owedGeometry = geometryPending;
    geometryPending = false;
    if (nodes.size === 0 && !owedGeometry) return false;
    measuredBytes = 0;
    system.update({
      nodes,
      nodeTouches,
      geometryPending: owedGeometry,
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
  return {
    graph,
    scene,
    system,
    textIds,
    frame,
    setProjectionEnabled(enabled: boolean) {
      projectionEnabled = enabled;
    },
    destroy() {
      unsubscribe();
      system.destroy();
      scene.clearAll();
    },
  };
}

afterEach(() => setActiveTextLayoutMetricsProvider(null));

it.each([
  { measuredHeight: 20, rootHeight: 800 },
  { measuredHeight: 20.25, rootHeight: 810 },
])(
  'finishes wrapping text across frame budgets at $measuredHeight height and returns to idle without changing the document',
  ({ measuredHeight, rootHeight }) => {
    const fixture = wrappingSections(measuredHeight);
    try {
      settle(fixture.frame);
      expect(fixture.system.getDiagnostics()).toEqual([]);
      for (const id of fixture.textIds) {
        expect(
          fixture.scene.getEffectiveNode(id)!.components.transform,
        ).toMatchObject({ width: 800, height: measuredHeight });
        expect(fixture.graph.getNode(id)!.components.transform).toMatchObject({
          width: 100,
          height: 7,
        });
      }
      expect(
        fixture.scene.getEffectiveNode('root')!.components.transform.height,
      ).toBe(rootHeight);
    } finally {
      fixture.destroy();
    }
  },
);

function settle(frame: () => boolean): void {
  for (let index = 0; index < 40; index += 1) {
    if (!frame()) return;
  }
  throw new Error('derived text geometry never settled');
}

it('restarts wrapping from a new authored width after a budgeted layout has settled', () => {
  const fixture = wrappingSections(20);
  try {
    settle(fixture.frame);
    fixture.graph.updateComponent('root', 'transform', { width: 600 });
    settle(fixture.frame);
    for (const id of fixture.textIds) {
      expect(
        fixture.scene.getEffectiveNode(id)!.components.transform,
      ).toMatchObject({ width: 600, height: 100 });
    }
    expect(
      fixture.scene.getEffectiveNode('root')!.components.transform.height,
    ).toBe(4000);
    fixture.graph.updateComponent('root', 'transform', { width: 800 });
    settle(fixture.frame);
    for (const id of fixture.textIds) {
      expect(
        fixture.scene.getEffectiveNode(id)!.components.transform,
      ).toMatchObject({ width: 800, height: 20 });
    }
    expect(
      fixture.scene.getEffectiveNode('root')!.components.transform.height,
    ).toBe(800);
  } finally {
    fixture.destroy();
  }
});

it('uses a changed component source on another page when resuming private geometry', () => {
  const source = createStandaloneSceneGraph();
  const set = createNode('frame', {
    componentSet: { defaultVariantId: 'variant', variantAxes: [] },
  });
  set.id = 'set';
  source.addNode(set);
  const variant = createNode('frame', {
    componentVariant: { coordinates: {} },
    transform: { width: 40, height: 20 },
  });
  variant.id = 'variant';
  source.addNode(variant, set.id);
  const sourceIndex = createTestComponentIndex(source, 'source');
  const components = {
    ...sourceIndex,
    resolveComponentSet: () =>
      sourceIndex.resolveComponentSet({ pageId: 'source', nodeId: set.id }),
  };
  const graph = createStandaloneSceneGraph();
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
  graph.addNode(parent);
  const instance = createInstanceNode({
    componentSetId: set.id,
    variantId: variant.id,
    transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
  });
  graph.addNode(instance, parent.id);
  const scene = new LocalScene(graph);
  const system = new SceneGeometrySystem();
  system.init({
    localScene: scene,
    state: {
      getGraph: () => graph,
      getActivePageId: () => 'view',
      getComponentIndex: () => components,
      getEditingState: () => ({ nodeId: null }),
      commitEphemeral: (write: () => void) => graph.batchUpdate(write),
    },
  } as never);
  try {
    system.update();
    expect(scene.getEffectiveNode(parent.id)!.components.transform.width).toBe(
      40,
    );
    const before = graph.getVersion();
    source.updateComponent(variant.id, 'transform', { width: 80 });
    expect(graph.getVersion()).toBe(before);
    // Foreign source invalidation requests a resync without a local graph edit.
    system.update({
      nodes: new Set(['__all__']),
      nodeTouches: new Map(),
    } as never);
    expect(scene.getEffectiveNode(parent.id)!.components.transform.width).toBe(
      80,
    );
    expect(graph.getNode(parent.id)!.components.transform.width).toBe(10);
  } finally {
    system.destroy();
    scene.clearAll();
  }
});

it('keeps fractional derived sizes through a projection pause and resume', () => {
  const fixture = wrappingSections(20.25);
  try {
    settle(fixture.frame);
    const id = 'section-04';
    expect(
      fixture.scene.getEffectiveNode(id)!.components.transform,
    ).toMatchObject({
      y: 81,
      height: 20.25,
    });
    fixture.setProjectionEnabled(false);
    fixture.graph.updateComponent(id, 'transform', { y: 81 });
    fixture.frame();
    fixture.setProjectionEnabled(true);
    fixture.system.update();
    expect(fixture.system.getDiagnostics()).toEqual([]);
    expect(
      fixture.scene.getEffectiveNode(id)!.components.transform.height,
    ).toBe(20.25);
    expect(fixture.graph.getNode(id)!.components.transform.height).toBe(7);
  } finally {
    fixture.destroy();
  }
});
