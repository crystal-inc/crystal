import { fc } from '@fast-check/vitest';
import type { FlexNode, FlexStyle } from '@/features/editor/core/ai-layouts/resolveFlexTree';

/**
 * Arbitraries for FLEX trees fed to `resolveFlexTree` (Yoga) — the NEW resolver.
 *
 * (Distinct from the sibling `_arbitraries.ts`, which backs the OLD
 * `resolveLayoutTree` invariant over the bespoke stack/grid/free tree.)
 *
 * The invariant they back: for content that FITS the frame, every resolved leaf
 * box is in-bounds (≥0, ≤ frame, small epsilon) AND no two leaf boxes overlap
 * (positive-area intersection 0). Yoga flex does NOT clamp overflow — if content
 * exceeds the frame it legitimately spills (`flexShrink`/sizing would be the real
 * fix). So this arbitrary is DELIBERATELY constrained to fitting content:
 *
 *  - Leaf intrinsic size is FIXED and small (`STUB_LEAF` 24×16), so a bounded
 *    tree comfortably fits the generous fixed frame.
 *  - Leaf count is capped (`MAX_LEAVES`) so even a single fully-horizontal row of
 *    leaves fits the frame width: with w=24, maxGap=16, MAX_LEAVES=8 →
 *    8·24 + 7·16 = 304 ≤ FRAME_W (480). The same bound keeps a fully-vertical
 *    column within FRAME_H. Trees exceeding the cap are filtered out.
 *  - Depth ≤ 4; each container has 1–3 children.
 *  - Gap / padding are bounded small (0–16 / 0–12) for the same fit reason.
 *  - `flexGrow` is DELIBERATELY EXCLUDED — grow redistributes free space but
 *    never causes overlap; it complicates the fit accounting without testing
 *    anything the no-overlap property doesn't already cover at fixed sizes.
 *  - `alignItems:stretch` (generated) expands a leaf along the cross axis to fill
 *    its line — it stays within the frame at these sizes (cross extent ≤ frame)
 *    and within its own band, so it can't overlap a sibling. Covered, not excluded.
 *  - Leaf `dataId`s are made globally unique by a post-generation relabel pass so
 *    the no-overlap check can key boxes by id.
 */

export const STUB_LEAF = { w: 24, h: 16 } as const;

/** Generous fixed frame relative to the leaf size + caps. */
export const FRAME_W = 480;
export const FRAME_H = 1000;

/** Cap so a fully-horizontal line of leaves still fits FRAME_W (see header). */
export const MAX_LEAVES = 8;

const flexDirection: fc.Arbitrary<NonNullable<FlexStyle['flexDirection']>> =
  fc.constantFrom('row', 'column');

const justifyContent: fc.Arbitrary<NonNullable<FlexStyle['justifyContent']>> =
  fc.constantFrom(
    'flex-start',
    'center',
    'flex-end',
    'space-between',
    'space-around',
    'space-evenly',
  );

const alignItems: fc.Arbitrary<NonNullable<FlexStyle['alignItems']>> =
  fc.constantFrom('flex-start', 'center', 'flex-end', 'stretch');

const containerStyle: fc.Arbitrary<FlexStyle> = fc.record({
  flexDirection,
  justifyContent,
  alignItems,
  gap: fc.integer({ min: 0, max: 16 }),
  padding: fc.integer({ min: 0, max: 12 }),
});

/**
 * A flex tree of containers + leaves. Bounded depth + a total-leaf-count filter
 * so even a fully-linear arrangement fits the frame and the in-bounds half of
 * the invariant holds.
 */
export const flexTreeArb: fc.Arbitrary<FlexNode> = fc
  .letrec<{
    node: FlexNode;
    leaf: FlexNode;
    container: FlexNode;
  }>((tie) => ({
    // Placeholder dataId; relabelLeafIds assigns unique ids after generation.
    leaf: fc.constant<FlexNode>({ dataId: '?' }),
    container: fc.record({
      style: containerStyle,
      children: fc.array(tie('node'), { minLength: 1, maxLength: 3 }),
    }),
    node: fc.oneof(
      { maxDepth: 4, depthIdentifier: 'node' },
      tie('leaf'),
      tie('container'),
    ),
  }))
  .node.filter((node) => collectLeafIds(node).length <= MAX_LEAVES);

/** Assign globally-unique dataIds to every leaf (depth-first order). */
export function relabelLeafIds(node: FlexNode): FlexNode {
  let counter = 0;
  const walk = (n: FlexNode): FlexNode => {
    if ('dataId' in n) return { ...n, dataId: `leaf-${counter++}` };
    return { ...n, children: n.children.map(walk) };
  };
  return walk(node);
}

/** Collect every leaf dataId in a tree (depth-first). */
export function collectLeafIds(node: FlexNode): string[] {
  if ('dataId' in node) return [node.dataId];
  return node.children.flatMap(collectLeafIds);
}
