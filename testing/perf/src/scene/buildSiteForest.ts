import { DEFAULT_FLEX_LAYOUT, type FlexLayout } from '@repo/engine/layout';
import {
  buildTextDocFragment,
  createNode,
  type BaseNode,
  type NodeType,
  type TextComponent,
} from '@repo/engine/nodes';
import { solidFill } from '@repo/paint';

/**
 * A captured-site-like forest for insertion work: one page column holding
 * sections, each a heading plus rows of auto-layout cards (text, rect, image).
 * Parents come before children, as an importer hands them to `insertNodeForest`.
 * Deterministic: ids and geometry depend only on `sections`.
 */
export function buildSiteForest(sections: number): BaseNode[] {
  const nodes: BaseNode[] = [];
  let next = 0;
  const add = (
    type: NodeType,
    parentId: string | null,
    init: Parameters<typeof createNode>[1],
  ): BaseNode => {
    const node = createNode(type, init);
    node.id = `site-${next++}`;
    node.name = `${type} ${next}`;
    node.parentId = parentId;
    nodes.push(node);
    return node;
  };
  const column = (gap: number, padding: number): FlexLayout => ({
    ...DEFAULT_FLEX_LAYOUT,
    direction: 'vertical',
    distribution: { mode: 'packed', gap },
    padding: { top: padding, right: padding, bottom: padding, left: padding },
  });
  const row: FlexLayout = {
    ...DEFAULT_FLEX_LAYOUT,
    direction: 'horizontal',
    distribution: { mode: 'packed', gap: 16 },
  };
  const text = (parentId: string, words: string, width: number) =>
    add('text', parentId, {
      transform: { width, height: 24 },
      text: textComponent(
        buildTextDocFragment([
          {
            runs: [
              {
                text: words,
                marks: [
                  { type: 'fontSize', attrs: { value: 16, tokenRef: null } },
                ],
              },
            ],
          },
        ]),
      ),
    });

  const page = add('frame', null, {
    transform: { width: 1440, height: sections * 700 },
    children: { clipContent: true, flexLayout: column(0, 0) },
  });
  for (let s = 0; s < sections; s++) {
    const section = add('frame', page.id, {
      transform: { width: 1440, height: 700 },
      children: { clipContent: false, flexLayout: column(24, 48) },
    });
    text(section.id, `Section ${s} heading`, 600);
    for (let r = 0; r < 2; r++) {
      const cards = add('frame', section.id, {
        transform: { width: 1344, height: 280 },
        children: { clipContent: false, flexLayout: row },
      });
      for (let c = 0; c < 6; c++) {
        const card = add('frame', cards.id, {
          transform: { width: 210, height: 280 },
          children: { clipContent: true, flexLayout: column(8, 12) },
        });
        text(card.id, `Card ${s}.${r}.${c} title`, 186);
        text(card.id, 'A short body line for the card', 186);
        add('rect', card.id, {
          transform: { width: 186, height: 80 },
          fills: { fills: [solidFill({ r: 0.2, g: 0.3, b: 0.8, a: 1 })] },
        });
        add('image', card.id, {
          transform: { width: 186, height: 80 },
          image: { src: `site://card-${c}.png`, fit: 'cover' },
        });
      }
    }
  }
  return nodes;
}

function textComponent(doc: TextComponent['doc']): TextComponent {
  return {
    autoResize: 'fixed',
    verticalAlign: 'top',
    textTruncation: 'none',
    maxLines: null,
    leadingTrim: 'none',
    hangingPunctuation: false,
    hangingList: false,
    doc,
  };
}
