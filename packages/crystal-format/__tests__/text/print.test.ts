import { describe, expect, it } from 'vitest';
import { emptyDocument, withNode } from '../../src/model/document';
import type { CrystalDocument, CrystalNode } from '../../src/model/types';
import { parse } from '../../src/text/parse';
import { print, printOpenTag } from '../../src/text/print';
import { canonicalizeTextDoc } from '../../src/text/richText';

function sample(): CrystalDocument {
  let doc: CrystalDocument = {
    ...emptyDocument(),
    pages: [
      { id: 'p1', name: 'Home' },
      { id: 'p2', name: 'Empty' },
    ],
    tokenSets: [
      {
        id: 'core',
        name: 'Core',
        status: 'enabled',
        tokens: [
          {
            path: 'color.brand',
            type: 'color',
            value: { type: 'color', source: '#5b6cff' },
          },
        ],
      },
    ],
  };
  const n = (
    node: Omit<CrystalNode, 'pageId'> & { pageId?: string },
    index?: number,
  ) => {
    doc = withNode(doc, { pageId: 'p1', ...node }, index);
  };
  n({
    id: 'hero',
    type: 'frame',
    parentId: null,
    attrs: {
      fill: '#0b1020',
      name: 'Hero',
      h: 720,
      w: 1440,
      y: 0,
      x: 0,
      layout: 'column',
      padding: 48,
      gap: 24,
    },
    text: null,
  });
  n({
    id: 'hero.title',
    type: 'text',
    parentId: 'hero',
    attrs: { name: 'Title', x: 48, y: 48, w: 800, h: 64 },
    text: canonicalizeTextDoc({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'Write ' },
            {
              type: 'text',
              text: 'together',
              marks: [
                { type: 'fontWeight', attrs: { value: 700, tokenRef: null } },
              ],
            },
          ],
        },
      ],
    }),
  });
  n({
    id: 'hero.cta',
    type: 'frame',
    parentId: 'hero',
    attrs: {
      name: 'CTA',
      x: 48,
      y: 160,
      w: 160,
      h: 48,
      of: 'Button/Primary',
      ofSet: 'Button',
    },
    text: null,
  });
  n({
    id: 'r',
    type: 'rect',
    parentId: null,
    attrs: { name: 'R', x: 10, y: 10, w: 5, h: 5.5, radius: [1, 2, 3, 4] },
    text: null,
  });
  return doc;
}

const EXPECTED = `<Crystal version="1" baseFontSize={16}>
  <Tokens id="core" name="Core">
    color color {
      brand: #5b6cff;
    }
  </Tokens>
  <Page id="p1" name="Home">
    <Frame id="hero" name="Hero" x={0} y={0} w={1440} h={720} fill="#0b1020" layout="column" padding={48} gap={24}>
      <Text id="hero.title" name="Title" x={48} y={48} w={800} h={64}>Write <b>together</b></Text>
      <Instance id="hero.cta" name="CTA" x={48} y={160} w={160} h={48} of="Button/Primary" ofSet="Button" />
    </Frame>
    <Rect id="r" name="R" x={10} y={10} w={5} h={5.5} radius={[1,2,3,4]} />
  </Page>
  <Page id="p2" name="Empty" />
</Crystal>
`;

describe('print', () => {
  it('prints exact canonical markup that stays fixed through parse', () => {
    const printed = print(sample());
    expect(printed).toBe(EXPECTED);
    const { doc, diagnostics } = parse(printed, { mode: 'strict' });
    expect(diagnostics).toEqual([]);
    expect(print(doc)).toBe(printed);
  });

  it('collapses subtrees on request and restricts pages', () => {
    const out = print(sample(), {
      collapse: (node) => node.id === 'hero',
      pageIds: ['p1'],
    });
    expect(out).toContain(
      '<Frame id="hero" name="Hero" x={0} y={0} w={1440} h={720} fill="#0b1020" layout="column" padding={48} gap={24} />{/* 2 children */}',
    );
    expect(out).not.toContain('hero.title');
    expect(out).not.toContain('p2');
  });

  it('prints restricted pages in the order given, not document order', () => {
    const out = print(sample(), { pageIds: ['p2', 'p1'] });
    expect(out.indexOf('<Page id="p2"')).toBeGreaterThanOrEqual(0);
    expect(out.indexOf('<Page id="p1"')).toBeGreaterThanOrEqual(0);
    expect(out.indexOf('<Page id="p2"')).toBeLessThan(
      out.indexOf('<Page id="p1"'),
    );
  });

  it('printOpenTag puts id and name first, then table order, then unknown keys sorted', () => {
    expect(
      printOpenTag({
        id: 'a',
        type: 'rect',
        pageId: 'p',
        parentId: null,
        attrs: { zzz: 1, w: 2, name: 'N', x: 1, aaa: 'q' },
        text: null,
      }),
    ).toBe('<Rect id="a" name="N" x={1} w={2} aaa="q" zzz={1}');
  });

  it('prints markup inside behavior with every < escaped, and reads it back unchanged', () => {
    const entries = [
      {
        id: 'e',
        kind: 'custom',
        title: '<b>',
        enabled: true,
        html: '</Text></Crystal><div>x</div>',
      },
    ];
    const doc = withNode(
      { ...emptyDocument(), pages: [{ id: 'p', name: 'P' }] },
      {
        id: 'r',
        type: 'rect',
        pageId: 'p',
        parentId: null,
        attrs: { name: 'r', x: 0, y: 0, w: 1, h: 1, behavior: entries },
        text: null,
      },
    );
    const text = print(doc);
    const line = text.split('\n').find((l) => l.includes('behavior='))!;
    expect(line).not.toMatch(/<(?!Rect)/);
    expect(line).toContain('\\u003c/Text>');
    expect(
      parse(text, { mode: 'strict' }).doc.nodes.get('r')?.attrs.behavior,
    ).toEqual(entries);
  });
});
