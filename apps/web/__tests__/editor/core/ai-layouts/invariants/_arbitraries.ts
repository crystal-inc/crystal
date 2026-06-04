import { fc } from '@fast-check/vitest';
import type { LayoutTreeNode, SpaceToken, LeafSize } from '@repo/ai/experiments/alt-layouts';

/**
 * Arbitraries for FLOW layout trees (stack + grid + leaf).
 *
 * `free` is DELIBERATELY EXCLUDED from `flowTreeArb`: a `free` container
 * absolutely positions its children by gx/gy percentages and lets them overlap
 * / exceed the frame on purpose (badges-on-cards, layered designs). The strict
 * no-overlap + in-bounds invariant only holds for FLOW subtrees, so feeding
 * `free` into it would (correctly) violate the property. `freeTreeArb` below
 * generates trees that MAY contain `free` and backs a separate, weaker
 * invariant (every leaf gets a box; the resolver never throws).
 *
 * Constraints (documented for the invariant's sake):
 *  - Leaf intrinsic size is FIXED at 24×16 (see `STUB_LEAF`) — small, so a
 *    bounded tree's content comfortably fits the fixed test frame. The
 *    in-bounds invariant only holds when content fits the frame: a flow layout
 *    with `min`/`start` alignment lays children out sequentially and OVERFLOWS
 *    (the engine never clamps) when total content exceeds the box — a single
 *    wide row of N leaves spans `Nw + (N-1)·maxGap`. We therefore cap the TOTAL
 *    leaf count so even a fully-horizontal arrangement fits the frame width:
 *    with w=24, maxGap=32, MAX_LEAVES=6 → 6·24 + 5·32 = 304 ≤ FRAME_W (360).
 *    No-overlap (the primary invariant) holds regardless of overflow because
 *    each fixed-size child occupies its own primary band; the leaf cap is only
 *    needed for the in-bounds half of the property in the flow case.
 *  - Depth ≤ 2 nesting, each container has 1–3 children. Trees exceeding
 *    `MAX_LEAVES` leaves are filtered out (rejected) by `flowTreeArb`.
 *  - Leaf ids are made globally unique by a post-generation relabel pass
 *    (`relabelLeafIds`) so the no-overlap check can key boxes by id.
 */

export const STUB_LEAF = { w: 24, h: 16 } as const;

/** Fixed frame for the invariant — generous relative to the leaf size + caps. */
export const FRAME_W = 360;
export const FRAME_H = 800;

/** Cap so a fully-horizontal line of leaves still fits FRAME_W (see header). */
export const MAX_LEAVES = 6;

const spaceToken: fc.Arbitrary<SpaceToken> = fc.constantFrom(
  'none',
  'xs',
  'sm',
  'md',
  'lg',
  'xl',
);

const leafSize: fc.Arbitrary<LeafSize> = fc.constantFrom('hug', 'fill', 'fixed');

const direction: fc.Arbitrary<'row' | 'col'> = fc.constantFrom('row', 'col');
const align: fc.Arbitrary<'start' | 'center' | 'end' | 'stretch'> = fc.constantFrom(
  'start',
  'center',
  'end',
  'stretch',
);
const justify: fc.Arbitrary<'start' | 'center' | 'end' | 'between'> = fc.constantFrom(
  'start',
  'center',
  'end',
  'between',
);

/**
 * A flow tree (no fixed numeric concerns). Bounded depth + a total-leaf-count
 * filter so even a fully-horizontal arrangement fits the frame and the
 * overflow-free in-bounds invariant holds for the flow case.
 */
export const flowTreeArb: fc.Arbitrary<LayoutTreeNode> = fc
  .letrec<{
    node: LayoutTreeNode;
    leaf: LayoutTreeNode;
    stack: LayoutTreeNode;
    grid: LayoutTreeNode;
  }>((tie) => ({
    leaf: fc.record({
      kind: fc.constant('leaf' as const),
      // Placeholder id; relabelLeafIds assigns unique ids after generation.
      id: fc.constant('?'),
      size: leafSize,
    }),
    stack: fc.record({
      kind: fc.constant('stack' as const),
      direction,
      gap: spaceToken,
      padding: spaceToken,
      align,
      justify,
      wrap: fc.boolean(),
      children: fc.array(tie('node'), { minLength: 1, maxLength: 3 }),
    }),
    grid: fc.record({
      kind: fc.constant('grid' as const),
      columns: fc.integer({ min: 1, max: 4 }),
      gap: spaceToken,
      children: fc.array(tie('node'), { minLength: 1, maxLength: 3 }),
    }),
    node: fc.oneof(
      { maxDepth: 2, depthIdentifier: 'node' },
      tie('leaf'),
      tie('stack'),
      tie('grid'),
    ),
  }))
  .node.filter((node) => collectLeafIds(node).length <= MAX_LEAVES);

/** A 0–100 percentage for a free child's gx/gy anchor. */
const gPercent: fc.Arbitrary<number> = fc.integer({ min: 0, max: 100 });

/**
 * A tree that MAY contain `free` containers (alongside stacks/grids/leaves).
 * `free` legitimately overlaps + exceeds the frame, so this backs ONLY the
 * weak invariant (every leaf gets a box, the resolver never throws) — never the
 * strict no-overlap/in-bounds property, which is FLOW-only (`flowTreeArb`).
 * Bounded by the same leaf cap so trees stay small.
 */
export const freeTreeArb: fc.Arbitrary<LayoutTreeNode> = fc
  .letrec<{
    node: LayoutTreeNode;
    freeChild: LayoutTreeNode;
    leaf: LayoutTreeNode;
    stack: LayoutTreeNode;
    grid: LayoutTreeNode;
    free: LayoutTreeNode;
  }>((tie) => ({
    leaf: fc.record({
      kind: fc.constant('leaf' as const),
      id: fc.constant('?'),
      size: leafSize,
    }),
    // A `free` child is any node plus its gx/gy anchor.
    freeChild: fc.record({
      base: tie('node'),
      gx: gPercent,
      gy: gPercent,
    }).map(({ base, gx, gy }) => ({ ...base, gx, gy }) as LayoutTreeNode),
    stack: fc.record({
      kind: fc.constant('stack' as const),
      direction,
      gap: spaceToken,
      padding: spaceToken,
      align,
      justify,
      wrap: fc.boolean(),
      children: fc.array(tie('node'), { minLength: 1, maxLength: 3 }),
    }),
    grid: fc.record({
      kind: fc.constant('grid' as const),
      columns: fc.integer({ min: 1, max: 4 }),
      gap: spaceToken,
      children: fc.array(tie('node'), { minLength: 1, maxLength: 3 }),
    }),
    free: fc.record({
      kind: fc.constant('free' as const),
      children: fc.array(tie('freeChild'), { minLength: 1, maxLength: 3 }),
    }),
    node: fc.oneof(
      { maxDepth: 2, depthIdentifier: 'node' },
      tie('leaf'),
      tie('stack'),
      tie('grid'),
      tie('free'),
    ),
  }))
  .node.filter((node) => collectLeafIds(node).length <= MAX_LEAVES);

/** Assign globally-unique ids to every leaf (depth-first order). */
export function relabelLeafIds(node: LayoutTreeNode): LayoutTreeNode {
  let counter = 0;
  const walk = (n: LayoutTreeNode): LayoutTreeNode => {
    if (n.kind === 'leaf') {
      return { ...n, id: `leaf-${counter++}` };
    }
    return { ...n, children: n.children.map(walk) };
  };
  return walk(node);
}

/** Collect every leaf id in a tree. */
export function collectLeafIds(node: LayoutTreeNode): string[] {
  if (node.kind === 'leaf') return [node.id];
  return node.children.flatMap(collectLeafIds);
}
