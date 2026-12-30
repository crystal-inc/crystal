/**
 * MarqueeInteraction: spatial-index-backed rubber-band selection.
 *
 * The marquee pre-filters candidates through the spatial index
 * (`spatialIndex.search(rect)`) instead of scanning every node, then refines
 * each candidate with the precise predicate. These tests pin:
 *   - basic selection (node inside the rect selected, node outside excluded),
 *   - EQUIVALENCE with the brute-force scan it replaced, for any marquee rect
 *     the index-backed result must equal "every node whose visual bounds match
 *     the predicate" (the index AABB is a superset of getNodeVisualBounds, so
 *     refining the candidate set can never drop a true hit),
 *   - shift-drag preserves the prior selection (union).
 */
import { describe, it, expect, vi } from 'vitest';
import { uniformValue } from '@repo/shared';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode, NODE_TYPES, type NodeType } from '@repo/engine/nodes';
import {
  SpatialIndex,
  getNodeVisualBounds,
  getNodeRotatedVisualBounds,
  getIntersectionArea,
  marqueeOverlapsOutline,
  type Bounds,
} from '@repo/engine/geometry';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import { getHitTestConfig } from '@repo/engine/nodes';
import type { ComponentIndexReader, SceneGraph } from '@repo/engine/scene';
import type { CanvasStateProvider } from '../../src/types';
import type { SharedEngineContext } from '../../src/core/EnginePlugin';
import { MarqueeInteraction } from '../../src/interactions/gestures/MarqueeInteraction';
import { reconcileSpatialIndex } from '../../src/systems/SpatialIndexSystem';
import { nodeIdsFromTargets, nodeSelection } from '../_sceneSelection';

/** Overlap reference for the childless fixture, including its slice exception. */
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

function setup(configure: (graph: SceneGraph) => void = () => {}) {
  const graph = createStandaloneSceneGraph();
  graph.addNode({
    ...createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    }),
    id: 'a',
  });
  graph.addNode({
    ...createNode('rect', {
      transform: { x: 200, y: 200, width: 50, height: 50, rotation: 0 },
    }),
    id: 'b',
  });
  graph.addNode({
    ...createNode('rect', {
      transform: { x: 500, y: 500, width: 40, height: 40, rotation: 0 },
    }),
    id: 'c',
  });
  // A slice (outlineOnly) to exercise the marqueeOverlapsOutline branch.
  graph.addNode({
    ...createNode('slice', {
      transform: { x: 0, y: 300, width: 120, height: 80, rotation: 0 },
    }),
    id: 's',
  });

  configure(graph);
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
    marquee.onPointerDown(
      { shiftKey } as PointerEvent,
      { x: b.x, y: b.y },
      rect,
    );
    marquee.onPointerMove(
      {} as PointerEvent,
      { x: b.x + b.width, y: b.y + b.height },
      rect,
    );
    marquee.onPointerUp({} as PointerEvent);
    return new Set(selectedIds);
  }

  return { graph, marquee, drag, selectedIds, spatialIndex, state, rect };
}

function hierarchy(type: NodeType, rotation = 0) {
  return setup((graph) => {
    graph.addNode({
      ...createNode(type, {
        transform: { x: 800, y: 0, width: 200, height: 200, rotation },
      }),
      id: 'parent',
    });
    graph.addNode(
      {
        ...createNode('rect', {
          transform: { x: 50, y: 50, width: 100, height: 100, rotation: 0 },
        }),
        id: 'child',
      },
      'parent',
    );
  });
}

describe('MarqueeInteraction: paint order', () => {
  const box = { x: -1, y: -1, width: 580, height: 580 };

  it('orders even duplicate broad-phase hits and keeps the Shift prefix', () => {
    const { drag, selectedIds, spatialIndex, marquee } = setup();
    try {
      const search = vi.spyOn(spatialIndex, 'search');
      for (const hits of [
        ['c', 'b', 'a', 's', 'b'],
        ['s', 'c', 'a', 'b'],
        ['a', 'b', 'c', 's'],
      ]) {
        search.mockReturnValue(hits);
        expect([...drag(box)]).toEqual(['a', 'b', 'c', 's']);
        selectedIds.clear();
        selectedIds.add('s');
        selectedIds.add('b');
        expect([...drag(box, true)]).toEqual(['s', 'b', 'a', 'c']);
      }
    } finally {
      marquee.destroy();
    }
  });

  it('follows a stacking change mid-drag even when the hit set stays the same', () => {
    const { graph, marquee, rect, selectedIds, spatialIndex, state } = setup(
      (g) => {
        g.addNode({
          ...createNode('frame', {
            transform: { x: 800, y: 0, width: 400, height: 400, rotation: 0 },
            children: {
              clipContent: false,
              flexLayout: { ...DEFAULT_FLEX_LAYOUT, stacking: 'first-on-top' },
            },
          }),
          id: 'stack',
        });
        for (const id of ['left', 'right']) {
          g.addNode(
            {
              ...createNode('rect', {
                transform: { x: 30, y: 20, width: 60, height: 60, rotation: 0 },
              }),
              id,
            },
            'stack',
          );
        }
      },
    );
    try {
      const primary = { metaKey: true, ctrlKey: true } as PointerEvent;
      const search = vi
        .spyOn(spatialIndex, 'search')
        .mockReturnValue(['left', 'right', 'a', 'stack']);
      marquee.onPointerDown(primary, { x: -1, y: -1 }, rect);
      marquee.onPointerMove(primary, { x: 900, y: 90 }, rect);
      expect([...selectedIds]).toEqual(['a', 'right', 'left']);
      search.mockReturnValue(['stack', 'a', 'right', 'left']);
      marquee.onPointerMove(primary, { x: 901, y: 90 }, rect);
      expect(state.select).toHaveBeenCalledTimes(1);
      graph.reorderChildren('stack', ['right', 'left']);
      marquee.onPointerMove(primary, { x: 902, y: 90 }, rect);
      expect([...selectedIds]).toEqual(['a', 'left', 'right']);
      expect(state.select).toHaveBeenCalledTimes(2);
    } finally {
      marquee.destroy();
    }
  });
});

describe('MarqueeInteraction: spatial-index-backed selection', () => {
  it.each(['frame', 'section'] as const)(
    'requires full enclosure of a %s with children',
    (type) => {
      const { drag } = hierarchy(type);
      expect(drag({ x: 840, y: 40, width: 20, height: 20 })).toEqual(
        new Set(['child']),
      );
      expect(drag({ x: 800, y: 0, width: 20, height: 20 })).toEqual(new Set());
      expect(drag({ x: 800, y: 0, width: 200, height: 200 })).toEqual(
        new Set(['parent']),
      );
      expect(drag({ x: 800, y: 0, width: 199, height: 200 })).toEqual(
        new Set(['child']),
      );
      expect(drag({ x: 860, y: 60, width: -20, height: -20 })).toEqual(
        new Set(['child']),
      );
    },
  );

  it('never takes a locked layer or anything inside it', () => {
    const { drag, graph } = hierarchy('frame');
    graph.updateComponent('b', 'appearance', { locked: true });
    expect(drag({ x: -10, y: -10, width: 300, height: 300 })).toEqual(
      new Set(['a']),
    );
    // A locked frame keeps its children out of a marquee too.
    graph.updateComponent('parent', 'appearance', { locked: true });
    expect(drag({ x: 840, y: 40, width: 20, height: 20 })).toEqual(new Set());
    expect(drag({ x: 790, y: -10, width: 220, height: 220 })).toEqual(
      new Set(),
    );
  });

  it('partially selects childless nodes regardless of their click policy', () => {
    const leaves = NODE_TYPES.filter((type) => type !== 'slice').map(
      (type, index) => ({ type, x: 800 + index * 400 }),
    );
    const { drag } = setup((graph) => {
      for (const { type, x } of leaves) {
        graph.addNode({
          ...createNode(type, {
            transform: { x, y: 0, width: 200, height: 200, rotation: 0 },
          }),
          id: type,
        });
      }
    });

    for (const { type, x } of leaves) {
      expect(drag({ x: x - 10, y: -10, width: 20, height: 20 }), type).toEqual(
        new Set([type]),
      );
    }
  });

  it('reaches a nested frame without selecting its partially covered outer frame', () => {
    const { drag } = setup((graph) => {
      graph.addNode({
        ...createNode('frame', {
          transform: { x: 800, y: 0, width: 200, height: 200, rotation: 0 },
        }),
        id: 'outer',
      });
      graph.addNode(
        {
          ...createNode('frame', {
            transform: { x: 50, y: 50, width: 100, height: 100, rotation: 0 },
          }),
          id: 'inner',
        },
        'outer',
      );
      graph.addNode(
        {
          ...createNode('rect', {
            transform: { x: 20, y: 20, width: 40, height: 40, rotation: 0 },
          }),
          id: 'child',
        },
        'inner',
      );
    });
    expect(drag({ x: 860, y: 60, width: 20, height: 20 })).toEqual(
      new Set(['inner']),
    );
    expect(drag({ x: 850, y: 50, width: 100, height: 100 })).toEqual(
      new Set(['inner']),
    );
    expect(drag({ x: 800, y: 0, width: 200, height: 200 })).toEqual(
      new Set(['outer']),
    );
  });

  it('keeps variants atomic while retaining full component-set enclosure', () => {
    const { drag } = setup((graph) => {
      graph.addNode({
        ...createNode('frame', {
          transform: { x: 800, y: 0, width: 200, height: 200, rotation: 0 },
          componentSet: { defaultVariantId: 'variant', variantAxes: [] },
        }),
        id: 'set',
      });
      graph.addNode(
        {
          ...createNode('frame', {
            transform: { x: 50, y: 50, width: 100, height: 100, rotation: 0 },
            componentVariant: { coordinates: {} },
          }),
          id: 'variant',
        },
        'set',
      );
      graph.addNode(
        {
          ...createNode('rect', {
            transform: { x: 20, y: 20, width: 40, height: 40, rotation: 0 },
          }),
          id: 'child',
        },
        'variant',
      );
    });
    expect(drag({ x: 860, y: 60, width: 20, height: 20 })).toEqual(
      new Set(['variant']),
    );
    expect(drag({ x: 850, y: 50, width: 100, height: 100 })).toEqual(
      new Set(['variant']),
    );
    expect(drag({ x: 800, y: 0, width: 200, height: 200 })).toEqual(
      new Set(['set']),
    );
  });

  it('selects individual variants until their component set is fully enclosed', () => {
    const { drag } = setup((graph) => {
      graph.addNode({
        ...createNode('frame', {
          transform: { x: 800, y: 0, width: 260, height: 140, rotation: 0 },
          componentSet: { defaultVariantId: 'first', variantAxes: [] },
        }),
        id: 'set',
      });
      for (const [id, x] of [
        ['first', 20],
        ['second', 140],
      ] as const) {
        graph.addNode(
          {
            ...createNode('frame', {
              transform: { x, y: 20, width: 100, height: 100, rotation: 0 },
              componentVariant: { coordinates: {} },
            }),
            id,
          },
          'set',
        );
      }
    });
    expect(drag({ x: 810, y: 10, width: 20, height: 20 })).toEqual(
      new Set(['first']),
    );
    expect(drag({ x: 930, y: 10, width: 20, height: 20 })).toEqual(
      new Set(['second']),
    );
    expect(drag({ x: 815, y: 10, width: 130, height: 20 })).toEqual(
      new Set(['first', 'second']),
    );
    expect(drag({ x: 921, y: 10, width: 18, height: 20 })).toEqual(new Set());
    expect(drag({ x: 790, y: -10, width: 280, height: 160 })).toEqual(
      new Set(['set']),
    );
  });

  it('encloses rotated containers using their actual world corners', () => {
    const { drag } = hierarchy('frame', 45);
    expect(drag({ x: 800, y: 0, width: 200, height: 200 })).toEqual(
      new Set(['child']),
    );
    expect(drag({ x: 750, y: -50, width: 300, height: 300 })).toEqual(
      new Set(['parent']),
    );
  });

  it.each([false, true])(
    'uses the actual rotated ComponentSet box, lone variant=%s',
    (single) => {
      const { drag } = setup((graph) => {
        graph.addNode({
          ...createNode('frame', {
            transform: { x: 600, y: -45, width: 5, height: 5, rotation: 0 },
          }),
          id: 'anchor',
        });
        graph.addNode({
          ...createNode('frame', {
            transform: { x: 800, y: 0, width: 200, height: 200, rotation: 45 },
            componentSet: { defaultVariantId: 'first', variantAxes: [] },
          }),
          id: 'set',
        });
        graph.addNode(
          {
            ...createNode('frame', {
              transform: {
                x: single ? 0 : 20,
                y: single ? 0 : 20,
                width: single ? 200 : 60,
                height: single ? 200 : 60,
                rotation: 0,
              },
              componentVariant: { coordinates: {} },
            }),
            id: 'first',
          },
          'set',
        );
        if (!single) {
          graph.addNode(
            {
              ...createNode('frame', {
                transform: {
                  x: 120,
                  y: 120,
                  width: 60,
                  height: 60,
                  rotation: 0,
                },
                componentVariant: { coordinates: {} },
              }),
              id: 'second',
            },
            'set',
          );
        }
      });
      // This is inside the AABB's empty corner, outside the actual diamond.
      expect(drag({ x: 755, y: -45, width: 10, height: 10 })).toEqual(
        new Set(),
      );
      // A whole independent frame makes the touched set eligible, but cannot
      // turn that empty AABB corner into a hit on the rotated set.
      expect(drag({ x: 590, y: -50, width: 175, height: 15 })).toEqual(
        new Set(['anchor']),
      );
      // A narrow marquee reaches the visible left tip of the rotated box.
      if (single) {
        expect(drag({ x: 750, y: 90, width: 30, height: 20 })).toEqual(
          new Set(['set']),
        );
      }
      expect(drag({ x: 750, y: -50, width: 300, height: 300 })).toEqual(
        new Set(['set']),
      );
    },
  );

  it('includes ancestor rotation when checking full enclosure of a nested container', () => {
    const { drag } = setup((graph) => {
      graph.addNode({
        ...createNode('frame', {
          transform: { x: 800, y: 0, width: 200, height: 200, rotation: 45 },
        }),
        id: 'outer',
      });
      graph.addNode(
        {
          ...createNode('frame', {
            transform: { x: 50, y: 50, width: 100, height: 100, rotation: 0 },
          }),
          id: 'inner',
        },
        'outer',
      );
      graph.addNode(
        {
          ...createNode('rect', {
            transform: { x: 25, y: 25, width: 50, height: 50, rotation: 0 },
          }),
          id: 'child',
        },
        'inner',
      );
    });
    expect(drag({ x: 850, y: 50, width: 100, height: 100 })).toEqual(
      new Set(['inner']),
    );
    expect(drag({ x: 820, y: 20, width: 160, height: 160 })).toEqual(
      new Set(['inner']),
    );
  });

  it('switches to overlap after the last child is removed and back after adding one', () => {
    const { graph, drag } = hierarchy('frame');
    const area = { x: 840, y: 40, width: 20, height: 20 };
    expect(drag(area)).toEqual(new Set(['child']));
    graph.removeNode('child');
    expect(drag(area)).toEqual(new Set(['parent']));
    graph.addNode(
      {
        ...createNode('rect', {
          transform: { x: 50, y: 50, width: 100, height: 100, rotation: 0 },
        }),
        id: 'child',
      },
      'parent',
    );
    expect(drag(area)).toEqual(new Set(['child']));
  });

  it('releases the parent and selects its child as the marquee shrinks', () => {
    const { marquee, selectedIds } = hierarchy('frame');
    marquee.onPointerDown(
      { shiftKey: false } as PointerEvent,
      { x: 800, y: 0 },
      {} as DOMRect,
    );
    marquee.onPointerMove(
      {} as PointerEvent,
      { x: 1000, y: 200 },
      {} as DOMRect,
    );
    expect(selectedIds).toEqual(new Set(['parent']));
    marquee.onPointerMove({} as PointerEvent, { x: 860, y: 60 }, {} as DOMRect);
    expect(selectedIds).toEqual(new Set(['child']));
    marquee.onPointerUp({} as PointerEvent);
    expect(marquee.getState()).toBeNull();
  });

  it('preserves a prior parent selection under Shift without requiring new enclosure', () => {
    const { drag, selectedIds } = hierarchy('frame');
    selectedIds.add('parent');
    expect(drag({ x: 840, y: 40, width: 20, height: 20 }, true)).toEqual(
      new Set(['parent']),
    );
  });

  it('matches the brute-force scan and retains rectangle, slice and Shift semantics', () => {
    const { graph, drag, selectedIds } = setup();
    const rects: Bounds[] = [
      { x: -10, y: -10, width: 120, height: 120 }, // 'a'
      { x: -10, y: -10, width: 300, height: 300 }, // 'a' + 'b' + 's'
      { x: 480, y: 480, width: 100, height: 100 }, // 'c'
      { x: 0, y: 300, width: 10, height: 10 }, // slice outline region
      { x: 10, y: 10, width: 5, height: 5 }, // fully inside 'a'
      { x: 1000, y: 1000, width: 50, height: 50 }, // empty region
    ];
    expect(drag(rects[0]!)).toEqual(new Set(['a']));
    for (const r of rects) {
      expect(drag(r)).toEqual(bruteForceSelection(graph, r));
    }
    expect(drag({ x: 20, y: 320, width: 20, height: 20 })).toEqual(new Set());
    expect(drag({ x: -10, y: 290, width: 20, height: 20 })).toEqual(
      new Set(['s']),
    );
    expect(drag({ x: 0, y: 300, width: 120, height: 80 })).toEqual(
      new Set(['s']),
    );

    selectedIds.clear();
    selectedIds.add('c');
    expect(drag(rects[0]!, true)).toEqual(new Set(['a', 'c']));
  });
});

describe('MarqueeInteraction: creation defaults on an unchanged selection', () => {
  it('asks the host to follow the members instead of capturing on each move', () => {
    const { graph, marquee, state, rect } = setup();
    const follow = vi.fn();
    const factory = vi.fn();
    Object.assign(state, {
      followCreationProperties: follow,
      createCreationPropertyCapture: factory,
    });
    marquee.onPointerDown(
      { shiftKey: false } as PointerEvent,
      { x: -10, y: -10 },
      rect,
    );
    marquee.onPointerMove({} as PointerEvent, { x: 110, y: 110 }, rect);
    expect(state.select).toHaveBeenCalledTimes(1);
    expect(follow).not.toHaveBeenCalled();
    graph.updateComponent('a', 'transform', { width: 90 });
    for (let i = 1; i <= 3; i += 1)
      marquee.onPointerMove(
        {} as PointerEvent,
        { x: 140 + i, y: 140 + i },
        rect,
      );
    expect(state.select).toHaveBeenCalledTimes(1);
    // Whether anything the capture read moved is the host's to decide.
    expect(follow).toHaveBeenCalledTimes(3);
    expect(factory).not.toHaveBeenCalled();
    marquee.onPointerUp({} as PointerEvent);
  });
});

describe('MarqueeInteraction: coincident parent entry', () => {
  function coincident(childWidth = 200, childX = 0) {
    return setup((graph) => {
      graph.addNode({
        ...createNode('frame', {
          transform: { x: 800, y: 0, width: 200, height: 200, rotation: 0 },
        }),
        id: 'parent',
      });
      graph.addNode(
        {
          ...createNode('rect', {
            transform: {
              x: childX,
              y: 0,
              width: childWidth,
              height: 200,
              rotation: 0,
            },
          }),
          id: 'child',
        },
        'parent',
      );
    });
  }

  it('prefers the coincident frame until the same authored child width or position changes', () => {
    const { drag, graph, marquee, spatialIndex } = coincident();
    const partial = { x: 790, y: -10, width: 30, height: 30 };
    expect(drag(partial)).toEqual(new Set(['parent']));
    expect(drag({ x: 820, y: 20, width: -30, height: -30 })).toEqual(
      new Set(['parent']),
    );
    expect(marquee.getState()).toBeNull();

    for (const [width, x] of [
      [199, 0],
      [200, 1],
      [201, 0],
    ] as const) {
      graph.updateComponent('child', 'transform', { width, x });
      reconcileSpatialIndex(graph, spatialIndex, new Set(['__all__']));
      expect(drag(partial), `width ${width}, x ${x}`).toEqual(
        new Set(['child']),
      );
      expect(marquee.getState()).toBeNull();
    }
  });

  it.each(['text', 'path'] as const)(
    'preserves the %s child exception even with coincident boxes',
    (type) => {
      const { drag } = setup((graph) => {
        graph.addNode({
          ...createNode('frame', {
            transform: { x: 800, y: 0, width: 200, height: 200, rotation: 0 },
          }),
          id: 'parent',
        });
        graph.addNode(
          {
            ...createNode(type, {
              transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
            }),
            id: 'child',
          },
          'parent',
        );
      });
      expect(drag({ x: 790, y: -10, width: 30, height: 30 })).toEqual(
        new Set(['child']),
      );
    },
  );

  it.each([
    { rotation: 0, x: 790 },
    { rotation: 45, x: 750 },
  ])(
    'takes the coincident component set at rotation $rotation',
    ({ rotation, x }) => {
      const { drag, selectedIds } = setup((graph) => {
        graph.addNode({
          ...createNode('frame', {
            transform: { x: 800, y: 0, width: 200, height: 200, rotation },
            componentSet: { defaultVariantId: 'variant', variantAxes: [] },
          }),
          id: 'set',
        });
        graph.addNode(
          {
            ...createNode('frame', {
              transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
              componentVariant: { coordinates: {} },
            }),
            id: 'variant',
          },
          'set',
        );
        graph.addNode({
          ...createNode('frame', {
            transform: { x: 1100, y: 0, width: 200, height: 200, rotation: 0 },
          }),
          id: 'other',
        });
        graph.addNode(
          {
            ...createNode('rect', {
              transform: { x: 20, y: 20, width: 100, height: 100, rotation: 0 },
            }),
            id: 'other-child',
          },
          'other',
        );
      });
      expect(drag({ x, y: 90, width: 30, height: 20 })).toEqual(
        new Set(['set']),
      );
      selectedIds.clear();
      selectedIds.add('variant');
      expect(drag({ x, y: 90, width: 30, height: 20 }, true)).toEqual(
        new Set(['set']),
      );
      expect(drag({ x: 750, y: -50, width: 300, height: 300 })).toEqual(
        new Set(['set']),
      );
      expect(drag({ x, y: 90, width: 1125 - x, height: 20 })).toEqual(
        new Set(['set', 'other']),
      );
    },
  );

  it('applies coincidence to the default-depth frame instead of its smaller deep child', () => {
    const { drag } = setup((graph) => {
      graph.addNode({
        ...createNode('frame', {
          transform: { x: 800, y: 0, width: 200, height: 200, rotation: 0 },
        }),
        id: 'outer',
      });
      graph.addNode(
        {
          ...createNode('frame', {
            transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
          }),
          id: 'inner',
        },
        'outer',
      );
      graph.addNode(
        {
          ...createNode('rect', {
            transform: { x: 50, y: 50, width: 100, height: 100, rotation: 0 },
          }),
          id: 'child',
        },
        'inner',
      );
    });
    expect(drag({ x: 840, y: 40, width: 30, height: 30 })).toEqual(
      new Set(['outer']),
    );
  });

  it('uses default coincident entry even with a previously selected child during Shift marquee', () => {
    const { drag, selectedIds } = coincident();
    selectedIds.add('child');
    expect(drag({ x: 790, y: -10, width: 30, height: 30 }, true)).toEqual(
      new Set(['parent']),
    );
  });
});

it('applies coincident entry to the default depth after shared rotation', () => {
  const { graph, drag } = setup((graph) => {
    graph.addNode({
      ...createNode('frame', {
        transform: { x: 800, y: 0, width: 200, height: 200, rotation: 45 },
      }),
      id: 'outer',
    });
    graph.addNode(
      {
        ...createNode('frame', {
          transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
        }),
        id: 'inner',
      },
      'outer',
    );
    graph.addNode(
      {
        ...createNode('rect', {
          transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
        }),
        id: 'child',
      },
      'inner',
    );
  });
  const bounds = getNodeRotatedVisualBounds(graph, 'child');
  expect(
    drag({
      x: bounds.x + bounds.width / 2 - 10,
      y: bounds.y + bounds.height / 2 - 10,
      width: 20,
      height: 20,
    }),
  ).toEqual(new Set(['outer']));
  expect(
    drag({
      x: bounds.x - 1,
      y: bounds.y - 1,
      width: bounds.width + 2,
      height: bounds.height + 2,
    }),
  ).toEqual(new Set(['outer']));
});

describe('MarqueeInteraction: consistent whole-frame selection', () => {
  function checkCandidateOrders(
    f: ReturnType<typeof setup>,
    verify: () => void,
  ) {
    verify();
    f.selectedIds.clear();
    const search = f.spatialIndex.search.bind(f.spatialIndex);
    const reversed = vi
      .spyOn(f.spatialIndex, 'search')
      .mockImplementation((bounds) => search(bounds).reverse());
    try {
      verify();
    } finally {
      reversed.mockRestore();
    }
  }

  function frames(emptyAnchor = false, otherType: NodeType = 'frame') {
    return setup((graph) => {
      graph.addNode({
        ...createNode('frame', {
          transform: { x: 800, y: 0, width: 100, height: 100, rotation: 0 },
        }),
        id: 'anchor',
      });
      if (!emptyAnchor)
        graph.addNode(
          {
            ...createNode('rect', {
              transform: { x: 20, y: 20, width: 30, height: 30, rotation: 0 },
            }),
            id: 'anchor-child',
          },
          'anchor',
        );
      graph.addNode({
        ...createNode(otherType, {
          transform: { x: 1000, y: 0, width: 200, height: 200, rotation: 0 },
        }),
        id: 'other',
      });
      graph.addNode(
        {
          ...createNode('rect', {
            transform: { x: 50, y: 50, width: 40, height: 40, rotation: 0 },
          }),
          id: 'other-child',
        },
        'other',
      );
      graph.addNode({
        ...createNode('frame', {
          transform: { x: 1400, y: 0, width: 100, height: 100, rotation: 0 },
        }),
        id: 'outside',
      });
    });
  }

  it('compares populated and empty frame whole-selection through real graph edits', () => {
    const f = frames();
    const whole = { x: 790, y: -10, width: 300, height: 120 };
    checkCandidateOrders(f, () => {
      expect(f.drag(whole)).toEqual(new Set(['anchor', 'other']));
    });
    expect(f.drag({ x: 810, y: 10, width: 280, height: 80 })).toEqual(
      new Set(['anchor-child', 'other-child']),
    );

    f.graph.updateComponent('other-child', 'transform', { y: 150 });
    reconcileSpatialIndex(f.graph, f.spatialIndex, new Set(['__all__']));
    expect(f.drag({ x: 790, y: -10, width: 230, height: 120 })).toEqual(
      new Set(['anchor', 'other']),
    );

    f.graph.updateComponent('other-child', 'transform', { y: 50 });
    f.graph.removeNode('anchor-child');
    reconcileSpatialIndex(f.graph, f.spatialIndex, new Set(['__all__']));
    checkCandidateOrders(f, () => {
      expect(f.drag(whole)).toEqual(new Set(['anchor', 'other']));
    });
    expect(f.drag({ x: 850, y: 40, width: 240, height: 30 })).toEqual(
      new Set(['anchor', 'other']),
    );
  });

  it.each([
    ['group', 'other'],
    ['section', 'other-child'],
  ] as const)(
    'uses the default %s boundary beside a whole frame',
    (type, other) => {
      const f = frames(false, type);
      expect(f.drag({ x: 790, y: -10, width: 280, height: 120 })).toEqual(
        new Set(['anchor', other]),
      );
    },
  );

  it.each([false, true])(
    'includes a ComponentSet at both widths in either order, set anchor=%s',
    (setIsAnchor) => {
      const f = setup((graph) => {
        for (const id of ['anchor', 'other']) {
          const isSet = (id === 'anchor') === setIsAnchor;
          graph.addNode({
            ...createNode('frame', {
              transform: {
                x: id === 'anchor' ? 800 : 1000,
                y: 0,
                width: id === 'anchor' ? 100 : 200,
                height: id === 'anchor' ? 100 : 200,
                rotation: 0,
              },
              ...(isSet
                ? {
                    componentSet: {
                      defaultVariantId: `${id}-child`,
                      variantAxes: [],
                    },
                  }
                : {}),
            }),
            id,
          });
          graph.addNode(
            {
              ...createNode(isSet ? 'frame' : 'rect', {
                transform: { x: 20, y: 20, width: 40, height: 40, rotation: 0 },
                ...(isSet ? { componentVariant: { coordinates: {} } } : {}),
              }),
              id: `${id}-child`,
            },
            id,
          );
        }
      });
      checkCandidateOrders(f, () => {
        for (const width of [230, 280]) {
          expect(f.drag({ x: 790, y: -10, width, height: 120 })).toEqual(
            new Set(['anchor', 'other']),
          );
        }
      });
    },
  );

  it.each(['rect', 'frame'] as const)(
    'keeps variant and %s child hits until enclosure in either candidate order',
    (childType) => {
      const f = setup((graph) => {
        graph.addNode({
          ...createNode('frame', {
            transform: { x: 800, y: 0, width: 260, height: 140, rotation: 0 },
            componentSet: { defaultVariantId: 'first', variantAxes: [] },
          }),
          id: 'set',
        });
        for (const [id, x] of [
          ['first', 20],
          ['second', 140],
        ] as const) {
          graph.addNode(
            {
              ...createNode('frame', {
                transform: { x, y: 20, width: 100, height: 100, rotation: 0 },
                componentVariant: { coordinates: {} },
              }),
              id,
            },
            'set',
          );
        }
        graph.addNode({
          ...createNode('frame', {
            transform: { x: 1100, y: 0, width: 200, height: 200, rotation: 0 },
          }),
          id: 'other',
        });
        graph.addNode(
          {
            ...createNode(childType, {
              transform: { x: 20, y: 20, width: 100, height: 100, rotation: 0 },
            }),
            id: 'other-child',
          },
          'other',
        );
        if (childType === 'frame') {
          graph.addNode(
            {
              ...createNode('rect', {
                transform: { x: 20, y: 20, width: 30, height: 30, rotation: 0 },
              }),
              id: 'deep-child',
            },
            'other-child',
          );
        }
      });
      checkCandidateOrders(f, () => {
        f.marquee.onPointerDown(
          { shiftKey: false } as PointerEvent,
          { x: 790, y: -10 },
          {} as DOMRect,
        );
        for (const [point, expected] of [
          [{ x: 1045, y: 80 }, ['first', 'second']],
          [{ x: 1225, y: 80 }, ['first', 'second', 'other-child']],
          [{ x: 1225, y: 160 }, ['set', 'other']],
          [{ x: 1225, y: 80 }, ['first', 'second', 'other-child']],
        ] as const) {
          f.marquee.onPointerMove({} as PointerEvent, point, {} as DOMRect);
          expect(f.selectedIds).toEqual(new Set(expected));
        }
        f.marquee.onPointerUp({} as PointerEvent);
      });
    },
  );

  it('recomputes frame preference while the marquee grows and shrinks', () => {
    const f = frames();
    f.marquee.onPointerDown(
      { shiftKey: false } as PointerEvent,
      { x: 790, y: -10 },
      {} as DOMRect,
    );
    for (const [point, expected] of [
      [{ x: 1090, y: 110 }, ['anchor', 'other']],
      [{ x: 1090, y: 60 }, ['anchor-child', 'other-child']],
      [{ x: 1090, y: 110 }, ['anchor', 'other']],
    ] as const) {
      f.marquee.onPointerMove({} as PointerEvent, point, {} as DOMRect);
      expect(f.selectedIds).toEqual(new Set(expected));
    }
    f.marquee.onPointerUp({} as PointerEvent);
  });

  it('uses a selected whole frame but not a selected child as the Shift anchor', () => {
    const f = frames();
    const next = { x: 1040, y: 40, width: 30, height: 30 };
    f.selectedIds.add('anchor');
    expect(f.drag(next, true)).toEqual(new Set(['anchor', 'other']));

    f.selectedIds.clear();
    f.selectedIds.add('anchor-child');
    expect(f.drag(next, true)).toEqual(
      new Set(['anchor-child', 'other-child']),
    );
  });

  it('keeps standalone shapes alongside preferred frames', () => {
    const f = frames();
    f.graph.addNode({
      ...createNode('rect', {
        transform: { x: 920, y: 20, width: 20, height: 20, rotation: 0 },
      }),
      id: 'standalone',
    });
    reconcileSpatialIndex(f.graph, f.spatialIndex, new Set(['__all__']));
    expect(f.drag({ x: 790, y: -10, width: 300, height: 120 })).toEqual(
      new Set(['anchor', 'other', 'standalone']),
    );
  });
});

describe('MarqueeInteraction: transformed whole-frame overlap', () => {
  it.each([false, true])(
    'reaches the visible frame when rotation comes from its parent=%s',
    (rotatedParent) => {
      const f = setup((graph) => {
        graph.addNode({
          ...createNode('frame', {
            transform: { x: 800, y: -150, width: 100, height: 50, rotation: 0 },
          }),
          id: 'anchor',
        });
        if (rotatedParent)
          graph.addNode({
            ...createNode('group', {
              transform: {
                x: 1000,
                y: 0,
                width: 200,
                height: 50,
                rotation: 90,
              },
            }),
            id: 'parent',
          });
        graph.addNode(
          {
            ...createNode('frame', {
              transform: {
                x: rotatedParent ? 0 : 1000,
                y: 0,
                width: 200,
                height: 50,
                rotation: rotatedParent ? 0 : 90,
              },
            }),
            id: 'rotated',
          },
          rotatedParent ? 'parent' : null,
        );
        graph.addNode(
          {
            ...createNode('rect', {
              transform: { x: 80, y: 10, width: 20, height: 20, rotation: 0 },
            }),
            id: 'child',
          },
          'rotated',
        );
      });
      // The visible frame occupies x=1075..1125, y=-75..125.
      expect(f.drag({ x: 790, y: -160, width: 330, height: 120 })).toEqual(
        new Set(['anchor', rotatedParent ? 'parent' : 'rotated']),
      );
    },
  );

  it('does not promote a rotated frame through an empty corner of its bounding box', () => {
    const f = setup((graph) => {
      graph.addNode({
        ...createNode('frame', {
          transform: { x: 800, y: -150, width: 100, height: 50, rotation: 0 },
        }),
        id: 'anchor',
      });
      graph.addNode({
        ...createNode('frame', {
          transform: { x: 1000, y: 0, width: 200, height: 200, rotation: 45 },
        }),
        id: 'rotated',
      });
      graph.addNode(
        {
          ...createNode('rect', {
            transform: { x: 80, y: 80, width: 20, height: 20, rotation: 0 },
          }),
          id: 'child',
        },
        'rotated',
      );
    });
    expect(f.drag({ x: 790, y: -160, width: 220, height: 170 })).toEqual(
      new Set(['anchor']),
    );
  });
});

it.each([
  [0, { x: 790, y: -160, width: 205, height: 180 }],
  [90, { x: 790, y: -160, width: 330, height: 80 }],
] as const)(
  'keeps outside stroke reachable at rotation %s',
  (rotation, area) => {
    const f = setup((graph) => {
      graph.addNode({
        ...createNode('frame', {
          transform: { x: 800, y: -150, width: 100, height: 50, rotation: 0 },
        }),
        id: 'anchor',
      });
      graph.addNode({
        ...createNode('frame', {
          transform: { x: 1000, y: 0, width: 200, height: 50, rotation },
          strokes: {
            strokes: [
              {
                paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
                weight: uniformValue(10),
                opacity: 1,
                position: 'outside',
                visible: true,
              },
            ],
          },
        }),
        id: 'rotated',
      });
    });
    expect(f.drag(area)).toEqual(new Set(['anchor', 'rotated']));
  },
);

describe('MarqueeInteraction: default pointing depth', () => {
  function nested(
    kind: 'frame' | 'group' | 'auto-layout' | 'variant' | 'instance',
    sections = 0,
  ) {
    return setup((graph) => {
      let parent: string | undefined;
      for (let level = 0; level < sections; level++) {
        const id = `section-${level}`;
        graph.addNode(
          {
            ...createNode('section', {
              transform: { x: 0, y: 0, width: 1500, height: 800, rotation: 0 },
            }),
            id,
          },
          parent,
        );
        parent = id;
      }
      graph.addNode(
        {
          ...createNode('frame', {
            transform: { x: 800, y: 0, width: 400, height: 400, rotation: 0 },
          }),
          id: 'workspace',
        },
        parent,
      );
      graph.addNode(
        {
          ...createNode(kind === 'group' ? 'group' : 'frame', {
            transform: { x: 50, y: 50, width: 100, height: 100, rotation: 0 },
            ...(kind === 'auto-layout'
              ? {
                  children: {
                    clipContent: false,
                    flexLayout: { ...DEFAULT_FLEX_LAYOUT },
                  },
                }
              : {}),
            ...(kind === 'variant'
              ? { componentVariant: { coordinates: {} } }
              : {}),
            ...(kind === 'instance'
              ? {
                  instance: { componentSetId: 'source', variantId: 'variant' },
                  instanceOverrides: { properties: [] },
                }
              : {}),
          }),
          id: 'container',
        },
        'workspace',
      );
      graph.addNode(
        {
          ...createNode('rect', {
            transform: { x: 20, y: 20, width: 40, height: 40, rotation: 0 },
          }),
          id: 'deep-child',
        },
        'container',
      );
    });
  }

  it.each(['frame', 'group', 'auto-layout', 'variant', 'instance'] as const)(
    'takes a partially intersected closed %s instead of its child',
    (kind) => {
      const f = nested(kind);
      try {
        // Includes container background and part of its child, but encloses neither.
        expect(f.drag({ x: 840, y: 40, width: 50, height: 50 })).toEqual(
          new Set(['container']),
        );
        // Container background alone is enough; no descendant has to be hit.
        expect(f.drag({ x: 840, y: 40, width: 15, height: 15 })).toEqual(
          new Set(['container']),
        );
      } finally {
        f.marquee.destroy();
        f.graph.destroy();
      }
    },
  );

  it.each([1, 3])('ignores %i organizational Section levels', (sections) => {
    const f = nested('frame', sections);
    try {
      expect(f.drag({ x: 840, y: 40, width: 50, height: 50 })).toEqual(
        new Set(['container']),
      );
    } finally {
      f.marquee.destroy();
      f.graph.destroy();
    }
  });

  it('keeps default depth with the same prior deep child in ordinary and Shift drags', () => {
    const f = nested('frame');
    try {
      for (const shift of [false, true]) {
        f.selectedIds.clear();
        f.selectedIds.add('deep-child');
        expect(f.drag({ x: 840, y: 40, width: 50, height: 50 }, shift)).toEqual(
          new Set(['container']),
        );
        expect(f.marquee.getState()).toBeNull();
      }
    } finally {
      f.marquee.destroy();
      f.graph.destroy();
    }
  });

  it('does not reach an overflowing deep child or select its untouched container', () => {
    const f = nested('frame');
    try {
      f.graph.updateComponent('deep-child', 'transform', { x: 180 });
      reconcileSpatialIndex(f.graph, f.spatialIndex, new Set(['__all__']));
      expect(f.drag({ x: 1020, y: 60, width: 30, height: 30 })).toEqual(
        new Set(),
      );
    } finally {
      f.marquee.destroy();
      f.graph.destroy();
    }
  });

  it('does not open another level while the same marquee grows and shrinks', () => {
    const f = nested('frame');
    try {
      f.marquee.onPointerDown(
        new PointerEvent('pointerdown'),
        { x: 840, y: 40 },
        new DOMRect(),
      );
      for (const point of [
        { x: 855, y: 55 },
        { x: 890, y: 90 },
        { x: 960, y: 160 },
        { x: 890, y: 90 },
      ]) {
        f.marquee.onPointerMove(
          new PointerEvent('pointermove'),
          point,
          new DOMRect(),
        );
        expect(f.selectedIds).toEqual(new Set(['container']));
      }
    } finally {
      f.marquee.destroy();
      f.graph.destroy();
    }
  });

  it('reuses default depth during a gesture and refreshes it after source changes and gesture exit', () => {
    const f = hierarchy('frame');
    const reads = vi.spyOn(f.graph, 'getChildIds');
    const down = () =>
      f.marquee.onPointerDown(
        new PointerEvent('pointerdown'),
        { x: 790, y: -10 },
        new DOMRect(),
      );
    const move = (x: number) =>
      f.marquee.onPointerMove(
        new PointerEvent('pointermove'),
        { x, y: 100 },
        new DOMRect(),
      );
    try {
      down();
      move(900);
      expect(f.selectedIds).toEqual(new Set(['child']));
      reads.mockClear();
      move(901);
      expect(reads.mock.calls).toHaveLength(0);
      f.graph.removeNode('child');
      reconcileSpatialIndex(f.graph, f.spatialIndex, new Set(['__all__']));
      reads.mockClear();
      move(902);
      expect(f.selectedIds).toEqual(new Set(['parent']));
      expect(reads.mock.calls.length).toBeGreaterThan(0);
      f.marquee.onPointerUp(new PointerEvent('pointerup'));
      reads.mockClear();
      down();
      move(903);
      expect(f.selectedIds).toEqual(new Set(['parent']));
      expect(reads.mock.calls.length).toBeGreaterThan(0);
    } finally {
      reads.mockRestore();
      f.marquee.destroy();
      f.graph.destroy();
    }
  });

  it('retains direct child selection in a root Auto Layout workspace', () => {
    const f = setup((graph) => {
      graph.addNode({
        ...createNode('frame', {
          transform: { x: 800, y: 0, width: 400, height: 400, rotation: 0 },
          children: {
            clipContent: false,
            flexLayout: { ...DEFAULT_FLEX_LAYOUT },
          },
        }),
        id: 'workspace',
      });
      graph.addNode(
        {
          ...createNode('rect', {
            transform: { x: 50, y: 50, width: 100, height: 100, rotation: 0 },
          }),
          id: 'direct-child',
        },
        'workspace',
      );
    });
    try {
      expect(f.drag({ x: 840, y: 40, width: 30, height: 30 })).toEqual(
        new Set(['direct-child']),
      );
      expect(f.drag({ x: 790, y: -10, width: 420, height: 420 })).toEqual(
        new Set(['workspace']),
      );
    } finally {
      f.marquee.destroy();
      f.graph.destroy();
    }
  });
});

describe('MarqueeInteraction: Cmd/Ctrl-drag reaches nested layers', () => {
  function nestedScene() {
    return setup((graph) => {
      graph.addNode({
        ...createNode('frame', {
          transform: { x: 800, y: 0, width: 400, height: 400, rotation: 0 },
        }),
        id: 'workspace',
      });
      graph.addNode(
        {
          ...createNode('frame', {
            transform: { x: 50, y: 50, width: 100, height: 100, rotation: 0 },
          }),
          id: 'container',
        },
        'workspace',
      );
      graph.addNode(
        {
          ...createNode('rect', {
            transform: { x: 20, y: 20, width: 40, height: 40, rotation: 0 },
          }),
          id: 'deep-child',
        },
        'container',
      );
      graph.addNode(
        {
          ...createNode('rect', {
            transform: { x: 250, y: 250, width: 50, height: 50, rotation: 0 },
          }),
          id: 'other',
        },
        'workspace',
      );
    });
  }

  // The primary modifier is Cmd on Apple and Ctrl elsewhere; both are held so
  // the fixture reads the same on every host.
  const PRIMARY = { metaKey: true, ctrlKey: true };

  /** One gesture; `held` lists, per move, whether the primary modifier is down. */
  function drag(
    f: ReturnType<typeof nestedScene>,
    b: Bounds,
    held: readonly boolean[] = [true],
  ): Set<string> {
    f.marquee.onPointerDown(
      { shiftKey: false, ...PRIMARY } as PointerEvent,
      { x: b.x, y: b.y },
      f.rect,
    );
    held.forEach((primary, step) => {
      const t = (step + 1) / held.length;
      f.marquee.onPointerMove(
        (primary ? PRIMARY : {}) as PointerEvent,
        { x: b.x + b.width * t, y: b.y + b.height * t },
        f.rect,
      );
    });
    const selected = new Set(f.selectedIds);
    f.marquee.onPointerUp({} as PointerEvent);
    return selected;
  }

  it('selects the deepest touched layers at any depth', () => {
    const f = nestedScene();
    try {
      // Container background and part of its child: the child, not the container.
      expect(drag(f, { x: 840, y: 40, width: 50, height: 50 })).toEqual(
        new Set(['deep-child']),
      );
      // Across the whole workspace: every leaf, none of their containers.
      expect(drag(f, { x: 790, y: -10, width: 420, height: 420 })).toEqual(
        new Set(['deep-child', 'other']),
      );
      // Only a container's own background: that container is the deepest hit.
      expect(drag(f, { x: 840, y: 40, width: 15, height: 15 })).toEqual(
        new Set(['container']),
      );
    } finally {
      f.marquee.destroy();
      f.graph.destroy();
    }
  });

  it('skips hidden and locked layers', () => {
    const f = nestedScene();
    try {
      f.graph.updateComponent('other', 'appearance', { visible: false });
      f.graph.updateComponent('deep-child', 'appearance', { locked: true });
      reconcileSpatialIndex(f.graph, f.spatialIndex, new Set(['__all__']));
      expect(drag(f, { x: 790, y: -10, width: 420, height: 420 })).toEqual(
        new Set(['container']),
      );
    } finally {
      f.marquee.destroy();
      f.graph.destroy();
    }
  });

  it('follows the modifier while the marquee is drawn', () => {
    const f = nestedScene();
    try {
      // Released before the last move: back to default depth, which takes the
      // fully enclosed workspace as a whole.
      expect(
        drag(f, { x: 790, y: -10, width: 420, height: 420 }, [true, false]),
      ).toEqual(new Set(['workspace']));
      expect(
        drag(f, { x: 790, y: -10, width: 420, height: 420 }, [false, true]),
      ).toEqual(new Set(['deep-child', 'other']));
    } finally {
      f.marquee.destroy();
      f.graph.destroy();
    }
  });
});
