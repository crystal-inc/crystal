/**
 * Gives every h2 and h3 of an MDX page an id from its text, in its own
 * language's letters, and a link to itself, so a section can be linked and the docs' "On this page" can list
 * it. Ids are unique within a page (a repeated heading gets `-2`, `-3`…).
 * No dependencies: the tree is walked by hand.
 */
const HEADINGS = new Set(['h2', 'h3']);

function textOf(node) {
  if (node.type === 'text') return node.value;
  return (node.children ?? []).map(textOf).join('');
}

export function slugify(text) {
  return (
    text
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      // Accents are gone from Latin letters; put kana with their voicing marks
      // back together (パ, not ハ and a mark).
      .normalize('NFC')
      // Letters and digits of any script, so a heading in Japanese or Hindi
      // keeps its words (and the marks Devanagari writes its vowels with).
      .replace(/[^\p{L}\p{M}\p{N}\s-]/gu, '')
      .trim()
      .replace(/\s+/g, '-')
      .replace(/-+/g, '-')
  );
}

export default function rehypeHeadingAnchors() {
  return (tree) => {
    const seen = new Map();
    const walk = (node) => {
      if (node.type === 'element' && HEADINGS.has(node.tagName)) {
        const base = slugify(textOf(node)) || 'section';
        const count = (seen.get(base) ?? 0) + 1;
        seen.set(base, count);
        const id = count === 1 ? base : `${base}-${count}`;
        node.properties = { ...node.properties, id };
        node.children = [
          ...node.children,
          {
            type: 'element',
            tagName: 'a',
            properties: {
              className: ['heading-anchor'],
              href: `#${id}`,
              ariaHidden: 'true',
              tabIndex: -1,
            },
            children: [{ type: 'text', value: '#' }],
          },
        ];
        return;
      }
      for (const child of node.children ?? []) walk(child);
    };
    walk(tree);
  };
}
