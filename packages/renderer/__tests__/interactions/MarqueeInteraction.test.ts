/**
 * MarqueeInteraction — spatial-index-backed rubber-band selection.
 *
 * The marquee pre-filters candidates through the spatial index
 * (`spatialIndex.search(rect)`) instead of scanning every node, then refines
 * each candidate with the precise predicate. These tests pin:
 *   - basic selection (node inside the rect selected, node outside excluded),
 *   - EQUIVALENCE with the brute-force scan it replaced — for any marquee rect
 *     the index-backed result must equal "every node whose visual bounds match
 *     the predicate" (the index AABB is a superset of getNodeVisualBounds, so
 *     refining the candidate set can never drop a true hit),
 *   - shift-drag preserves the prior selection (union).
 */
import { describe, it, expect, vi } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import {
  SpatialIndex,
  getNodeVisualBounds,
  getIntersectionArea,
  marqueeOverlapsOutline,
  type Bounds,
} from '@repo/engine/geometry';
import { getHitTestConfig } from '@repo/engine/nodes';
import type { ComponentIndexReader, SceneGraph } from '@repo/engine/scene';
import type { CanvasStateProvider } from '../../src/types';
import type { SharedEngineContext } from '../../src/core/EnginePlugin';
import { MarqueeInteraction } from '../../src/interactions/gestures/MarqueeInteraction';
import { reconcileSpatialIndex } from '../../src/systems/SpatialIndexSystem';
import { nodeIdsFromTargets, nodeSelection } from '../_sceneSelection';

/** Brute-force reference: the O(n) scan the index-backed path replaced. */
function bruteForceSelection(graph: SceneGraph, marquee: Bounds): Set<string> {
  const out = new Set<string>();
  for (const [id, node] of graph.getAllNodes()) {
    const b = getNodeVisualBounds(graph, id);
    const hit = getHitTestConfig(node).outlineOnly
      ? marqueeOverlapsOutline(b, marquee)
      : getIntersectionArea(b, marquee) > 0;
    if (hit) out.add(id);
  }
  return out;
}

function setup() {
  const graph = createStandaloneSceneGraph();
  graph.addNode({ ...createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } }), id: 'a' });
  graph.addNode({ ...createNode('rect', { transform: { x: 200, y: 200, width: 50, height: 50, rotation: 0 } }), id: 'b' });
  graph.addNode({ ...createNode('rect', { transform: { x: 500, y: 500, width: 40, height: 40, rotation: 0 } }), id: 'c' });
  // A slice (outlineOnly) to exercise the marqueeOverlapsOutline branch.
  graph.addNode({ ...createNode('slice', { transform: { x: 0, y: 300, width: 120, height: 80, rotation: 0 } }), id: 's' });

  const spatialIndex = new SpatialIndex();
  reconcileSpatialIndex(graph, spatialIndex, new Set(['__all__']));

  const selectedIds = new Set<string>();
  const components: ComponentIndexReader = {
    resolveComponentSet: () => undefined,
    getComponentSet: () => undefined,
    getVariant: () => undefined,
    getVariantLayer: () => undefined,
    getInstances: () => [],
  };
  const state = {
    getGraph: () => graph,
    getActivePageId: () => 'page',
    getComponentIndex: () => components,
    getViewport: () => ({ x: 0, y: 0, scale: 1 }),
    getActiveTool: () => ({ activeTool: 'move', activeSubTool: 'move' }),
    getSelection: () => nodeSelection(selectedIds),
    clearSelection: vi.fn(() => selectedIds.clear()),
    select: vi.fn((targets: Parameters<CanvasStateProvider['select']>[0]) => {
      selectedIds.clear();
      for (const id of nodeIdsFromTargets(targets)) selectedIds.add(id);
    }),
  } as unknown as CanvasStateProvider;

  const ctx = {
    requestRender: vi.fn(),
    state,
    spatialIndex,
    getPlugin: () => undefined,
  } as unknown as SharedEngineContext;

  const marquee = new MarqueeInteraction(ctx);
  const rect = {} as DOMRect;

  /** Drive a full marquee gesture over the given world rect; returns selection. */
  function drag(b: Bounds, shiftKey = false): Set<string> {
    marquee.onPointerDown({ shiftKey } as PointerEvent, { x: b.x, y: b.y }, rect);
    marquee.onPointerMove({} as PointerEvent, { x: b.x + b.width, y: b.y + b.height }, rect);
    marquee.onPointerUp({} as PointerEvent);
    return new Set(selectedIds);
  }

  return { graph, marquee, drag, selectedIds };
}

describe('MarqueeInteraction — spatial-index-backed selection', () => {
  it('selects a node inside the rect and excludes ones outside', () => {
    const { drag } = setup();
    const selected = drag({ x: -10, y: -10, width: 120, height: 120 }); // covers 'a' only
    expect(selected).toEqual(new Set(['a']));
  });

  it('matches the brute-force scan for a variety of marquee rects (equivalence)', () => {
    const { graph, drag } = setup();
    const rects: Bounds[] = [
      { x: -10, y: -10, width: 120, height: 120 },   // 'a'
      { x: -10, y: -10, width: 300, height: 300 },   // 'a' + 'b' + 's'
      { x: 480, y: 480, width: 100, height: 100 },   // 'c'
      { x: 0, y: 300, width: 10, height: 10 },        // slice outline region
      { x: 10, y: 10, width: 5, height: 5 },          // fully inside 'a'
      { x: 1000, y: 1000, width: 50, height: 50 },    // empty region
    ];
    for (const r of rects) {
      expect(drag(r)).toEqual(bruteForceSelection(graph, r));
    }
  });

  it('shift-drag unions the new hits with the prior selection', () => {
    const { drag, selectedIds } = setup();
    selectedIds.add('c'); // pretend 'c' was already selected
    const selected = drag({ x: -10, y: -10, width: 120, height: 120 }, true); // covers 'a'
    expect(selected).toEqual(new Set(['a', 'c']));
  });
});
