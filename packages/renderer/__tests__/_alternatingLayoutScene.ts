import { createStandaloneSceneGraph } from '@repo/engine/testing';
import type { SceneGraph } from '@repo/engine/scene';
import { createNode } from '@repo/engine/nodes';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  DEFAULT_FLEX_LAYOUT,
} from '@repo/engine/layout';

/**
 * A wrapped row whose Fill items carry no wrap basis and a gap that overlaps
 * them completely: each solve breaks lines by the widths the previous solve
 * allocated, so the layout alternates between two answers forever. Reduced
 * from a captured editor tab strip that lost its `wrapBasis` in transit.
 */
export function alternatingLayoutScene(wrapBasis?: number): {
  graph: SceneGraph;
  ids: string[];
} {
  const graph = createStandaloneSceneGraph();
  const container = createNode('frame', {
    transform: { x: 0, y: 0, width: 118, height: 30 },
    children: {
      clipContent: false,
      flexLayout: {
        ...DEFAULT_FLEX_LAYOUT,
        direction: 'horizontal',
        sizing: { horizontal: 'fixed', vertical: 'hug' },
        distribution: { mode: 'packed', gap: -118 },
        wrap: true,
        counterAxis: { mode: 'auto', gap: -118 },
        padding: { top: 0, right: 0, bottom: -7, left: 0 },
      },
    },
  });
  graph.addNode(container, null);
  // The items' own padding is what makes line membership depend on the
  // allocated width: a Fill item never shrinks below its padding box.
  const children = [
    { height: 37, vertical: 'fixed' as const, padding: [24, 118, 1, -12] },
    { height: 37, vertical: 'fixed' as const, padding: null },
    { height: 30, vertical: 'hug' as const, padding: [5, 9, 5, 14] },
  ].map(({ height, vertical, padding }) => {
    const child = createNode('frame', {
      transform: { x: 0, y: 0, width: 118, height },
      children: {
        clipContent: false,
        ...(padding === null
          ? {}
          : {
              flexLayout: {
                ...DEFAULT_FLEX_LAYOUT,
                sizing: { horizontal: 'fixed', vertical: 'fixed' },
                padding: {
                  top: padding[0]!,
                  right: padding[1]!,
                  bottom: padding[2]!,
                  left: padding[3]!,
                },
              },
            }),
      },
      layoutChild: {
        ...DEFAULT_FLEX_ITEM_LAYOUT,
        sizing: { horizontal: 'fill', vertical },
        ...(wrapBasis === undefined ? {} : { wrapBasis }),
      },
    });
    graph.addNode(child, container.id);
    return child;
  });
  return { graph, ids: [container.id, ...children.map((c) => c.id)] };
}
