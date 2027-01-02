import { afterEach, expect, it } from 'vitest';
import type { NodeComponents } from '@repo/engine/nodes';
import {
  DEFAULT_FLEX_LAYOUT,
  DEFAULT_FLEX_ITEM_LAYOUT,
} from '@repo/engine/layout';
import { buildTextDocFragment, createNode } from '@repo/engine/nodes';
import { LocalScene } from '@repo/engine/scene';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { SceneGeometrySystem } from '../../src/systems/SceneGeometryProjection';
import { clearTextIntrinsicMetricsCache } from '../../src/systems/sceneGeometry/textIntrinsicSize';
import {
  setActiveTextLayoutMetricsProvider,
  type TextLayoutMetricsProvider,
} from '../../src/text-metrics';
import { drainNodeChanges } from '../_nodeChanges';

const TEXTS = 60;

/**
 * One page-wide layout tree of wrapping text, the shape of an imported web
 * page, whose face changes once everything has settled, as a document font
 * arriving after the first projection does.
 */
function fontArrival() {
  const graph = createStandaloneSceneGraph();
  const column = {
    ...DEFAULT_FLEX_LAYOUT,
    direction: 'vertical' as const,
    sizing: { horizontal: 'fixed' as const, vertical: 'hug' as const },
    padding: { top: 0, right: 0, bottom: 0, left: 0 },
    distribution: { mode: 'packed' as const, gap: 0 },
  };
  const root = createNode('frame', {
    transform: { width: 800, height: 7 },
    children: { flexLayout: column },
  });
  root.id = 'root';
  graph.addNode(root);
  const textIds: string[] = [];
  for (let index = 0; index < TEXTS; index += 1) {
    const section = createNode('frame', {
      transform: { width: 800, height: 7 },
      children: {
        flexLayout: {
          ...column,
          sizing: { horizontal: 'fixed', vertical: 'hug' },
        },
      },
      layoutChild: {
        ...DEFAULT_FLEX_ITEM_LAYOUT,
        sizing: { horizontal: 'fill', vertical: 'hug' },
      },
    });
    section.id = `section-${String(index).padStart(2, '0')}`;
    graph.addNode(section, root.id);
    const text = createNode('text', {
      transform: { width: 800, height: 7 },
      layoutChild: {
        ...DEFAULT_FLEX_ITEM_LAYOUT,
        sizing: { horizontal: 'fill', vertical: 'hug' },
      },
    });
    text.id = `text-${String(index).padStart(2, '0')}`;
    text.components.text!.autoResize = 'auto-height';
    text.components.text!.doc = buildTextDocFragment([
      { runs: [{ text: `Paragraph ${index}. `.repeat(8), marks: [] }] },
    ]);
    graph.addNode(text, section.id);
    textIds.push(text.id);
  }
  const scene = new LocalScene(graph);
  let lineHeight = 20;
  let measuredBytes = 0;
  const provider: TextLayoutMetricsProvider = {
    internFont: () => 0,
    measureText: ({ revision, document }) => {
      measuredBytes += document.byteLength;
      return {
        revision,
        logicalSize: { width: 800, height: lineHeight },
        firstLine: { blockSize: lineHeight, baselineFromTop: 16 },
      };
    },
  };
  setActiveTextLayoutMetricsProvider(provider);
  const pending = new Map<string, Set<keyof NodeComponents> | null>([
    ['__all__', null],
  ]);
  const system = new SceneGeometrySystem();
  system.init({
    state: {
      getGraph: () => graph,
      getEditingState: () => ({ nodeId: null }),
      commitEphemeral: (write: () => void) => graph.batchUpdate(write),
    },
    localScene: scene,
    dirtyTracker: {
      markNode: (id: string) => pending.set(id, null),
      markNodeComponents: (id: string, keys: (keyof NodeComponents)[]) =>
        pending.set(id, new Set(keys)),
    },
  } as never);
  let fontOnly = new Set<string>();
  /** One frame; reports whether it ran a projection. */
  const frame = (): boolean | null => {
    const { nodes, nodeTouches } = drainNodeChanges(graph);
    for (const [id, keys] of pending) {
      nodes.add(id);
      if (keys) nodeTouches.set(id, keys);
    }
    for (const id of fontOnly) {
      nodes.add(id);
      nodeTouches.set(id, new Set(['text']));
    }
    const fontOnlyNodes = fontOnly.size > 0 ? fontOnly : undefined;
    pending.clear();
    fontOnly = new Set();
    if (nodes.size === 0) return null;
    measuredBytes = 0;
    system.update({
      nodes,
      nodeTouches,
      ...(fontOnlyNodes ? { fontOnlyNodes } : {}),
      isEmpty: false,
      viewport: false,
      selection: false,
      background: false,
      cursor: false,
      editing: false,
      tokens: false,
      presence: false,
    });
    if (!nodes.has('__all__')) expect(measuredBytes).toBeLessThanOrEqual(4096);
    return system.takeFrameStats().passes > 0;
  };
  return {
    graph,
    scene,
    textIds,
    frame,
    /** The whole page is projected again, as after a page switch. */
    resync: () => pending.set('__all__', null),
    /** What the last frame measured. */
    measuredBytes: () => measuredBytes,
    arrive(height: number) {
      lineHeight = height;
      clearTextIntrinsicMetricsCache(provider);
      fontOnly = new Set(textIds);
    },
    destroy() {
      system.destroy();
      scene.clearAll();
    },
  };
}

afterEach(() => setActiveTextLayoutMetricsProvider(null));

it('settles text whose face arrived in one projection, measuring it ahead one budget per frame', () => {
  const fixture = fontArrival();
  try {
    let frames = 0;
    while (fixture.frame() !== null)
      if (++frames > 200) throw new Error('never settled');
    expect(
      fixture.scene.getEffectiveNode('root')!.components.transform.height,
    ).toBe(TEXTS * 20);

    fixture.arrive(30);
    const projected: boolean[] = [];
    for (
      let result = fixture.frame();
      result !== null;
      result = fixture.frame()
    ) {
      projected.push(result);
      if (projected.length > 200) throw new Error('never settled');
    }
    // More than one budget of text: it takes several frames to measure...
    expect(projected.length).toBeGreaterThan(2);
    // ...but the layout above it is solved once, not once per slice.
    expect(projected.filter(Boolean)).toHaveLength(1);
    for (const id of fixture.textIds)
      expect(
        fixture.scene.getEffectiveNode(id)!.components.transform,
      ).toMatchObject({ width: 800, height: 30 });
    expect(
      fixture.scene.getEffectiveNode('root')!.components.transform.height,
    ).toBe(TEXTS * 30);
  } finally {
    fixture.destroy();
  }
});

it('measures one budget a frame when a whole page of remembered text gets a new width', () => {
  const fixture = fontArrival();
  try {
    let frames = 0;
    while (fixture.frame() !== null)
      if (++frames > 200) throw new Error('never settled');

    fixture.graph.updateComponent('root', 'transform', { width: 600 });
    fixture.resync();
    const measured: number[] = [];
    while (fixture.frame() !== null) {
      measured.push(fixture.measuredBytes());
      if (measured.length > 200) throw new Error('never settled');
    }
    expect(Math.max(...measured)).toBeLessThanOrEqual(4096);
    for (const id of fixture.textIds)
      expect(
        fixture.scene.getEffectiveNode(id)!.components.transform,
      ).toMatchObject({ width: 600, height: 20 });
  } finally {
    fixture.destroy();
  }
});
