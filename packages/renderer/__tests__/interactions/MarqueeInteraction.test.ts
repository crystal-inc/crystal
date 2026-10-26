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
  graph.addNode({ ...createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } }), id: 'a' });
  graph.addNode({ ...createNode('rect', { transform: { x: 200, y: 200, width: 50, height: 50, rotation: 0 } }), id: 'b' });
  graph.addNode({ ...createNode('rect', { transform: { x: 500, y: 500, width: 40, height: 40, rotation: 0 } }), id: 'c' });
  // A slice (outlineOnly) to exercise the marqueeOverlapsOutline branch.
  graph.addNode({ ...createNode('slice', { transform: { x: 0, y: 300, width: 120, height: 80, rotation: 0 } }), id: 's' });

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
    marquee.onPointerDown({ shiftKey } as PointerEvent, { x: b.x, y: b.y }, rect);
    marquee.onPointerMove({} as PointerEvent, { x: b.x + b.width, y: b.y + b.height }, rect);
    marquee.onPointerUp({} as PointerEvent);
    return new Set(selectedIds);
  }

  return { graph, marquee, drag, selectedIds, spatialIndex };
}

function hierarchy(type: NodeType, rotation = 0) {
  return setup((graph) => {
    graph.addNode({ ...createNode(type, {
      transform: { x: 800, y: 0, width: 200, height: 200, rotation },
    }), id: 'parent' });
    graph.addNode({ ...createNode('rect', {
      transform: { x: 50, y: 50, width: 100, height: 100, rotation: 0 },
    }), id: 'child' }, 'parent');
  });
}

describe('MarqueeInteraction — spatial-index-backed selection', () => {
  it('selects a node inside the rect and excludes ones outside', () => {
    const { drag } = setup();
    const selected = drag({ x: -10, y: -10, width: 120, height: 120 }); // covers 'a' only
    expect(selected).toEqual(new Set(['a']));
  });

  it('selects a partially intersected child without selecting its frame', () => {
    const { drag } = setup((graph) => {
      graph.addNode({ ...createNode('frame', {
        transform: { x: 800, y: 0, width: 200, height: 200, rotation: 0 },
      }), id: 'parent' });
      graph.addNode({ ...createNode('rect', {
        transform: { x: 50, y: 50, width: 100, height: 100, rotation: 0 },
      }), id: 'child' }, 'parent');
    });
    expect(drag({ x: 840, y: 40, width: 20, height: 20 })).toEqual(new Set(['child']));
  });

  it.each(['frame', 'group', 'section'] as const)(
    'requires full enclosure of a %s with children',
    (type) => {
      const { drag } = hierarchy(type);
      expect(drag({ x: 840, y: 40, width: 20, height: 20 })).toEqual(new Set(['child']));
      expect(drag({ x: 800, y: 0, width: 20, height: 20 })).toEqual(new Set());
      expect(drag({ x: 800, y: 0, width: 200, height: 200 })).toEqual(new Set(['parent']));
      expect(drag({ x: 800, y: 0, width: 199, height: 200 })).toEqual(new Set(['child']));
      expect(drag({ x: 860, y: 60, width: -20, height: -20 })).toEqual(new Set(['child']));
    },
  );

  it.each(NODE_TYPES.filter((type) => type !== 'slice'))(
    'partially selects a childless %s regardless of its click policy',
    (type) => {
      const { drag } = setup((graph) => {
        graph.addNode({ ...createNode(type, {
          transform: { x: 800, y: 0, width: 200, height: 200, rotation: 0 },
        }), id: 'leaf' });
      });
      expect(drag({ x: 790, y: -10, width: 20, height: 20 })).toEqual(new Set(['leaf']));
    },
  );

  it('reaches a nested frame without selecting its partially covered outer frame', () => {
    const { drag } = setup((graph) => {
      graph.addNode({ ...createNode('frame', {
        transform: { x: 800, y: 0, width: 200, height: 200, rotation: 0 },
      }), id: 'outer' });
      graph.addNode({ ...createNode('frame', {
        transform: { x: 50, y: 50, width: 100, height: 100, rotation: 0 },
      }), id: 'inner' }, 'outer');
      graph.addNode({ ...createNode('rect', {
        transform: { x: 20, y: 20, width: 40, height: 40, rotation: 0 },
      }), id: 'child' }, 'inner');
    });
    expect(drag({ x: 860, y: 60, width: 20, height: 20 })).toEqual(new Set(['child']));
    expect(drag({ x: 850, y: 50, width: 100, height: 100 })).toEqual(new Set(['inner']));
    expect(drag({ x: 800, y: 0, width: 200, height: 200 })).toEqual(new Set(['outer']));
  });

  it('applies the same enclosure rule to component sets and their variants', () => {
    const { drag } = setup((graph) => {
      graph.addNode({ ...createNode('frame', {
        transform: { x: 800, y: 0, width: 200, height: 200, rotation: 0 },
        componentSet: { defaultVariantId: 'variant', variantAxes: [] },
      }), id: 'set' });
      graph.addNode({ ...createNode('frame', {
        transform: { x: 50, y: 50, width: 100, height: 100, rotation: 0 },
        componentVariant: { coordinates: {} },
      }), id: 'variant' }, 'set');
      graph.addNode({ ...createNode('rect', {
        transform: { x: 20, y: 20, width: 40, height: 40, rotation: 0 },
      }), id: 'child' }, 'variant');
    });
    expect(drag({ x: 860, y: 60, width: 20, height: 20 })).toEqual(new Set(['child']));
    expect(drag({ x: 850, y: 50, width: 100, height: 100 })).toEqual(new Set(['variant']));
    expect(drag({ x: 800, y: 0, width: 200, height: 200 })).toEqual(new Set(['set']));
  });

  it('encloses rotated containers using their actual world corners', () => {
    const { drag } = hierarchy('frame', 45);
    expect(drag({ x: 800, y: 0, width: 200, height: 200 })).toEqual(new Set(['child']));
    expect(drag({ x: 750, y: -50, width: 300, height: 300 })).toEqual(new Set(['parent']));
  });

  it('includes ancestor rotation when checking full enclosure of a nested container', () => {
    const { drag } = setup((graph) => {
      graph.addNode({ ...createNode('frame', {
        transform: { x: 800, y: 0, width: 200, height: 200, rotation: 45 },
      }), id: 'outer' });
      graph.addNode({ ...createNode('frame', {
        transform: { x: 50, y: 50, width: 100, height: 100, rotation: 0 },
      }), id: 'inner' }, 'outer');
      graph.addNode({ ...createNode('rect', {
        transform: { x: 25, y: 25, width: 50, height: 50, rotation: 0 },
      }), id: 'child' }, 'inner');
    });
    expect(drag({ x: 850, y: 50, width: 100, height: 100 })).toEqual(new Set(['child']));
    expect(drag({ x: 820, y: 20, width: 160, height: 160 })).toEqual(new Set(['inner']));
  });

  it('switches to overlap after the last child is removed and back after adding one', () => {
    const { graph, drag } = hierarchy('frame');
    const area = { x: 840, y: 40, width: 20, height: 20 };
    expect(drag(area)).toEqual(new Set(['child']));
    graph.removeNode('child');
    expect(drag(area)).toEqual(new Set(['parent']));
    graph.addNode({ ...createNode('rect', {
      transform: { x: 50, y: 50, width: 100, height: 100, rotation: 0 },
    }), id: 'child' }, 'parent');
    expect(drag(area)).toEqual(new Set(['child']));
  });

  it('releases the parent and selects its child as the marquee shrinks', () => {
    const { marquee, selectedIds } = hierarchy('frame');
    marquee.onPointerDown({ shiftKey: false } as PointerEvent, { x: 800, y: 0 }, {} as DOMRect);
    marquee.onPointerMove({} as PointerEvent, { x: 1000, y: 200 }, {} as DOMRect);
    expect(selectedIds).toEqual(new Set(['parent']));
    marquee.onPointerMove({} as PointerEvent, { x: 860, y: 60 }, {} as DOMRect);
    expect(selectedIds).toEqual(new Set(['child']));
    marquee.onPointerUp({} as PointerEvent);
    expect(marquee.getState()).toBeNull();
  });

  it('preserves a prior parent selection under Shift without requiring new enclosure', () => {
    const { drag, selectedIds } = hierarchy('frame');
    selectedIds.add('parent');
    expect(drag({ x: 840, y: 40, width: 20, height: 20 }, true)).toEqual(new Set(['parent']));
  });

  it('keeps the configured outline-only exception for slices', () => {
    const { drag } = setup();
    expect(drag({ x: 20, y: 320, width: 20, height: 20 })).toEqual(new Set());
    expect(drag({ x: -10, y: 290, width: 20, height: 20 })).toEqual(new Set(['s']));
    expect(drag({ x: 0, y: 300, width: 120, height: 80 })).toEqual(new Set(['s']));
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

describe('MarqueeInteraction — coincident parent entry matches hover', () => {
  function coincident(childWidth = 200, childX = 0) {
    return setup((graph) => {
      graph.addNode({ ...createNode('frame', {
        transform: { x: 800, y: 0, width: 200, height: 200, rotation: 0 },
      }), id: 'parent' });
      graph.addNode({ ...createNode('rect', {
        transform: { x: childX, y: 0, width: childWidth, height: 200, rotation: 0 },
      }), id: 'child' }, 'parent');
    });
  }

  it('takes the frame when only part of its coincident child is covered', () => {
    const { drag } = coincident();
    expect(drag({ x: 790, y: -10, width: 30, height: 30 })).toEqual(new Set(['parent']));
    expect(drag({ x: 820, y: 20, width: -30, height: -30 })).toEqual(new Set(['parent']));
  });

  it.each([[199, 0], [200, 1], [201, 0]])(
    'keeps a child that has a different box (%s wide, x%s)', (width, x) => {
      const { drag } = coincident(width, x);
      expect(drag({ x: 790, y: -10, width: 30, height: 30 })).toEqual(new Set(['child']));
    },
  );

  it.each(['text', 'path'] as const)(
    'preserves the %s child exception even with coincident boxes', (type) => {
      const { drag } = setup((graph) => {
        graph.addNode({ ...createNode('frame', {
          transform: { x: 800, y: 0, width: 200, height: 200, rotation: 0 },
        }), id: 'parent' });
        graph.addNode({ ...createNode(type, {
          transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
        }), id: 'child' }, 'parent');
      });
      expect(drag({ x: 790, y: -10, width: 30, height: 30 })).toEqual(new Set(['child']));
    },
  );

  it('does not promote a coincident variant into its inert component set', () => {
    const { drag } = setup((graph) => {
      graph.addNode({ ...createNode('frame', {
        transform: { x: 800, y: 0, width: 200, height: 200, rotation: 0 },
        componentSet: { defaultVariantId: 'variant', variantAxes: [] },
      }), id: 'set' });
      graph.addNode({ ...createNode('frame', {
        transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
        componentVariant: { coordinates: {} },
      }), id: 'variant' }, 'set');
    });
    expect(drag({ x: 790, y: -10, width: 30, height: 30 })).toEqual(new Set(['variant']));
    expect(drag({ x: 800, y: 0, width: 200, height: 200 })).toEqual(new Set(['set']));
  });

  it('does not climb coincident ancestors above a smaller hit child', () => {
    const { drag } = setup((graph) => {
      graph.addNode({ ...createNode('frame', {
        transform: { x: 800, y: 0, width: 200, height: 200, rotation: 0 },
      }), id: 'outer' });
      graph.addNode({ ...createNode('frame', {
        transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
      }), id: 'inner' }, 'outer');
      graph.addNode({ ...createNode('rect', {
        transform: { x: 50, y: 50, width: 100, height: 100, rotation: 0 },
      }), id: 'child' }, 'inner');
    });
    expect(drag({ x: 840, y: 40, width: 30, height: 30 })).toEqual(new Set(['child']));
  });

  it('preserves a previously entered child during Shift marquee', () => {
    const { drag, selectedIds } = coincident();
    selectedIds.add('child');
    expect(drag({ x: 790, y: -10, width: 30, height: 30 }, true)).toEqual(new Set(['child']));
  });
});

it('applies coincident entry after shared rotation, one parent level at a time', () => {
  const { graph, drag } = setup((graph) => {
    graph.addNode({ ...createNode('frame', {
      transform: { x: 800, y: 0, width: 200, height: 200, rotation: 45 },
    }), id: 'outer' });
    graph.addNode({ ...createNode('frame', {
      transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
    }), id: 'inner' }, 'outer');
    graph.addNode({ ...createNode('rect', {
      transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
    }), id: 'child' }, 'inner');
  });
  const bounds = getNodeRotatedVisualBounds(graph, 'child');
  expect(drag({
    x: bounds.x + bounds.width / 2 - 10,
    y: bounds.y + bounds.height / 2 - 10,
    width: 20, height: 20,
  })).toEqual(new Set(['inner']));
  expect(drag({ x: bounds.x - 1, y: bounds.y - 1, width: bounds.width + 2, height: bounds.height + 2 })).toEqual(new Set(['outer']));
});

describe('MarqueeInteraction — consistent whole-frame selection', () => {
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

  it.each([
    [false, false],
    [false, true],
    [true, false],
    [true, true],
  ])(
    'promotes touched frames with empty anchor=%s and reversed candidates=%s',
    (empty, reverse) => {
      const f = frames(empty);
      if (reverse) {
        const search = f.spatialIndex.search.bind(f.spatialIndex);
        vi.spyOn(f.spatialIndex, 'search').mockImplementation((bounds) =>
          search(bounds).reverse(),
        );
      }
      expect(f.drag({ x: 790, y: -10, width: 300, height: 120 })).toEqual(
        new Set(['anchor', 'other']),
      );
    },
  );

  it('promotes a touched frame even when its children are outside the marquee', () => {
    const f = frames();
    f.graph.updateComponent('other-child', 'transform', { y: 150 });
    expect(f.drag({ x: 790, y: -10, width: 230, height: 120 })).toEqual(
      new Set(['anchor', 'other']),
    );
  });

  it('treats an overlapped empty frame as a whole-frame anchor', () => {
    const f = frames(true);
    expect(f.drag({ x: 850, y: 40, width: 240, height: 30 })).toEqual(
      new Set(['anchor', 'other']),
    );
  });

  it('retains child selection when neither populated frame is enclosed', () => {
    const f = frames();
    expect(f.drag({ x: 810, y: 10, width: 280, height: 80 })).toEqual(
      new Set(['anchor-child', 'other-child']),
    );
  });

  it.each(['group', 'section'] as const)(
    'keeps the enclosure policy for %s containers',
    (type) => {
      const f = frames(false, type);
      expect(f.drag({ x: 790, y: -10, width: 280, height: 120 })).toEqual(
        new Set(['anchor', 'other-child']),
      );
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

  it('uses a prior whole frame when extending selection with a marquee', () => {
    const f = frames();
    f.selectedIds.add('anchor');
    expect(f.drag({ x: 1040, y: 40, width: 30, height: 30 }, true)).toEqual(
      new Set(['anchor', 'other']),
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

  it('does not treat previously selected children as whole-frame anchors', () => {
    const f = frames();
    f.selectedIds.add('anchor-child');
    expect(f.drag({ x: 1040, y: 40, width: 30, height: 30 }, true)).toEqual(
      new Set(['anchor-child', 'other-child']),
    );
  });
});


describe('MarqueeInteraction — transformed whole-frame overlap', () => {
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
        new Set(['anchor', 'rotated']),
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
