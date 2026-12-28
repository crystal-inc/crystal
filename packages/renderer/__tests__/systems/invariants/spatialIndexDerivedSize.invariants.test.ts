import { describe, expect } from 'vitest';
import { fc, it } from '@fast-check/vitest';
import { createNode } from '@repo/engine/nodes';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  DEFAULT_FLEX_LAYOUT,
} from '@repo/engine/layout';
import { indexedGeometry } from './_indexedGeometry';

const editArb = fc.record({
  kind: fc.constantFrom(
    'add',
    'add',
    'resize',
    'resize',
    'move',
    'rotate',
    'flip',
    'skew',
    'reparent',
    'gap',
    'center',
    'sizing',
    'remove',
  ),
  at: fc.nat(),
  to: fc.nat(),
  value: fc.integer({ min: 1, max: 40 }),
});

const flex = (over: object) => ({
  clipContent: false,
  flexLayout: {
    ...DEFAULT_FLEX_LAYOUT,
    direction: 'vertical' as const,
    sizing: { horizontal: 'hug' as const, vertical: 'hug' as const },
    distribution: { mode: 'packed' as const, gap: 4 },
    ...over,
  },
});

/** Two translated boards; a hugging column of hugging cards; a free frame with pinned children. */
function seed(graph: ReturnType<typeof indexedGeometry>['graph']) {
  const add = (
    id: string,
    parent: string | null,
    transform: object,
    components: object = {},
    type: 'frame' | 'rect' = 'frame',
  ) =>
    graph.addNode(
      { ...createNode(type, { transform, ...components } as never), id },
      parent,
    );
  graph.batchUpdate(() => {
    add('a', null, { x: 0, y: 0, width: 600, height: 600 });
    add('b', null, { x: 900, y: 40, width: 600, height: 600 });
    add(
      'column',
      'a',
      { x: 20, y: 30, width: 200, height: 100 },
      {
        children: flex({}),
      },
    );
    for (const card of ['one', 'two', 'three']) {
      add(
        card,
        'column',
        { x: 0, y: 0, width: 100, height: 40 },
        {
          children: flex({}),
        },
      );
      for (const leaf of ['x', 'y'])
        add(
          `${card}-${leaf}`,
          card,
          { x: 0, y: 0, width: 50, height: 10 },
          {},
          'rect',
        );
    }
    add(
      'row',
      'column',
      { x: 0, y: 0, width: 100, height: 40 },
      {
        children: flex({ direction: 'horizontal' }),
        layoutChild: {
          ...DEFAULT_FLEX_ITEM_LAYOUT,
          sizing: { horizontal: 'fill', vertical: 'hug' },
        },
      },
    );
    add('row-frame', 'row', { x: 0, y: 0, width: 60, height: 30 });
    add(
      'pinned',
      'row-frame',
      { x: 5, y: 5, width: 20, height: 10 },
      {
        constraints: { horizontal: 'max', vertical: 'center' },
      },
    );
    add('free', 'b', { x: 10, y: 10, width: 300, height: 200 });
    add(
      'stretched',
      'free',
      { x: 10, y: 10, width: 280, height: 20 },
      {
        constraints: { horizontal: 'stretch', vertical: 'max' },
      },
    );
  });
}

describe('the indexes while derived sizes change', () => {
  let keptInPlace = 0;
  it.prop(
    [
      fc.boolean(),
      fc.array(fc.array(editArb, { minLength: 1, maxLength: 3 }), {
        minLength: 1,
        maxLength: 8,
      }),
    ],
    { numRuns: 60 },
  )(
    'hold what a full rebuild holds, whatever the frames changed',
    (publishes, frames) => {
      const scene = indexedGeometry(publishes);
      const { graph } = scene;
      try {
        seed(graph);
        scene.nextDirty();
        scene.frame(scene.allDirty());
        let serial = 0;
        for (const edits of frames) {
          graph.batchUpdate(() => {
            for (const { kind, at, to, value } of edits) {
              const ids = [...graph.getAllNodes().keys()].sort();
              const id = ids[at % ids.length]!;
              const node = graph.getNode(id)!;
              const parents = ids.filter(
                (other) =>
                  graph.getNode(other)!.type === 'frame' &&
                  other !== id &&
                  !graph.getAncestors(other).some((up) => up.id === id),
              );
              const parent = parents[to % Math.max(1, parents.length)];
              const own = node.components.transform;
              const layout = node.components.children?.flexLayout;
              const place = (transform: object) =>
                graph.updateComponent(id, 'transform', transform as never);
              const lay = (over: object) =>
                layout &&
                graph.updateComponent(id, 'children', {
                  flexLayout: { ...layout, ...over },
                } as never);
              if (kind === 'add' && parent)
                graph.addNode(
                  {
                    ...createNode('rect', {
                      transform: {
                        x: value,
                        y: value,
                        width: 30,
                        height: value,
                      },
                    }),
                    id: `added-${(serial += 1)}`,
                  },
                  parent,
                );
              else if (kind === 'resize')
                place({ width: own.width + value, height: own.height + value });
              else if (kind === 'move')
                place({ x: own.x + value, y: own.y - 1 });
              else if (kind === 'rotate')
                place({ rotation: value % 2 ? value : 0 });
              else if (kind === 'flip')
                place({ flipHorizontal: !own.flipHorizontal });
              else if (kind === 'skew') place({ skew: value % 2 ? value : 0 });
              else if (kind === 'reparent' && parent && node.parentId !== null)
                graph.moveNode(id, parent);
              else if (kind === 'gap')
                lay({ distribution: { mode: 'packed', gap: value } });
              else if (kind === 'center')
                lay({ alignment: { horizontal: 'center', vertical: 'end' } });
              else if (kind === 'sizing')
                lay({
                  sizing: {
                    horizontal: value % 2 ? 'fixed' : 'hug',
                    vertical: value % 3 ? 'hug' : 'fixed',
                  },
                });
              else if (kind === 'remove' && node.parentId !== null)
                graph.removeNode(id);
            }
          });
          for (let turn = 0; turn < 12; turn += 1) {
            const dirty = scene.nextDirty();
            if (dirty.isEmpty) break;
            scene.frame(dirty);
            expect(scene.held()).toEqual(scene.rebuilt());
          }
        }
        keptInPlace += scene.keptInPlace();
      } finally {
        scene.close();
      }
    },
  );

  it('exercised boxes that grew where they stand', () => {
    expect(keptInPlace).toBeGreaterThan(0);
  });
});
