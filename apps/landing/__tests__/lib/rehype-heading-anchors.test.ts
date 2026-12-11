import { describe, expect, it } from 'vitest';
import rehypeHeadingAnchors, {
  slugify,
} from '../../src/lib/mdx/rehype-heading-anchors.mjs';

type Node = {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: Node[];
};

const text = (value: string): Node => ({ type: 'text', value });
const element = (tagName: string, ...children: Node[]): Node => ({
  type: 'element',
  tagName,
  properties: {},
  children,
});

function run(...children: Node[]): Node {
  const tree: Node = { type: 'root', children };
  rehypeHeadingAnchors()(tree);
  return tree;
}

describe('rehype heading anchors', () => {
  it('slugs a question heading the way a link would write it', () => {
    expect(slugify('How do I add auto layout?')).toBe(
      'how-do-i-add-auto-layout',
    );
    expect(slugify('The .crystal format')).toBe('the-crystal-format');
  });

  it('keeps the letters of a heading in any language, whole', () => {
    expect(slugify('Café et crème')).toBe('cafe-et-creme');
    // パ stays one letter, as the heading writes it, not ハ and a mark.
    expect(slugify('図形をパスに変える')).toBe('図形をパスに変える');
    expect(slugify('図形をパスに変える').normalize('NFC')).toBe(
      slugify('図形をパスに変える'),
    );
    expect(slugify('पथ में बदलें')).toBe('पथ-में-बदलें');
    expect(slugify('把形状转换为路径？')).toBe('把形状转换为路径');
  });

  it('gives h2 and h3 an id and a link to itself, and leaves other headings alone', () => {
    const tree = run(
      element('h2', text('Set '), element('code', text('gap'))),
      element('h3', text('Hug')),
      element('h4', text('Deep')),
    );
    const [h2, h3, h4] = tree.children as Node[];

    expect(h2?.properties?.id).toBe('set-gap');
    expect(h2?.children?.at(-1)?.properties?.href).toBe('#set-gap');
    expect(h3?.properties?.id).toBe('hug');
    expect(h4?.properties?.id).toBeUndefined();
  });

  it('keeps ids unique when a heading repeats', () => {
    const tree = run(
      element('h2', text('Where next?')),
      element('h2', text('Where next?')),
    );
    expect(
      (tree.children as Node[]).map((node) => node.properties?.id),
    ).toEqual(['where-next', 'where-next-2']);
  });
});
