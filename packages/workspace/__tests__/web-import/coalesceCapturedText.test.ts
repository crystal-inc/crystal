import { expect, it } from 'vitest';
import type { WebImportLayerNode } from '@repo/api-contracts';
import { coalesceCapturedText } from '../../src/web-import/coalesceCapturedText';

type Frame = Extract<WebImportLayerNode, { kind: 'frame' }>;
function frame(): Frame {
  return {
    kind: 'frame',
    name: 'caption',
    rect: { x: 0, y: 0, width: 320, height: 100 },
    opacity: 1,
    fills: [],
    cornerRadius: 0,
    layout: {
      display: 'flex',
      direction: 'horizontal',
      wrap: false,
      alignment: { horizontal: 'center', vertical: 'center' },
      distribution: 'packed',
      gap: 0,
      counterGap: 0,
      padding: [0, 0, 0, 0],
    },
    textFlow: { characters: 'Centered caption', wrap: true, textAlign: 'left' },
    children: [
      {
        kind: 'text',
        name: 'run',
        rect: { x: 80.515625, y: 38, width: 158.953125, height: 24 },
        opacity: 1,
        fills: [],
        cornerRadius: 0,
        text: {
          measured: true,
          characters: 'Centered caption',
          fontFamily: 'Inter',
          fontSize: 20,
          lineHeight: { unit: 'px', value: 26 },
          color: { r: 0, g: 0, b: 0, a: 1 },
        },
      },
    ],
  };
}
it('keeps an anonymous flex text item in its measured column and vertical line box', () => {
  const result = coalesceCapturedText(frame());
  expect(result).toHaveLength(1);
  expect(result[0]!.rect).toEqual({
    x: 80.515625,
    y: 37,
    width: 158.953125,
    height: 26,
  });
  // One line, and the item is exactly that line: its width is the content's.
  expect(result[0]!.flow).toEqual({
    participation: 'flow',
    sizing: { horizontal: 'hug', vertical: 'hug' },
  });
});
it('lets a wrapped anonymous flex text item fill up to its measured column', () => {
  const wrapped = frame();
  const line = wrapped.children[0]!;
  wrapped.children = [
    { ...line, rect: { ...line.rect, y: 25, width: 158.953125 } },
    { ...line, rect: { ...line.rect, y: 51, width: 90 } },
  ];
  expect(coalesceCapturedText(wrapped)[0]!.flow).toMatchObject({
    sizing: { horizontal: 'fill', vertical: 'hug' },
    maxWidth: 158.953125,
  });
});
it('does not merge an inline element whose glyph box is not a paragraph content box', () => {
  const inline = frame();
  delete inline.layout;
  inline.rect = { x: 0, y: 0, width: 158.953125, height: 24 };
  inline.children[0]!.rect = { x: 0, y: 0, width: 158.953125, height: 24 };
  expect(coalesceCapturedText(inline)).toBe(inline.children);
});
it('uses the full fractional paragraph line box, not the glyph-cell bottom', () => {
  const paragraph = frame();
  paragraph.layout!.display = 'block';
  paragraph.layout!.direction = 'vertical';
  paragraph.rect = { x: 0, y: 0, width: 641, height: 36.25 };
  paragraph.children[0]!.rect = { x: 0, y: 0, width: 298.4375, height: 35 };
  const child = paragraph.children[0]!;
  if (child.kind !== 'text') throw new Error('text fixture');
  child.text.lineHeight = { unit: 'px', value: 36.25 };
  expect(coalesceCapturedText(paragraph)[0]!.rect).toEqual({
    x: 0,
    y: 0,
    width: 641,
    height: 36.25,
  });
});

it('assembles inline runs using their captured source font aliases and explicit breaks', () => {
  const paragraph = frame();
  paragraph.layout!.display = 'block';
  paragraph.rect = { x: 0, y: 0, width: 180, height: 72 };
  const normal = paragraph.children[0]!;
  if (normal.kind !== 'text') throw new Error('text fixture');
  normal.text.sourceId = 1;
  const bold: WebImportLayerNode = {
    ...normal,
    name: 'bold',
    text: {
      ...normal.text,
      sourceId: 2,
      fontFamily: 'Source bold [web hash]',
      fontWeight: 700,
    },
  };
  paragraph.children = [
    normal,
    { ...paragraph, name: 'strong', children: [bold], textFlow: undefined },
  ];
  paragraph.textFlow = {
    characters: 'Normal bold\nnext',
    wrap: true,
    textAlign: 'left',
    segments: [
      { sourceId: 1, characters: 'Normal ' },
      { sourceId: 2, characters: 'bold' },
      { characters: '\n' },
      { sourceId: 1, characters: 'next' },
    ],
  };
  const merged = coalesceCapturedText(paragraph)[0]!;
  if (merged.kind !== 'text') throw new Error('text result');
  expect(merged.text.runs?.map((run) => run.characters).join('')).toBe(
    'Normal bold\nnext',
  );
  expect(merged.text.runs?.[1]).toMatchObject({
    fontWeight: 700,
    fontFamily: 'Source bold [web hash]',
  });
  expect(merged.rect).toEqual({ x: 0, y: 0, width: 180, height: 72 });
});

it('retains measured nodes if a logical styled run was omitted from capture', () => {
  const paragraph = frame();
  paragraph.textFlow!.segments = [
    { sourceId: 999, characters: paragraph.textFlow!.characters },
  ];
  expect(coalesceCapturedText(paragraph)).toBe(paragraph.children);
});

it('keeps the measured vertical origin inside a definite-height block', () => {
  const paragraph = frame();
  paragraph.layout!.display = 'block';
  paragraph.rect = { x: 0, y: 0, width: 320, height: 100 };
  paragraph.flow = {
    participation: 'flow',
    sizing: { horizontal: 'fill', vertical: 'fixed' },
  };
  const merged = coalesceCapturedText(paragraph)[0]!;
  expect(merged.rect).toMatchObject({ y: 37, height: 26 });
});

it('uses zero-size style references without including them in the paragraph bounds', () => {
  const paragraph = frame();
  const first = paragraph.children[0]!;
  if (first.kind !== 'text') throw new Error('text fixture');
  first.text.sourceId = 1;
  paragraph.children.unshift({
    ...first,
    rect: { x: -100, y: -100, width: 0, height: 0 },
    text: {
      ...first.text,
      sourceId: 2,
      characters: '',
      fontSize: 16,
      letterSpacing: { unit: 'px', value: 0 },
    },
  });
  paragraph.textFlow!.segments = [
    { sourceId: 1, characters: 'Centered' },
    { sourceId: 2, characters: ' ' },
    { sourceId: 1, characters: 'caption' },
  ];
  const merged = coalesceCapturedText(paragraph)[0]!;
  expect(merged.rect).toEqual({
    x: 80.515625,
    y: 37,
    width: 158.953125,
    height: 26,
  });
  if (merged.kind !== 'text') throw new Error('text result');
  expect(merged.text.runs?.[1]).toMatchObject({
    fontSize: 16,
    letterSpacing: { unit: 'px', value: 0 },
  });
});

it('keeps the browser used line advance when computed CSS loses unitless rounding', () => {
  const paragraph = frame();
  paragraph.layout!.display = 'block';
  paragraph.rect = { x: 0, y: 0, width: 344, height: 76.84375 };
  paragraph.flow = {
    participation: 'flow',
    sizing: { horizontal: 'fill', vertical: 'hug' },
  };
  const first = paragraph.children[0]!;
  if (first.kind !== 'text') throw new Error('text fixture');
  first.text.fontSize = 34.32;
  first.text.lineHeight = { unit: 'px', value: 38.4384 };
  first.rect = { x: 20, y: 0, width: 220, height: 41 };
  paragraph.children.push({
    ...first,
    rect: { ...first.rect, y: 38.421875 },
    text: { ...first.text, characters: 'More imagination.' },
  });
  const merged = coalesceCapturedText(paragraph)[0]!;
  if (merged.kind !== 'text') throw new Error('text result');
  expect(merged.text.lineHeight).toEqual({ unit: 'px', value: 38.421875 });
});

it('preserves a larger whitespace strut when only painted runs look uniform', () => {
  const paragraph = frame();
  paragraph.layout!.display = 'block';
  paragraph.rect = { x: 0, y: 0, width: 320, height: 48 };
  paragraph.flow = {
    participation: 'flow',
    sizing: { horizontal: 'fill', vertical: 'hug' },
  };
  const normal = paragraph.children[0]!;
  if (normal.kind !== 'text') throw new Error('text fixture');
  normal.text.sourceId = 1;
  normal.text.fontSize = 16;
  normal.text.lineHeight = { unit: 'px', value: 24 };
  normal.rect = { x: 0, y: 26, width: 100, height: 19 };
  paragraph.children.push({
    ...normal,
    rect: { x: 0, y: 0, width: 0, height: 0 },
    text: {
      ...normal.text,
      sourceId: 2,
      characters: '',
      fontSize: 48,
      lineHeight: { unit: 'px', value: 48 },
    },
  });
  paragraph.textFlow = {
    characters: 'First Second',
    wrap: true,
    textAlign: 'left',
    segments: [
      { sourceId: 1, characters: 'First' },
      { sourceId: 2, characters: ' ' },
      { sourceId: 1, characters: 'Second' },
    ],
  };
  const merged = coalesceCapturedText(paragraph)[0]!;
  if (merged.kind !== 'text') throw new Error('text result');
  expect(merged.text.runs?.[1]).toMatchObject({
    fontSize: 48,
    lineHeight: { unit: 'px', value: 48 },
  });
});

function linkedParagraph(interaction: Frame['interaction']): Frame {
  const paragraph = frame();
  paragraph.layout!.display = 'block';
  paragraph.rect = { x: 0, y: 0, width: 180, height: 26 };
  const plain = paragraph.children[0]!;
  if (plain.kind !== 'text') throw new Error('text fixture');
  plain.text.sourceId = 1;
  const linked: WebImportLayerNode = {
    ...plain,
    name: 'link text',
    text: { ...plain.text, sourceId: 2 },
  };
  paragraph.children = [
    plain,
    {
      ...paragraph,
      name: 'a',
      interaction,
      children: [linked],
      textFlow: undefined,
    },
  ];
  paragraph.textFlow = {
    characters: 'Read the docs',
    wrap: true,
    textAlign: 'left',
    segments: [
      { sourceId: 1, characters: 'Read the ' },
      { sourceId: 2, characters: 'docs' },
    ],
  };
  return paragraph;
}

it('reflows a paragraph with an inline link or hover span into one text', () => {
  const merged = coalesceCapturedText(
    linkedParagraph({
      domId: 'docs',
      href: 'https://example.com/docs',
      states: [
        { hover: true, active: false, focusVisible: false, opacity: 0.8 },
      ],
      position: { kind: 'sticky', top: 0 },
    }),
  );
  expect(merged).toHaveLength(1);
  expect(merged[0]!.kind).toBe('text');
});

it('keeps an inline opaque control or unsupported source as measured nodes', () => {
  for (const interaction of [
    { opaqueControl: true },
    { unsupported: ['onclick'] },
  ]) {
    const paragraph = linkedParagraph(interaction);
    expect(coalesceCapturedText(paragraph)).toBe(paragraph.children);
  }
});
it('leaves out the styles of a paragraph it cannot reflow', () => {
  const split = frame();
  const [run] = split.children;
  if (run?.kind !== 'text') throw new Error('no text');
  const empty = {
    ...run,
    rect: { x: 0, y: 0, width: 0, height: 0 },
    text: { ...run.text, characters: '' },
  };
  const { textFlow: _textFlow, ...plain } = split;
  expect(coalesceCapturedText({ ...plain, children: [empty, run] })).toEqual([
    run,
  ]);
});
