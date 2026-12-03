/**
 * An incremental delta reaches every node a Flex reallocation moves.
 *
 * Invariant — for any tree of Flex frames (fixed / hug containers, fill /
 * fixed / hug items, any alignment) and any sequence of committed edits and
 * preview overrides, the mirror the incremental deltas build places every
 * node exactly where a fresh bulk of the same effective scene does. The
 * serializer sends only the enclosing islands; a container whose solve
 * changes a nested container's allocation pulls that container in, so a
 * missed descendant shows up here as a stale box.
 */
import { describe, expect } from 'vitest';
import { fc, it } from '@fast-check/vitest';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  DEFAULT_FLEX_LAYOUT,
} from '@repo/engine/layout';
import { LocalScene, type SceneGraph } from '@repo/engine/scene';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import { DeltaSerializerV2 } from '../../../../src/render-core/delta/DeltaSerializerV2';
import { materializeSceneGeometry } from '../../../../src/systems/SceneGeometryProjection';
import { applyDeltaV2ToPool, DecodedPoolV2 } from '../_deltaDecodeV2';

type Sizing = 'fixed' | 'hug' | 'fill';
interface FrameSpec {
  readonly kind: 'frame';
  readonly direction: 'horizontal' | 'vertical';
  readonly hug: boolean;
  readonly align: 'start' | 'center' | 'end';
  readonly item: Sizing;
  readonly width: number;
  readonly children: readonly TreeSpec[];
}
interface RectSpec {
  readonly kind: 'rect';
  readonly item: Exclude<Sizing, 'hug'>;
  readonly width: number;
}
type TreeSpec = FrameSpec | RectSpec;

const size = fc.integer({ min: 10, max: 200 });
const rect = fc.record({
  kind: fc.constant('rect' as const),
  item: fc.constantFrom('fixed' as const, 'fill' as const),
  width: size,
});
const frame = (children: fc.Arbitrary<TreeSpec[]>) =>
  fc.record({
    kind: fc.constant('frame' as const),
    direction: fc.constantFrom('horizontal' as const, 'vertical' as const),
    hug: fc.boolean(),
    align: fc.constantFrom('start' as const, 'center' as const, 'end' as const),
    // Fill is what a reallocation travels through: weight it.
    item: fc.constantFrom(
      'fixed' as const,
      'hug' as const,
      'fill' as const,
      'fill' as const,
    ),
    width: size,
    children,
  });
const tree = fc.letrec<{ node: TreeSpec }>((tie) => ({
  node: fc.oneof(
    { maxDepth: 5, depthSize: 'medium', withCrossShrink: true },
    { arbitrary: rect, weight: 1 },
    { arbitrary: frame(fc.array(tie('node'), { maxLength: 3 })), weight: 3 },
  ),
})).node;

const edit = fc.record({
  pick: fc.nat(),
  width: size,
  preview: fc.boolean(),
  release: fc.boolean(),
});

function build(graph: SceneGraph, root: TreeSpec): string[] {
  const ids: string[] = [];
  const add = (spec: TreeSpec, parentId: string | null) => {
    const id = `n${ids.length}`;
    ids.push(id);
    const sizing =
      spec.item === 'fill'
        ? 'fill'
        : spec.kind === 'frame' && spec.item === 'hug'
          ? 'hug'
          : 'fixed';
    const layoutChild =
      parentId === null
        ? {}
        : {
            layoutChild: {
              ...DEFAULT_FLEX_ITEM_LAYOUT,
              sizing: { horizontal: sizing, vertical: sizing },
            },
          };
    if (spec.kind === 'rect') {
      graph.addNode(
        {
          ...createTestNode('rect', {
            transform: { width: spec.width, height: 20 },
            ...layoutChild,
          }),
          id,
        },
        parentId,
      );
      return;
    }
    const containerSizing = spec.hug ? 'hug' : 'fixed';
    graph.addNode(
      {
        ...createTestNode('frame', {
          transform: { width: spec.width, height: 60 },
          children: {
            clipContent: false,
            flexLayout: {
              ...DEFAULT_FLEX_LAYOUT,
              direction: spec.direction,
              sizing: {
                horizontal: containerSizing,
                vertical: containerSizing,
              },
              alignment: { horizontal: spec.align, vertical: spec.align },
              padding: { top: 2, right: 2, bottom: 2, left: 2 },
              distribution: { mode: 'packed', gap: 3 },
            },
          },
          ...layoutChild,
        }),
        id,
      },
      parentId,
    );
    for (const child of spec.children) add(child, id);
  };
  add(root, null);
  return ids;
}

function boxes(
  serializer: DeltaSerializerV2,
  pool: DecodedPoolV2,
  ids: string[],
) {
  return ids.map((id) => {
    const shape = pool.get(serializer.internedId(id)!);
    return shape && [id, shape.x, shape.y, shape.w, shape.h];
  });
}

describe('incremental Flex reflow', () => {
  it.prop([tree, fc.array(edit, { minLength: 1, maxLength: 6 })], {
    numRuns: 80,
  })('matches a fresh bulk of the same scene', (root, edits) => {
    const graph = createStandaloneSceneGraph();
    const localScene = new LocalScene(graph);
    const owner = localScene.forOwner(Symbol('preview'));
    const serializer = new DeltaSerializerV2(graph, localScene);
    const pool = new DecodedPoolV2();
    try {
      const ids = build(graph, root);
      materializeSceneGeometry(graph, ids);
      applyDeltaV2ToPool(pool, serializer.serializeBulk());
      const previewed = new Set<string>();
      for (const { pick, width, preview, release } of edits) {
        const id = ids[pick % ids.length]!;
        if (release && previewed.size > 0) {
          const released = [...previewed][pick % previewed.size]!;
          owner.releaseOverride(released);
          previewed.delete(released);
          applyDeltaV2ToPool(
            pool,
            serializer.serializeIncremental(new Set([released])),
          );
        } else if (preview) {
          owner.overrideNode(id, { transform: { width } });
          previewed.add(id);
          applyDeltaV2ToPool(
            pool,
            serializer.serializeIncremental(new Set([id])),
          );
        } else {
          graph.updateComponent(id, 'transform', { width });
          applyDeltaV2ToPool(
            pool,
            serializer.serializeIncremental(new Set([id])),
          );
        }
        const fresh = new DeltaSerializerV2(graph, localScene);
        const expected = new DecodedPoolV2();
        try {
          applyDeltaV2ToPool(expected, fresh.serializeBulk());
          expect(boxes(serializer, pool, ids)).toEqual(
            boxes(fresh, expected, ids),
          );
        } finally {
          fresh.dispose();
        }
      }
    } finally {
      serializer.dispose();
      graph.destroy();
    }
  });
});
