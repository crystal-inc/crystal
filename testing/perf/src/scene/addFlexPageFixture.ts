import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  DEFAULT_FLEX_LAYOUT,
  type FlexLayout,
} from '@repo/engine/layout';
import { createNode } from '@repo/engine/nodes';
import type { SceneGraph } from '@repo/engine/scene';

/**
 * A captured-page-like Flex tree: a page column of Fill sections, each holding
 * Fill rows of fixed cards. `rect-0-0-0` sits in a two-card row; every other
 * row holds `cardsPerRow` cards, so the tree grows with the scene while the
 * islands enclosing that rect do not. Built settled (every box is the one its
 * layout solves to), so an edit that reallocates nothing moves nothing else.
 */
export function addFlexPageFixture(
  graph: SceneGraph,
  cardsPerRow: number,
): void {
  const gap = 4;
  const card = 40;
  const layout = (
    direction: FlexLayout['direction'],
    vertical: 'hug' | 'fixed',
  ): FlexLayout => ({
    ...DEFAULT_FLEX_LAYOUT,
    direction,
    sizing: { horizontal: 'fixed', vertical },
    padding: { top: 0, right: 0, bottom: 0, left: 0 },
    distribution: { mode: 'packed', gap },
  });
  const fill = {
    ...DEFAULT_FLEX_ITEM_LAYOUT,
    sizing: { horizontal: 'fill' as const, vertical: 'hug' as const },
  };
  const width = Math.max(cardsPerRow, 2) * (card + gap);
  const rowHeight = card;
  const sectionHeight = 3 * rowHeight + 2 * gap;
  const frame = (
    id: string,
    parentId: string | null,
    init: Parameters<typeof createNode>[1],
  ) => graph.addNode({ ...createNode('frame', init), id }, parentId);
  graph.batchUpdate(() => {
    frame('flex-page', null, {
      transform: {
        x: -width - 200,
        y: 0,
        width,
        height: 4 * sectionHeight + 3 * gap,
        rotation: 0,
      },
      children: { clipContent: false, flexLayout: layout('vertical', 'hug') },
    });
    for (let s = 0; s < 4; s++) {
      frame(`section-${s}`, 'flex-page', {
        transform: {
          x: 0,
          y: s * (sectionHeight + gap),
          width,
          height: sectionHeight,
          rotation: 0,
        },
        children: { clipContent: false, flexLayout: layout('vertical', 'hug') },
        layoutChild: fill,
      });
      for (let r = 0; r < 3; r++) {
        const row = `row-${s}-${r}`;
        frame(row, `section-${s}`, {
          transform: {
            x: 0,
            y: r * (rowHeight + gap),
            width,
            height: rowHeight,
            rotation: 0,
          },
          children: {
            clipContent: false,
            flexLayout: layout('horizontal', 'hug'),
          },
          layoutChild: fill,
        });
        const cards = s === 0 && r === 0 ? 2 : cardsPerRow;
        for (let c = 0; c < cards; c++) {
          const cardId = `card-${s}-${r}-${c}`;
          frame(cardId, row, {
            transform: {
              x: c * (card + gap),
              y: 0,
              width: card,
              height: card,
              rotation: 0,
            },
            children: {
              clipContent: false,
              flexLayout: layout('vertical', 'fixed'),
            },
          });
          graph.addNode(
            {
              ...createNode('rect', {
                transform: {
                  x: 0,
                  y: 0,
                  width: card,
                  height: card / 2,
                  rotation: 0,
                },
              }),
              id: `rect-${s}-${r}-${c}`,
            },
            cardId,
          );
        }
      }
    }
  });
}
