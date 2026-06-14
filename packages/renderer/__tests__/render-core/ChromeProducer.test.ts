/**
 * Gap 1 (9b.13): under the forked render-core engine the transient GESTURE chrome
 * — marquee rubber-band, snap guide lines, and the pen-creation preview — has no
 * PixiJS renderer to draw it (`getPlugin('marquee' | 'snap' | 'pen-preview')`
 * returns undefined under the fork). `ChromeProducer` must gather that chrome from
 * the live gesture state each frame so it flows to `set_chrome` instead.
 *
 * These tests drive `ChromeProducer.build()` with a render-agnostic context whose
 * `getPlugin` exposes the gesture state the way the fork's plugin set does:
 *   - 'selection' → SelectionHandler (exposes `marquee` getter),
 *   - 'snap'      → SnapGuideStore   (exposes `getGuides`),
 *   - 'pen-creation' → PenCreationHandler (exposes `getPenPreviewState`).
 */
import { describe, it, expect } from 'vitest';
import { WorldTransformCache, SpatialIndex } from '@repo/engine/geometry';
import { LocalScene } from '@repo/engine/scene';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import type { SnapLine } from '@repo/engine/snapping';
import type { SharedEngineContext } from '../../src/core/EnginePlugin';
import type { PresenceProvider } from '../../src/core/PresenceProvider';
import type { CanvasStateProvider } from '../../src/types';
import type { MarqueeState } from '../../src/interactions/gestures/MarqueeInteraction';
import type { PenPreviewState } from '../../src/rendering/PenPreviewRenderer';
import { ChromeProducer } from '../../src/render-core/ChromeProducer';
import { FULL_DETAIL } from '../../src/core/lod';

interface Plugins {
  marquee?: MarqueeState | null;
  snapGuides?: readonly SnapLine[];
  pen?: PenPreviewState | null;
}

function makeContext(plugins: Plugins = {}): SharedEngineContext {
  const graph = createStandaloneSceneGraph();

  const presence: PresenceProvider = {
    getLocalPresence: () => null,
    getRemotePresences: () => new Map(),
    setLocalPresence: () => {},
    subscribe: () => () => {},
  } as unknown as PresenceProvider;

  const state = {
    getGraph: () => graph,
    getSelection: () => ({ selectedIds: new Set<string>(), hoveredId: null, dropTargetFrameId: null }),
    getViewport: () => ({ x: 0, y: 0, scale: 1 }),
    getActiveTool: () => ({ activeTool: 'move', activeSubTool: 'move' }),
    getTheme: () => ({ theme: 'light', selectionColor: 0x0000ffff, primaryColor: 0xff00ffff }),
    getEditingPathId: () => null,
    getEditingState: () => ({ nodeId: null }),
  } as unknown as CanvasStateProvider;

  // The fork's plugin set: 'selection' is the SelectionHandler (marquee getter),
  // 'snap' is the SnapGuideStore (getGuides), 'pen-creation' is the handler.
  const selection = { marquee: plugins.marquee ?? null };
  const snap = { getGuides: () => plugins.snapGuides ?? [] };
  const penHandler = { getPenPreviewState: () => plugins.pen ?? null };

  return {
    canvas: undefined as unknown as HTMLCanvasElement,
    state,
    presence,
    keyboard: {} as never,
    dirtyTracker: { flush: () => ({}) as never, markAll: () => {}, markNode: () => {} },
    getPlugin: <T>(name: string): T | undefined => {
      if (name === 'selection') return selection as unknown as T;
      if (name === 'snap') return snap as unknown as T;
      if (name === 'pen-creation') return penHandler as unknown as T;
      return undefined;
    },
    requestRender: () => {},
    textEditing: null,
    worldTransformCache: new WorldTransformCache(),
    spatialIndex: new SpatialIndex(),
    localScene: new LocalScene(graph),
    lodFlags: { ...FULL_DETAIL },
  };
}

describe('ChromeProducer — gesture-transient chrome (gap 1)', () => {
  it('emits no transient chrome when no gesture is active', () => {
    const chrome = new ChromeProducer(makeContext()).build();
    expect(chrome.marquee).toBeNull();
    expect(chrome.snapLines).toEqual([]);
    expect(chrome.penGuides).toEqual([]);
  });

  it('includes the marquee rect (min corner + abs size) from the active marquee', () => {
    const chrome = new ChromeProducer(
      makeContext({ marquee: { startX: 50, startY: 80, currentX: 10, currentY: 20 } }),
    ).build();
    // start (50,80) → current (10,20): normalized to top-left (10,20), size (40,60).
    expect(chrome.marquee).toEqual({ x: 10, y: 20, w: 40, h: 60 });
  });

  it('includes the active snap guides on the chrome state', () => {
    const guides: SnapLine[] = [
      { axis: 'x', value: 100, sourceId: 's1' },
      { axis: 'y', value: 250, sourceId: 's2' },
    ];
    const chrome = new ChromeProducer(makeContext({ snapGuides: guides })).build();
    expect(chrome.snapLines).toEqual([
      { axis: 0, value: 100 },
      { axis: 1, value: 250 },
    ]);
  });

  it('includes pen-creation chrome (vertices + rubber-band guide) from the pen gesture', () => {
    const pen: PenPreviewState = {
      vertices: [
        { x: 0, y: 0, handleIn: null, handleOut: null, vertexType: 'straight' },
        { x: 40, y: 0, handleIn: null, handleOut: null, vertexType: 'straight' },
      ],
      completedSubPaths: [],
      cursorWorld: { x: 80, y: 30 },
      parentOffset: { x: 0, y: 0 },
    };
    const chrome = new ChromeProducer(makeContext({ pen })).build();
    // Two anchor squares for the two placed vertices.
    expect(chrome.pathVertices.length).toBeGreaterThanOrEqual(2);
    // One rubber-band guide: last vertex (40,0) → cursor (80,30).
    const rubber = chrome.penGuides.find((g) => g.isRubberBand);
    expect(rubber).toMatchObject({ x1: 40, y1: 0, x2: 80, y2: 30 });
  });
});
