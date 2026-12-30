import { expect, it, vi } from 'vitest';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  DEFAULT_FLEX_LAYOUT,
} from '@repo/engine/layout';
import { LocalScene } from '@repo/engine/scene';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import {
  materializeSceneGeometry,
  SceneGeometryProjection,
} from '../../../src/systems/SceneGeometryProjection';
import { graphGeometryRead } from '../../../src/systems/sceneGeometry/readPlan';
import { projectWireAutoLayout } from '../../../src/render-core/delta/projectWireAutoLayout';
import { DeltaSerializerV2 } from '../../../src/render-core/delta/DeltaSerializerV2';
import { projectAutoLayoutDeparture } from '../../../src/interactions/gestures/NodeDragInteraction/AutoLayoutDeparture';
import { effectiveSceneGraph } from '../../../src/rendering/helpers/effectiveSceneGraph';
import { applyDeltaV2ToPool, DecodedPoolV2 } from './_deltaDecodeV2';

const work = vi.hoisted(() => ({ solves: 0 }));
vi.mock('@repo/engine/layout', async (importOriginal) => {
  const layout = await importOriginal<typeof import('@repo/engine/layout')>();
  return {
    ...layout,
    resolveFlexLayout: (
      ...args: Parameters<typeof layout.resolveFlexLayout>
    ) => {
      work.solves++;
      return layout.resolveFlexLayout(...args);
    },
  };
});

it('propagates a root allocation through nested Fill frames', () => {
  const graph = createStandaloneSceneGraph();
  const count = 4096;
  graph.batchUpdate(() => {
    for (let i = 0; i < count; i++) {
      const node = createTestNode('frame', {
        transform: { width: i ? 20 + (i % 113) : 640, height: 50 },
        children: {
          clipContent: false,
          flexLayout: {
            ...DEFAULT_FLEX_LAYOUT,
            sizing: { horizontal: 'fixed', vertical: 'fixed' },
            padding: { top: 0, left: 0, right: 0, bottom: 0 },
          },
        },
        ...(i
          ? {
              layoutChild: {
                sizing: {
                  horizontal: 'fill' as const,
                  vertical: 'fixed' as const,
                },
                participation: 'flow' as const,
                bounds: { horizontal: {}, vertical: {} },
              },
            }
          : {}),
      });
      graph.addNode({ ...node, id: String(i) }, i ? String(i - 1) : null);
    }
  });
  try {
    const projected = projectWireAutoLayout(
      [...graph.getAllNodes().values()],
      graph,
      undefined,
    );
    expect(projected.converged).toBe(true);
    expect(
      projected.nodes.get(String(count - 1))?.components.transform.width,
    ).toBe(640);
    expect(work.solves).toBeLessThanOrEqual(count * 4);
    work.solves = 0;
    const interactive = new SceneGeometryProjection().project(
      graphGeometryRead(graph),
    );
    expect(interactive.diagnostics).toEqual([]);
    expect(interactive.patches.get(String(count - 1))?.transform?.width).toBe(
      640,
    );
    expect(work.solves).toBeLessThanOrEqual(count * 8);
  } finally {
    graph.destroy();
  }
}, 60000);

it('projects and emits the same nested Fill reflow after a preview departure', () => {
  const graph = createStandaloneSceneGraph();
  const localScene = new LocalScene(graph);
  const serializer = new DeltaSerializerV2(graph, localScene);
  const owner = localScene.forOwner(Symbol('departure'));
  const pool = new DecodedPoolV2();
  const layout = {
    ...DEFAULT_FLEX_LAYOUT,
    direction: 'vertical' as const,
    padding: { top: 0, right: 0, bottom: 0, left: 0 },
    distribution: { mode: 'packed', gap: 0 } as const,
  };
  const addFrame = (
    id: string,
    parentId: string | null,
    width: number,
    height: number,
    mode: 'hug' | 'fixed' | 'fill',
    end = false,
  ) => {
    const sizing = mode === 'hug' ? 'hug' : 'fixed';
    graph.addNode(
      {
        ...createTestNode('frame', {
          transform: { width, height },
          children: {
            flexLayout: {
              ...layout,
              sizing: { horizontal: sizing, vertical: sizing },
              alignment: {
                horizontal: end ? 'end' : 'start',
                vertical: 'start',
              },
            },
          },
          ...(mode === 'fill' && {
            layoutChild: {
              ...DEFAULT_FLEX_ITEM_LAYOUT,
              sizing: { horizontal: 'fill', vertical: 'fixed' },
            },
          }),
        }),
        id,
      },
      parentId,
    );
  };
  const target = () => pool.get(serializer.internedId('target')!);
  try {
    addFrame('outer', null, 300, 120, 'hug');
    addFrame('source', 'outer', 300, 50, 'hug');
    for (const [id, width, height] of [
      ['departing', 300, 40],
      ['retained', 100, 10],
    ] as const) {
      graph.addNode(
        { ...createTestNode('rect', { transform: { width, height } }), id },
        'source',
      );
    }
    addFrame('fill-a', 'outer', 300, 70, 'fill');
    addFrame('fill-b', 'fill-a', 300, 60, 'fill', true);
    addFrame('target', 'fill-b', 40, 20, 'fixed');
    let fixedParent = 'outer';
    for (let depth = 0; depth < 64; depth++) {
      const id = `fixed-${depth}`;
      addFrame(id, fixedParent, 40, 20, 'fixed');
      fixedParent = id;
    }
    materializeSceneGeometry(graph, [...graph.getAllNodes().keys()]);
    applyDeltaV2ToPool(pool, serializer.serializeBulk());
    expect(target()).toMatchObject({ x: 260, w: 40 });

    owner.reparent('departing', null);
    work.solves = 0;
    const departure = projectAutoLayoutDeparture(
      effectiveSceneGraph(graph, localScene),
      new Set(['source']),
    );
    expect(departure?.graph.getNode('outer')?.components.transform.width).toBe(
      100,
    );
    expect
      .soft(departure?.graph.getNode('target')?.components.transform.x)
      .toBe(60);
    expect
      .soft(departure?.query({ x: 70, y: 15, width: 0, height: 0 }))
      .toContain('target');
    expect(work.solves).toBeLessThan(32);
    work.solves = 0;
    applyDeltaV2ToPool(
      pool,
      serializer.serializeIncremental(new Set(['departing'])),
    );
    expect.soft(target()).toMatchObject({ x: 60, w: 40 });
    expect(serializer.projectedTransform('target')?.x).toBe(60);
    expect(work.solves).toBeLessThan(32);

    owner.releaseReparent('departing');
    applyDeltaV2ToPool(
      pool,
      serializer.serializeIncremental(new Set(['departing'])),
    );
    expect(target()).toMatchObject({ x: 260, w: 40 });
    expect(serializer.projectedTransform('target')).toBeUndefined();

    graph.updateComponent('departing', 'transform', { width: 120 });
    applyDeltaV2ToPool(
      pool,
      serializer.serializeIncremental(new Set(['departing'])),
    );
    expect(target()).toMatchObject({ x: 80, w: 40 });
  } finally {
    serializer.dispose();
    graph.destroy();
  }
});

/** A page of Fill sections, each holding Fill rows of fixed cards. */
function buildFillPage(cardsPerRow: number) {
  const graph = createStandaloneSceneGraph();
  const flex = (
    vertical: 'hug' | 'fixed',
    direction: 'vertical' | 'horizontal' = 'vertical',
  ) => ({
    ...DEFAULT_FLEX_LAYOUT,
    direction,
    sizing: { horizontal: 'fixed' as const, vertical },
    padding: { top: 0, right: 0, bottom: 0, left: 0 },
    distribution: { mode: 'packed', gap: 4 } as const,
  });
  const fill = {
    layoutChild: {
      ...DEFAULT_FLEX_ITEM_LAYOUT,
      sizing: { horizontal: 'fill' as const, vertical: 'hug' as const },
    },
  };
  const frame = (
    id: string,
    parentId: string | null,
    init: Parameters<typeof createTestNode>[1],
  ) => graph.addNode({ ...createTestNode('frame', init), id }, parentId);
  graph.batchUpdate(() => {
    frame('page', null, {
      transform: { width: 4000, height: 100 },
      children: { clipContent: false, flexLayout: flex('hug') },
    });
    for (let s = 0; s < 4; s++) {
      frame(`section-${s}`, 'page', {
        transform: { width: 4000, height: 100 },
        children: { clipContent: false, flexLayout: flex('hug') },
        ...fill,
      });
      for (let r = 0; r < 3; r++) {
        const row = `row-${s}-${r}`;
        frame(row, `section-${s}`, {
          transform: { width: 4000, height: 40 },
          children: {
            clipContent: false,
            flexLayout: flex('hug', 'horizontal'),
          },
          ...fill,
        });
        const cards = s === 0 && r === 0 ? 2 : cardsPerRow;
        for (let c = 0; c < cards; c++) {
          const card = `card-${s}-${r}-${c}`;
          frame(card, row, {
            transform: { width: 40, height: 40 },
            children: { clipContent: false, flexLayout: flex('fixed') },
          });
          graph.addNode(
            {
              ...createTestNode('rect', {
                transform: { width: 40, height: 20 },
              }),
              id: `rect-${s}-${r}-${c}`,
            },
            card,
          );
        }
      }
    }
  });
  materializeSceneGeometry(graph, [...graph.getAllNodes().keys()]);
  return graph;
}

const recordCount = (buffer: ArrayBuffer) =>
  new DataView(buffer).getUint32(6, true);

it.each([10, 40])(
  'keeps an edit that reallocates nothing to its own islands (%i cards a row)',
  (cardsPerRow) => {
    const graph = buildFillPage(cardsPerRow);
    const localScene = new LocalScene(graph);
    const serializer = new DeltaSerializerV2(graph, localScene);
    try {
      serializer.serializeBulk();
      // The rect and the card, row, section and page around it: the edit moves
      // nothing beside them.
      graph.updateComponent('rect-0-0-0', 'transform', { width: 30 });
      expect(
        recordCount(serializer.serializeIncremental(new Set(['rect-0-0-0']))),
      ).toBeLessThanOrEqual(5);

      // A preview frame follows the same rule.
      const owner = localScene.forOwner(Symbol('preview'));
      owner.overrideNode('rect-0-0-0', { transform: { width: 25 } });
      expect(
        recordCount(serializer.serializeIncremental(new Set(['rect-0-0-0']))),
      ).toBeLessThanOrEqual(5);
    } finally {
      serializer.dispose();
      graph.destroy();
    }
  },
);

/** A vertical list of rows as wide as it is. */
function buildList(rows: number) {
  const graph = createStandaloneSceneGraph();
  const localScene = new LocalScene(graph);
  const serializer = new DeltaSerializerV2(graph, localScene);
  graph.batchUpdate(() => {
    graph.addNode({
      ...createTestNode('frame', {
        transform: { width: 300, height: 100 },
        children: {
          clipContent: false,
          flexLayout: {
            ...DEFAULT_FLEX_LAYOUT,
            direction: 'vertical',
            sizing: { horizontal: 'fixed', vertical: 'hug' },
          },
        },
      }),
      id: 'list',
    });
    for (let row = 0; row < rows; row++)
      graph.addNode(
        {
          ...createTestNode('rect', {
            transform: { width: 300, height: 20 },
            layoutChild: {
              ...DEFAULT_FLEX_ITEM_LAYOUT,
              sizing: { horizontal: 'fill', vertical: 'fixed' },
            },
          }),
          id: `row-${row}`,
        },
        'list',
      );
  });
  materializeSceneGeometry(graph, [...graph.getAllNodes().keys()]);
  return { graph, localScene, serializer };
}

it('sends, of the layout around a change, only the children it moves', () => {
  const rows = 40;
  const { graph, localScene, serializer } = buildList(rows);
  const sent = (...changed: string[]) =>
    recordCount(serializer.serializeIncremental(new Set(changed)));
  try {
    serializer.serializeBulk();
    // How it looks moves nothing: the row and the list, or the list alone.
    graph.updateComponent('row-3', 'appearance', { opacity: 0.5 });
    expect(sent('row-3')).toBe(2);
    graph.updateComponent('list', 'appearance', { opacity: 0.5 });
    expect(sent('list')).toBe(1);
    // A taller row moves the two rows after it.
    graph.updateComponent('row-37', 'transform', { height: 30 });
    expect(sent('row-37')).toBe(4);
    // A preview frame follows the same rule.
    const owner = localScene.forOwner(Symbol('preview'));
    owner.overrideNode('row-37', { transform: { height: 40 } });
    expect(sent()).toBe(4);
    owner.clear();
    expect(sent()).toBe(4);
    // A wider list gives every row a new box.
    graph.updateComponent('list', 'transform', { width: 320 });
    expect(sent('list')).toBe(rows + 1);
  } finally {
    serializer.dispose();
    graph.destroy();
  }
});

it('lays out a child again when its parent stops deciding its height', () => {
  const graph = createStandaloneSceneGraph();
  const localScene = new LocalScene(graph);
  const serializer = new DeltaSerializerV2(graph, localScene);
  const pool = new DecodedPoolV2();
  const row = {
    ...DEFAULT_FLEX_LAYOUT,
    direction: 'horizontal' as const,
    padding: { top: 0, right: 0, bottom: 0, left: 0 },
  };
  graph.batchUpdate(() => {
    graph.addNode({
      ...createTestNode('frame', {
        transform: { width: 100, height: 60 },
        children: {
          clipContent: false,
          flexLayout: {
            ...row,
            sizing: { horizontal: 'fixed', vertical: 'fixed' },
          },
        },
      }),
      id: 'row',
    });
    graph.addNode(
      {
        ...createTestNode('frame', {
          transform: { width: 100, height: 60 },
          children: {
            clipContent: false,
            flexLayout: {
              ...row,
              sizing: { horizontal: 'hug', vertical: 'hug' },
            },
          },
          layoutChild: {
            ...DEFAULT_FLEX_ITEM_LAYOUT,
            sizing: { horizontal: 'fill', vertical: 'fill' },
          },
        }),
        id: 'card',
      },
      'row',
    );
    graph.addNode(
      {
        ...createTestNode('rect', { transform: { width: 10, height: 20 } }),
        id: 'content',
      },
      'card',
    );
  });
  const wrap = (on: boolean) => ({
    ...graph.getNode('row')!.components.children!,
    flexLayout: {
      ...graph.getNode('row')!.components.children!.flexLayout!,
      wrap: on,
    },
  });
  const cardAfter = (changed: string) => {
    applyDeltaV2ToPool(
      pool,
      serializer.serializeIncremental(new Set([changed])),
    );
    return pool.get(serializer.internedId('card')!);
  };
  try {
    materializeSceneGeometry(graph, [...graph.getAllNodes().keys()]);
    applyDeltaV2ToPool(pool, serializer.serializeBulk());
    const owner = localScene.forOwner(Symbol('preview'));
    // A row that wraps leaves the height of its children to their content.
    owner.overrideNode('row', { children: wrap(true) });
    expect(cardAfter('row')).toMatchObject({ h: 20 });
    owner.clear();
    expect(cardAfter('row')).toMatchObject({ h: 60 });
    graph.updateComponent('row', 'children', wrap(true));
    expect(cardAfter('row')).toMatchObject({ h: 20 });
    graph.updateComponent('row', 'children', wrap(false));
    expect(cardAfter('row')).toMatchObject({ h: 60 });
  } finally {
    serializer.dispose();
    graph.destroy();
  }
});

it('sends, of a list previewed in another order, only the children that move', () => {
  const { graph, localScene, serializer } = buildList(40);
  const owner = localScene.forOwner(Symbol('preview'));
  // A drag previews the place of every child, and the engine reports each of
  // them dirty for the preview alone.
  const previewOrder = (order: readonly string[]) => {
    order.forEach((id, place) =>
      owner.reorder(id, `a${String(place).padStart(3, '0')}`),
    );
    const ids = new Set(order);
    return recordCount(
      serializer.serializeIncremental(ids, undefined, true, ids),
    );
  };
  const rows = graph.getChildIds('list');
  const moved = [...rows];
  moved.splice(5, 0, ...moved.splice(3, 1));
  try {
    serializer.serializeBulk();
    expect(previewOrder(rows)).toBe(1);
    // The list, the three rows that change places and the new order.
    expect(previewOrder(moved)).toBe(5);
    expect(previewOrder(moved)).toBe(1);
    // A row edited in the same frame is sent whatever the preview says.
    graph.updateComponent('row-20', 'appearance', { opacity: 0.5 });
    expect(
      recordCount(serializer.serializeIncremental(new Set(['row-20']))),
    ).toBe(2);
    owner.clear();
    const all = new Set(rows);
    expect(
      recordCount(serializer.serializeIncremental(all, undefined, true, all)),
    ).toBe(5);
  } finally {
    serializer.dispose();
    graph.destroy();
  }
});

it('lays out a previewed node in its preview parent when its committed sibling changes', () => {
  const graph = createStandaloneSceneGraph();
  const localScene = new LocalScene(graph);
  const serializer = new DeltaSerializerV2(graph, localScene);
  const pool = new DecodedPoolV2();
  const column = (width: number) => ({
    transform: { width, height: 100 },
    children: {
      clipContent: false,
      flexLayout: {
        ...DEFAULT_FLEX_LAYOUT,
        direction: 'vertical' as const,
        sizing: { horizontal: 'fixed' as const, vertical: 'hug' as const },
        padding: { top: 0, right: 0, bottom: 0, left: 0 },
        distribution: { mode: 'packed', gap: 0 } as const,
      },
    },
  });
  try {
    graph.addNode({ ...createTestNode('frame', column(300)), id: 'page' });
    graph.addNode(
      { ...createTestNode('frame', column(300)), id: 'source' },
      'page',
    );
    graph.addNode(
      {
        ...createTestNode('rect', { transform: { width: 300, height: 20 } }),
        id: 'sibling',
      },
      'source',
    );
    graph.addNode(
      {
        ...createTestNode('rect', {
          transform: { width: 300, height: 20 },
          layoutChild: {
            ...DEFAULT_FLEX_ITEM_LAYOUT,
            sizing: { horizontal: 'fill', vertical: 'fixed' },
          },
        }),
        id: 'moved',
      },
      'source',
    );
    // A plain frame: no committed island reaches past it.
    graph.addNode(
      {
        ...createTestNode('frame', { transform: { width: 300, height: 100 } }),
        id: 'plain',
      },
      'page',
    );
    graph.addNode(
      { ...createTestNode('frame', column(100)), id: 'target' },
      'plain',
    );
    materializeSceneGeometry(graph, [...graph.getAllNodes().keys()]);
    applyDeltaV2ToPool(pool, serializer.serializeBulk());
    const moved = () => pool.get(serializer.internedId('moved')!);

    const owner = localScene.forOwner(Symbol('drag'));
    owner.reparent('moved', 'target');
    applyDeltaV2ToPool(pool, serializer.serializeIncremental(new Set()));
    expect(moved()).toMatchObject({ x: 0, y: 0, w: 100 });

    // The preview frame is unchanged; only the committed sibling moves.
    graph.updateComponent('sibling', 'transform', { height: 30 });
    applyDeltaV2ToPool(
      pool,
      serializer.serializeIncremental(new Set(['sibling'])),
    );
    expect(moved()).toMatchObject({ x: 0, y: 0, w: 100 });
  } finally {
    serializer.dispose();
    graph.destroy();
  }
});

it('re-sends no staged node a reallocation reaches', () => {
  const graph = createStandaloneSceneGraph();
  const localScene = new LocalScene(graph);
  const serializer = new DeltaSerializerV2(graph, localScene);
  const pool = new DecodedPoolV2();
  const column = (width: number, horizontal: 'start' | 'end' = 'start') => ({
    transform: { width, height: 100 },
    children: {
      clipContent: false,
      flexLayout: {
        ...DEFAULT_FLEX_LAYOUT,
        direction: 'vertical' as const,
        sizing: { horizontal: 'fixed' as const, vertical: 'fixed' as const },
        alignment: { horizontal, vertical: 'start' as const },
        padding: { top: 0, right: 0, bottom: 0, left: 0 },
        distribution: { mode: 'packed', gap: 0 } as const,
      },
    },
  });
  try {
    graph.addNode({ ...createTestNode('frame', column(300)), id: 'page' });
    graph.addNode(
      {
        ...createTestNode('frame', {
          ...column(300, 'end'),
          layoutChild: {
            ...DEFAULT_FLEX_ITEM_LAYOUT,
            sizing: { horizontal: 'fill', vertical: 'fixed' },
          },
        }),
        id: 'departing',
      },
      'page',
    );
    graph.addNode(
      {
        ...createTestNode('rect', { transform: { width: 40, height: 20 } }),
        id: 'inner',
      },
      'departing',
    );
    materializeSceneGeometry(graph, [...graph.getAllNodes().keys()]);
    applyDeltaV2ToPool(pool, serializer.serializeBulk());
    const inner = () => pool.get(serializer.internedId('inner')!);
    expect(inner()).toMatchObject({ x: 260 });

    const staged = new Set(['departing', 'inner']);
    serializer.setStagedArrivals({
      isStaged: (id) => staged.has(id),
      isDeparting: (id) => staged.has(id),
      isWireHidden: () => false,
      takeSlice: () => [],
      takeReveal: () => [],
    });
    graph.updateComponent('page', 'transform', { width: 200 });
    applyDeltaV2ToPool(
      pool,
      serializer.serializeIncremental(new Set(['page'])),
    );
    // Staged: left as the mirror holds it until its staging settles.
    expect(inner()).toMatchObject({ x: 260 });
  } finally {
    serializer.dispose();
    graph.destroy();
  }
});
