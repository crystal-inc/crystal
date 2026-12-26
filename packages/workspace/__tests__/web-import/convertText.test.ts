import { describe, expect, it } from 'vitest';
import { textFragmentToPmJson } from '@repo/engine/nodes';
import type { WebImportLayerNode } from '@repo/api-contracts';
import { convertText } from '../../src/web-import/convertText';

type WebTextNode = Extract<WebImportLayerNode, { kind: 'text' }>;

function textNode(
  text: Partial<WebTextNode['text']> & { characters: string },
  rect: Partial<WebTextNode['rect']> = {},
): WebTextNode {
  return {
    kind: 'text',
    name: 't',
    rect: { x: 0, y: 0, width: 100, height: 40, ...rect },
    opacity: 1,
    fills: [],
    cornerRadius: 0,
    text: {
      fontSize: 16,
      fontFamily: 'Inter',
      color: { r: 0, g: 0, b: 0, a: 1 },
      ...text,
    },
  };
}

/** Pull the first run's marks (type → value) and the paragraph attrs out of the doc fragment. */
function readDoc(node: WebTextNode) {
  const comp = convertText(node);
  const json = textFragmentToPmJson(comp.doc) as any;
  const para = json.content[0];
  const run = para.content?.[0];
  const marks: Record<string, unknown> = {};
  for (const m of run?.marks ?? []) marks[m.type] = m.attrs.value;
  return { textAlign: para.attrs.textAlign as string, marks };
}

describe('convertText', () => {
  it('keeps the captured text color, font styling, spacing, decoration and alignment', () => {
    const { textAlign, marks } = readDoc(
      textNode({
        characters: 'Hi',
        color: { r: 1, g: 0, b: 0, a: 0.25 },
        fontSize: 40,
        fontWeight: 700,
        fontStyle: 'italic',
        lineHeight: { unit: 'px', value: 60 },
        letterSpacing: { unit: 'px', value: 2 },
        textAlign: 'center',
        textCase: 'upper',
        textDecoration: 'underline',
      }),
    );
    expect(textAlign).toBe('center');
    expect(marks.fills).toEqual([
      {
        paint: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 0.25 } },
        opacity: 1,
        visible: true,
      },
    ]);
    expect(marks.fontSize).toBe(40);
    expect(marks.fontWeight).toBe(700);
    expect(marks.fontStyle).toBe('italic');
    expect(marks.lineHeight).toEqual({ unit: 'px', value: 60 });
    expect(marks.letterSpacing).toEqual({ unit: 'px', value: 2 });
    expect(marks.textDecoration).toBe('underline');
    expect(marks.textCase).toBe('upper');
    expect(
      readDoc(textNode({ characters: 'Light', fontWeight: 300 })).marks
        .fontWeight,
    ).toBe(300);
  });

  it('passes through a percent line-height', () => {
    const { marks } = readDoc(
      textNode({
        characters: 'x',
        lineHeight: { unit: 'percent', value: 150 },
      }),
    );
    expect(marks.lineHeight).toEqual({ unit: 'percent', value: 150 });
  });

  it('omits optional marks and defaults alignment to left when nothing is captured', () => {
    const { textAlign, marks } = readDoc(textNode({ characters: 'plain' }));
    expect(textAlign).toBe('left');
    expect(marks.lineHeight).toBeUndefined();
    expect(marks.letterSpacing).toBeUndefined();
    expect(marks.textDecoration).toBeUndefined();
    expect(marks.textCase).toBeUndefined();
    expect(marks.fontWeight).toBeUndefined();
    expect(marks.fontStyle).toBeUndefined();
  });

  it('does not emit a textDecoration/textCase mark for the "none" value', () => {
    const { marks } = readDoc(
      textNode({ characters: 'x', textDecoration: 'none', textCase: 'none' }),
    );
    expect(marks.textDecoration).toBeUndefined();
    expect(marks.textCase).toBeUndefined();
  });

  it('canonicalizes captured fontSize before marks and layout consume it', () => {
    expect(
      readDoc(textNode({ characters: 'small', fontSize: 0 })).marks.fontSize,
    ).toBe(1);
    expect(
      readDoc(textNode({ characters: 'large', fontSize: 200_000 })).marks
        .fontSize,
    ).toBe(100_000);
    expect(
      readDoc(textNode({ characters: 'invalid', fontSize: Number.NaN })).marks
        .fontSize,
    ).toBe(16);
  });
});

describe('convertText autoResize (font-substitution sizing)', () => {
  it('single line aligned left → auto-width (self-sizes to the substituted font)', () => {
    // fontSize 16, lineHeight 20px, box 20px tall ⇒ one line; left-aligned.
    const c = convertText(
      textNode(
        {
          characters: 'Label',
          fontSize: 16,
          lineHeight: { unit: 'px', value: 20 },
        },
        { height: 20 },
      ),
    );
    expect(c.autoResize).toBe('auto-width');
  });

  it('single line but centered → auto-height (keep the box so alignment stays put)', () => {
    const c = convertText(
      textNode(
        {
          characters: 'Label',
          fontSize: 16,
          lineHeight: { unit: 'px', value: 20 },
          textAlign: 'center',
        },
        { height: 20 },
      ),
    );
    expect(c.autoResize).toBe('auto-height');
  });

  it('a measured line aligned right keeps the box it is aligned in', () => {
    // A field's value is measured as one line across the field's width.
    const c = convertText(
      textNode(
        {
          characters: '420',
          measured: true,
          fontSize: 12,
          lineHeight: { unit: 'px', value: 16 },
          textAlign: 'right',
        },
        { width: 60, height: 16 },
      ),
    );
    expect(c.autoResize).toBe('auto-height');
  });

  it('multi-line aligned left → auto-height (keep the captured column width)', () => {
    // box 80px tall at a 20px line box ⇒ ~4 lines.
    const c = convertText(
      textNode(
        {
          characters: 'A paragraph',
          fontSize: 16,
          lineHeight: { unit: 'px', value: 20 },
        },
        { height: 80 },
      ),
    );
    expect(c.autoResize).toBe('auto-height');
  });

  it('uses the ~1.25 default line box when no line-height is captured', () => {
    // fontSize 40 ⇒ ≈50px line box; a 48px-tall box is still one line → auto-width.
    const c = convertText(
      textNode({ characters: 'Heading', fontSize: 40 }, { height: 48 }),
    );
    expect(c.autoResize).toBe('auto-width');
  });
});

it('preserves mixed typography and explicit breaks within one reflowing paragraph', () => {
  const node = textNode({ characters: 'Normal bold\nred' });
  const style = node.text;
  node.text.runs = [
    { ...style, characters: 'Normal ', fontFamily: 'Captured normal' },
    {
      ...style,
      characters: 'bold',
      fontFamily: 'Captured bold',
      fontWeight: 700,
    },
    { ...style, characters: '\nred', color: { r: 1, g: 0, b: 0, a: 1 } },
  ];
  expect(textFragmentToPmJson(convertText(node).doc)).toMatchObject({
    content: [
      {
        content: [
          {
            text: 'Normal ',
            marks: expect.arrayContaining([
              expect.objectContaining({
                type: 'fontFamily',
                attrs: { value: 'Captured normal', tokenRef: null },
              }),
            ]),
          },
          {
            text: 'bold',
            marks: expect.arrayContaining([
              expect.objectContaining({
                type: 'fontWeight',
                attrs: { value: 700, tokenRef: null },
              }),
            ]),
          },
          {
            text: '\nred',
            marks: expect.arrayContaining([
              expect.objectContaining({
                type: 'fills',
                attrs: {
                  value: [
                    {
                      paint: {
                        type: 'solid',
                        color: { r: 1, g: 0, b: 0, a: 1 },
                      },
                      opacity: 1,
                      visible: true,
                    },
                  ],
                  tokenRef: null,
                },
              }),
            ]),
          },
        ],
      },
    ],
  });
});

it.each(['balance', 'pretty'] as const)(
  'preserves authored %s text wrapping in the editable paragraph',
  (wrapStrategy) => {
    const node = textNode({
      characters: 'Less repetition. More imagination.',
      wrapStrategy,
    });
    expect(textFragmentToPmJson(convertText(node).doc)).toMatchObject({
      content: [{ attrs: { textWrapStrategy: wrapStrategy } }],
    });
  },
);
