import { afterEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  DEFAULT_FLEX_LAYOUT,
} from '@repo/engine/layout';
import { buildTextDocFragment, createNode } from '@repo/engine/nodes';
import { createSetPropertyIntent } from '@repo/engine/operations';
import { LocalScene } from '@repo/engine/scene';
import {
  createStandaloneSceneGraph,
  createTestComponentIndex,
} from '@repo/engine/testing';
import {
  LayoutLiveEditSession,
  SceneGeometrySystem,
} from '../../src/systems/SceneGeometryProjection';
import { setActiveTextLayoutMetricsProvider } from '../../src/text-metrics';
import type { CanvasStateProvider } from '../../src/types';
import { drainNodeChanges } from '../_nodeChanges';

const WIDTH = 800;
const NARROW_HEIGHT = 40;
const WIDE_HEIGHT = 20;

afterEach(() => setActiveTextLayoutMetricsProvider(null));

/** A settled column of Fill texts that wrap onto a second line once padded. */
function textColumn(contents: readonly string[]) {
  const graph = createStandaloneSceneGraph();
  const column = createNode('frame', {
    transform: { width: WIDTH, height: contents.length * WIDE_HEIGHT },
    children: {
      clipContent: false,
      flexLayout: {
        ...DEFAULT_FLEX_LAYOUT,
        direction: 'vertical',
        sizing: { horizontal: 'fixed', vertical: 'hug' },
        padding: { top: 0, right: 0, bottom: 0, left: 0 },
        distribution: { mode: 'packed', gap: 0 },
      },
    },
  });
  graph.addNode(column);
  const textIds = contents.map((content, index) => {
    const text = createNode('text', {
      transform: { y: index * WIDE_HEIGHT, width: WIDTH, height: WIDE_HEIGHT },
      layoutChild: {
        ...DEFAULT_FLEX_ITEM_LAYOUT,
        sizing: { horizontal: 'fill', vertical: 'fixed' },
      },
    });
    text.components.text!.autoResize = 'auto-height';
    text.components.text!.doc = buildTextDocFragment([
      { runs: [{ text: content, marks: [] }] },
    ]);
    graph.addNode(text, column.id);
    return text.id;
  });
  setActiveTextLayoutMetricsProvider({
    internFont: () => 0,
    measureText: ({ revision, boxWidth }) => ({
      revision,
      logicalSize: {
        width: boxWidth,
        height: boxWidth < WIDTH ? NARROW_HEIGHT : WIDE_HEIGHT,
      },
      firstLine: { blockSize: 20, baselineFromTop: 16 },
    }),
  });

  const localScene = new LocalScene(graph);
  const listeners = new Set<() => void>();
  const components = createTestComponentIndex(graph);
  const state = {
    getGraph: () => graph,
    getActivePageId: () => 'page',
    getComponentIndex: () => components,
    getEditingState: () => ({ nodeId: null }),
    commitEphemeral: (write: () => void) => graph.batchUpdate(write),
    commit: async (_label: string, action: (scene: typeof graph) => void) =>
      graph.batchUpdate(() => action(graph)),
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  } as unknown as CanvasStateProvider;

  const pending = new Set(['__all__']);
  const system = new SceneGeometrySystem();
  system.init({
    state,
    localScene,
    dirtyTracker: { markNode: (id: string) => pending.add(id) },
  } as never);
  /** Run frames until the canvas would go back to sleep. */
  const settle = () => {
    for (let index = 0; index < 60; index += 1) {
      const { nodes: changed, nodeTouches } = drainNodeChanges(graph);
      const nodes = new Set([...pending, ...changed]);
      pending.clear();
      if (nodes.size === 0) return;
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
    }
    throw new Error('text geometry never settled');
  };
  settle();
  const setPadding = (left: number) =>
    createSetPropertyIntent(
      { kind: 'node', nodeId: column.id },
      { kind: 'component-field', component: 'children', path: ['flexLayout'] },
      {
        ...column.components.children!.flexLayout!,
        padding: { top: 0, right: 0, bottom: 0, left },
      },
    );
  return {
    graph,
    localScene,
    state,
    settle,
    setPadding,
    textIds,
    columnId: column.id,
    notify: () => listeners.forEach((listener) => listener()),
    padding: () =>
      graph.getNode(column.id)!.components.children!.flexLayout!.padding.left,
    box: (id: string) => localScene.getEffectiveNode(id)!.components.transform,
    destroy: () => {
      system.destroy();
      graph.destroy();
    },
  };
}

const MANY_TEXTS = Array.from({ length: 60 }, (_, index) =>
  `Paragraph ${index}. `.repeat(20),
);
// One document over the 4 KiB a single synchronous request may measure.
const WITH_LONG_TEXT = ['Heading', 'x'.repeat(5000), 'Footer'];

describe('a layout edit that reaches more text than one pass measures', () => {
  it('commits and lets later frames measure the rest', async () => {
    const f = textColumn(MANY_TEXTS);
    try {
      const session = new LayoutLiveEditSession(f);
      session.begin();
      session.preview([f.setPadding(100)]);
      await session.commit('Edit padding');
      expect(f.padding()).toBe(100);

      f.settle();
      for (const [index, id] of f.textIds.entries())
        expect(f.box(id)).toMatchObject({
          x: 100,
          y: index * NARROW_HEIGHT,
          width: WIDTH - 100,
          height: NARROW_HEIGHT,
        });
      expect(f.box(f.columnId).height).toBe(f.textIds.length * NARROW_HEIGHT);
    } finally {
      f.destroy();
    }
  });

  it('commits around a text no single request may measure, which keeps its height', async () => {
    const f = textColumn(WITH_LONG_TEXT);
    try {
      const session = new LayoutLiveEditSession(f);
      session.begin();
      session.preview([f.setPadding(100)]);
      await session.commit('Edit padding');
      expect(f.padding()).toBe(100);

      f.settle();
      expect(f.textIds.map((id) => f.box(id))).toMatchObject([
        { y: 0, width: 700, height: NARROW_HEIGHT },
        { y: 40, width: 700, height: WIDE_HEIGHT },
        { y: 60, width: 700, height: NARROW_HEIGHT },
      ]);
    } finally {
      f.destroy();
    }
  });

  it('previews what it measured and survives a document change mid-gesture', async () => {
    const f = textColumn(WITH_LONG_TEXT);
    try {
      const session = new LayoutLiveEditSession(f);
      session.begin();
      session.preview([f.setPadding(100)]);
      expect(f.box(f.textIds[0]!)).toMatchObject({ x: 100, width: 700 });

      f.notify();
      await session.commit('Edit padding');
      expect(f.padding()).toBe(100);
    } finally {
      f.destroy();
    }
  });

  it('leaves nothing behind when cancelled while text is still owed', () => {
    const f = textColumn(MANY_TEXTS);
    try {
      const boxes = () => [f.columnId, ...f.textIds].map((id) => f.box(id));
      const before = boxes();
      const session = new LayoutLiveEditSession(f);
      session.begin();
      session.preview([f.setPadding(100)]);
      expect(boxes()).not.toEqual(before);

      session.cancel();
      f.settle();
      expect(f.padding()).toBe(0);
      expect(boxes()).toEqual(before);
    } finally {
      f.destroy();
    }
  });
});
