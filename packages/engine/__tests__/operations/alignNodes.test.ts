import { describe, expect, it } from 'vitest';
import { createStandaloneSceneGraph } from '../../src/testing';
import { alignNodes, canAlignNodes } from '../../src/operations/alignNodes';
import { createNode } from '../../src/nodes/factory';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  DEFAULT_FLEX_LAYOUT,
} from '../../src/layout';

function setup() {
  const graph = createStandaloneSceneGraph();
  const a = {
    ...createNode('rect', {
      transform: { x: 10, y: 100, width: 50, height: 20, rotation: 0 },
    }),
    id: 'a',
  };
  const b = {
    ...createNode('rect', {
      transform: { x: 200, y: 50, width: 50, height: 20, rotation: 0 },
    }),
    id: 'b',
  };
  const c = {
    ...createNode('rect', {
      transform: { x: 100, y: 20, width: 50, height: 20, rotation: 0 },
    }),
    id: 'c',
  };
  graph.addNode(a);
  graph.addNode(b);
  graph.addNode(c);
  return graph;
}

describe('alignNodes', () => {
  it('moves a layer selected with its ancestor only once, with that ancestor', () => {
    const graph = setup();
    const frame = {
      ...createNode('frame', {
        transform: { x: 300, y: 0, width: 100, height: 100, rotation: 0 },
      }),
      id: 'frame',
    };
    graph.addNode(frame);
    graph.addNode(
      {
        ...createNode('rect', {
          transform: { x: 30, y: 30, width: 20, height: 20, rotation: 0 },
        }),
        id: 'inner',
      },
      frame.id,
    );
    const ids = ['a', 'frame', 'inner'];
    const moves = alignNodes(graph, ids, 'horizontal', 'start');
    expect(moves.get('frame')).toEqual({ x: 10 });
    // The frame carries `inner`; its own x stays as it is.
    expect(moves.has('inner')).toBe(false);
    expect(
      alignNodes(graph, ids, 'horizontal', 'start', 'parent').has('inner'),
    ).toBe(false);

    // With only the frame and its child, the alignment set is the root frame
    // alone: it has no parent to align to, so nothing moves.
    expect(canAlignNodes(graph, ['frame', 'inner'])).toBe(false);
    expect(
      alignNodes(graph, ['frame', 'inner'], 'horizontal', 'end').size,
    ).toBe(0);
  });

  it('judges a flow child selected under its ancestor by that ancestor alone', () => {
    const graph = createStandaloneSceneGraph();
    const page = createNode('frame', {
      transform: { x: 0, y: 0, width: 400, height: 300, rotation: 0 },
    });
    graph.addNode(page);
    const stack = {
      ...createNode('frame', {
        transform: { x: 20, y: 20, width: 100, height: 100, rotation: 0 },
        children: { clipContent: true, flexLayout: DEFAULT_FLEX_LAYOUT },
      }),
      id: 'stack',
    };
    graph.addNode(stack, page.id);
    graph.addNode(
      {
        ...createNode('rect', {
          transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
        }),
        id: 'item',
      },
      stack.id,
    );
    // `item` is placed by the stack's layout, but it travels with the stack.
    expect(canAlignNodes(graph, ['item'])).toBe(false);
    expect(canAlignNodes(graph, ['stack', 'item'])).toBe(true);
    expect(alignNodes(graph, ['stack', 'item'], 'horizontal', 'end')).toEqual(
      new Map([['stack', { x: 300 }]]),
    );
  });

  it('aligns a single rotated child in the local axes of its rotated parent', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 300, y: 120, width: 200, height: 100, rotation: 90 },
    });
    const child = createNode('rect', {
      transform: { x: 30, y: 15, width: 40, height: 20, rotation: 90 },
    });
    graph.addNode(frame);
    graph.addNode(child, frame.id);
    const ids = [child.id];
    // Rotation about the centre gives a visual box (40,5) – (60,45).
    for (const [anchor, x, y] of [
      ['start', -10, 10],
      ['center', 80, 40],
      ['end', 170, 70],
    ] as const) {
      expect(
        alignNodes(graph, ids, 'horizontal', anchor).get(child.id)?.x,
      ).toBeCloseTo(x);
      expect(
        alignNodes(graph, ids, 'vertical', anchor).get(child.id)?.y,
      ).toBeCloseTo(y);
    }
    expect(alignNodes(graph, [frame.id], 'horizontal', 'end').size).toBe(0);
  });

  it('keeps the selected siblings together separately in each parent', () => {
    const graph = createStandaloneSceneGraph();
    for (const width of [200, 300]) {
      const frame = createNode('frame', {
        transform: { x: width, y: 20, width, height: 100 },
      });
      graph.addNode(frame);
      for (const x of [10, 70]) {
        graph.addNode(
          {
            ...createNode('rect', {
              transform: { x, y: 0, width: 20, height: 10 },
            }),
            id: `${width}-${x}`,
          },
          frame.id,
        );
      }
    }
    const ids = ['200-10', '300-70', '200-70', '300-10'];
    const moves = alignNodes(graph, ids, 'horizontal', 'end', 'parent');
    expect(ids.map((id) => moves.get(id))).toEqual([
      { x: 120 },
      { x: 280 },
      { x: 180 },
      { x: 220 },
    ]);
  });

  it('leaves flow positioning to auto layout and aligns absolute children', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      children: { clipContent: true, flexLayout: DEFAULT_FLEX_LAYOUT },
    });
    graph.addNode(frame);
    for (const participation of ['flow', 'absolute'] as const) {
      const child = createNode('rect', {
        transform: { x: 15, y: 20, width: 10, height: 10 },
        layoutChild: { ...DEFAULT_FLEX_ITEM_LAYOUT, participation },
      });
      graph.addNode(child, frame.id);
      expect(
        alignNodes(graph, [child.id], 'horizontal', 'start').get(child.id),
      ).toEqual(participation === 'absolute' ? { x: 0 } : undefined);
    }
  });

  it('aligns horizontal=start (left) to bbox left', () => {
    const graph = setup();
    const r = alignNodes(graph, ['a', 'b', 'c'], 'horizontal', 'start');
    // bbox left = min(10, 200, 100) = 10; 'a' is already there.
    expect(r.has('a')).toBe(false);
    expect(r.get('b')!.x).toBe(10);
    expect(r.get('c')!.x).toBe(10);
  });

  it('aligns vertical=end (bottom) to bbox bottom', () => {
    const graph = setup();
    const r = alignNodes(graph, ['a', 'b', 'c'], 'vertical', 'end');
    // bbox bottom = max(120, 70, 40) = 120; each y = 120 - height = 120 - 20 = 100
    expect(r.has('a')).toBe(false);
    expect(r.get('b')!.y).toBe(100);
    expect(r.get('c')!.y).toBe(100);
  });

  it('aligns horizontal=center to bbox centre', () => {
    const graph = setup();
    const r = alignNodes(graph, ['a', 'b', 'c'], 'horizontal', 'center');
    // bbox: left=10, right=200+50=250, centre=130; each x = 130 - 50/2 = 105
    expect(r.get('a')!.x).toBe(105);
    expect(r.get('b')!.x).toBe(105);
    expect(r.get('c')!.x).toBe(105);
  });

  it('writes a nested layer’s new position in its parent’s space', () => {
    const graph = setup();
    const frame = {
      ...createNode('frame', {
        transform: { x: 300, y: 0, width: 200, height: 200, rotation: 0 },
      }),
      id: 'frame',
    };
    graph.addNode(frame);
    const nested = {
      ...createNode('rect', {
        transform: { x: 40, y: 10, width: 50, height: 20, rotation: 0 },
      }),
      id: 'nested',
    };
    graph.addNode(nested, frame.id);
    const r = alignNodes(graph, ['a', 'nested'], 'horizontal', 'start');
    // World left of the selection is 10: the nested layer (world 340) moves
    // 330 left, so its LOCAL x becomes 40 - 330 = -290, not 10.
    expect(r.get('nested')).toEqual({ x: -290 });
    expect(r.has('a')).toBe(false);
  });

  it('moves a layer in a rotated frame along both local axes', () => {
    const graph = setup();
    const frame = {
      ...createNode('frame', {
        transform: { x: 300, y: 0, width: 200, height: 200, rotation: 90 },
      }),
      id: 'frame',
    };
    graph.addNode(frame);
    const nested = {
      ...createNode('rect', {
        transform: { x: 40, y: 10, width: 50, height: 20, rotation: 0 },
      }),
      id: 'nested',
    };
    graph.addNode(nested, frame.id);
    const r = alignNodes(graph, ['a', 'nested'], 'vertical', 'end');
    // The nested layer is drawn turned 90°: world box 20 wide, 50 tall,
    // bottom at 90. Aligning to a's bottom (120) moves it 30 down the world,
    // which under a 90° parent is +30 along the parent's LOCAL x only.
    expect(r.get('nested')).toEqual({ x: 70 });
  });

  it('returns empty map for empty selection', () => {
    const graph = createStandaloneSceneGraph();
    expect(alignNodes(graph, [], 'horizontal', 'start').size).toBe(0);
  });
});
