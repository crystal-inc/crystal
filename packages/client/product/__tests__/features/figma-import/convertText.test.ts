import { describe, it, expect, vi } from 'vitest';
import { yXmlFragmentToProsemirrorJSON } from 'y-prosemirror';
import { MAX_TEXT_LINES } from '@repo/engine/nodes';
import { convertText } from '@/features/figma-import/convertText';
import type { FigmaNodeChange } from '@/features/figma-import/parseFigFile';

interface MarkAttrs {
  value?: unknown;
  tokenRef?: unknown;
}
interface MarkJson {
  type: string;
  attrs?: MarkAttrs;
}
interface RunJson {
  type: 'text';
  text?: string;
  marks?: MarkJson[];
}
interface ParagraphJson {
  type: 'paragraph';
  attrs?: Record<string, unknown>;
  content?: RunJson[];
}

function getParagraph(node: ReturnType<typeof convertText>): ParagraphJson {
  const json = yXmlFragmentToProsemirrorJSON(node.doc) as {
    content?: ParagraphJson[];
  };
  const para = json.content?.[0];
  expect(para?.type).toBe('paragraph');
  return para!;
}

function getRunMarks(node: ReturnType<typeof convertText>): MarkJson[] {
  const para = getParagraph(node);
  const run = para.content?.[0];
  return run?.marks ?? [];
}

function findMark(marks: MarkJson[], type: string): MarkAttrs | undefined {
  return marks.find((m) => m.type === type)?.attrs;
}

function makeNode(overrides: Partial<FigmaNodeChange> = {}): FigmaNodeChange {
  return {
    type: 'TEXT',
    textData: { characters: 'Hello' },
    ...overrides,
  } as FigmaNodeChange;
}

describe('convertText: authored text and defaults', () => {
  it('converts an unstyled node once with default container, paragraph and run values', () => {
    const text = convertText(makeNode());
    expect(text).toMatchObject({
      autoResize: 'fixed',
      textTruncation: 'none',
      maxLines: null,
      leadingTrim: 'none',
      hangingPunctuation: false,
      hangingList: false,
    });
    const paragraph = getParagraph(text);
    expect(paragraph.attrs).toMatchObject({
      paragraphSpacing: 0,
      paragraphIndent: 0,
    });
    expect(paragraph.content).toHaveLength(1);
    expect(paragraph.content?.[0]?.text).toBe('Hello');
    const marks = paragraph.content?.[0]?.marks ?? [];
    expect(findMark(marks, 'fontStyle')?.value).toBe('normal');
    expect(findMark(marks, 'lineHeight')?.value).toEqual({ unit: 'auto' });
    expect(findMark(marks, 'letterSpacing')?.value).toEqual({
      unit: 'px',
      value: 0,
    });
    expect(findMark(marks, 'textCase')?.value).toBe('none');
    for (const mark of [
      'hyperlink',
      'textDecorationStyle',
      'textDecorationOffset',
      'textDecorationThickness',
      'textDecorationColor',
      'textDecorationSkipInk',
    ]) {
      expect(
        marks.some((candidate) => candidate.type === mark),
        mark,
      ).toBe(false);
    }
  });

  it.each([
    ['Semi Bold', 600, 'normal'],
    ['SemiBold', 600, 'normal'],
    ['Extra Bold', 800, 'normal'],
    ['Extra Light', 200, 'normal'],
    ['Semi Bold Italic', 600, 'italic'],
    ['Bold Oblique', 700, 'italic'],
  ])(
    'reads the font style %j as weight %d, %s',
    (style, weight, fontStyle) => {
      const marks = getRunMarks(
        convertText(
          makeNode({ fontName: { family: 'Inter', style, postscript: '' } }),
        ),
      );
      expect(findMark(marks, 'fontWeight')?.value).toBe(weight);
      expect(findMark(marks, 'fontStyle')?.value).toBe(fontStyle);
    },
  );

  it('keeps base text unmarked when the color belongs to the node Fill', () => {
    const node = makeNode({
      fillPaints: [
        { type: 'SOLID', color: { r: 1, g: 1, b: 1, a: 1 }, visible: true },
      ],
    });
    expect(findMark(getRunMarks(convertText(node)), 'fills')).toBeUndefined();
  });

  it('converts authored typography and decoration into exact ProseMirror marks', () => {
    const node = {
      ...makeNode({
        fontName: {
          family: 'Inter',
          style: 'Bold Italic',
          postscript: 'Inter-BoldItalic',
        },
        textAlignHorizontal: 'JUSTIFIED',
        textCase: 'UPPER',
        lineHeight: { value: 24, units: 'PIXELS' },
        letterSpacing: { value: 0.5, units: 'PIXELS' },
      }),
      paragraphIndent: 24,
      textDecorationStyle: 'WAVY',
      textDecorationThickness: 2,
      textDecorationOffset: 3,
      textDecorationColor: { r: 1, g: 0, b: 0, a: 1 },
      textDecorationSkipInk: false,
    };
    const paragraph = getParagraph(convertText(node));
    expect(paragraph.attrs).toMatchObject({
      paragraphIndent: 24,
      textAlign: 'justify',
    });
    const marks = paragraph.content?.[0]?.marks ?? [];
    expect(findMark(marks, 'fontStyle')?.value).toBe('italic');
    expect(findMark(marks, 'fontWeight')?.value).toBe(700);
    expect(findMark(marks, 'lineHeight')?.value).toEqual({
      unit: 'px',
      value: 24,
    });
    expect(findMark(marks, 'letterSpacing')?.value).toEqual({
      unit: 'px',
      value: 0.5,
    });
    expect(findMark(marks, 'textCase')?.value).toBe('upper');
    expect(marks.some((mark) => mark.type === 'textTransform')).toBe(false);
    expect(findMark(marks, 'textDecorationStyle')?.value).toBe('wavy');
    expect(findMark(marks, 'textDecorationThickness')?.value).toBe(2);
    expect(findMark(marks, 'textDecorationOffset')?.value).toBe(3);
    expect(findMark(marks, 'textDecorationColor')?.value).toBe('#ff0000ff');
    expect(findMark(marks, 'textDecorationSkipInk')?.value).toBe(false);

    // The full authored run above cannot detect a hidden dependency between
    // decoration subfields. Observe each original sparse input on its own.
    const sparseDecorationCases = [
      [{ textDecorationStyle: 'WAVY' }, { textDecorationStyle: 'wavy' }],
      [
        { textDecorationThickness: 2, textDecorationOffset: 3 },
        { textDecorationThickness: 2, textDecorationOffset: 3 },
      ],
      [
        { textDecorationColor: { r: 1, g: 0, b: 0, a: 1 } },
        { textDecorationColor: '#ff0000ff' },
      ],
      [{ textDecorationSkipInk: false }, { textDecorationSkipInk: false }],
    ] as const;
    for (const [source, expected] of sparseDecorationCases) {
      const isolated = getRunMarks(convertText({ ...makeNode(), ...source }));
      for (const [name, value] of Object.entries(expected)) {
        expect(findMark(isolated, name)?.value, name).toBe(value);
      }
    }
  });

  it('keeps upright and plain italic styles distinct from bold italic', () => {
    const upright = getRunMarks(
      convertText(
        makeNode({
          fontName: {
            family: 'Inter',
            style: 'Regular',
            postscript: 'Inter-Regular',
          },
        }),
      ),
    );
    expect(findMark(upright, 'fontStyle')?.value).toBe('normal');

    const italic = getRunMarks(
      convertText(
        makeNode({
          fontName: {
            family: 'Inter',
            style: 'Italic',
            postscript: 'Inter-Italic',
          },
        }),
      ),
    );
    expect(findMark(italic, 'fontStyle')?.value).toBe('italic');
    expect(findMark(italic, 'fontWeight')?.value).toBe(400);
  });

  it('preserves independent relative line height and letter spacing on one run', () => {
    const marks = getRunMarks(
      convertText(
        makeNode({
          lineHeight: { value: 150, units: 'PERCENT' },
          letterSpacing: { value: 5, units: 'PERCENT' },
        }),
      ),
    );
    expect(findMark(marks, 'lineHeight')?.value).toEqual({
      unit: 'percent',
      value: 150,
    });
    expect(findMark(marks, 'letterSpacing')?.value).toEqual({
      unit: 'percent',
      value: 5,
    });
  });

  it('maps every resize mode and keeps explicit truncation independent', () => {
    for (const [source, resize] of [
      ['NONE', 'fixed'],
      ['HEIGHT', 'auto-height'],
      ['WIDTH_AND_HEIGHT', 'auto-both'],
    ] as const) {
      expect(
        convertText(makeNode({ textAutoResize: source })).autoResize,
        source,
      ).toBe(resize);
    }
    const legacy = convertText(makeNode({ textAutoResize: 'TRUNCATE' }));
    expect(legacy).toMatchObject({
      autoResize: 'fixed',
      textTruncation: 'ending',
    });

    const current = convertText({
      ...makeNode({ textAutoResize: 'NONE' }),
      textTruncation: 'ENDING',
    } as FigmaNodeChange);
    expect(current).toMatchObject({
      autoResize: 'fixed',
      textTruncation: 'ending',
    });
  });

  it('preserves authored cap-height trim and hanging controls with a valid line cap', () => {
    const node = {
      ...makeNode(),
      maxLines: 5,
      leadingTrim: 'CAP_HEIGHT',
      hangingPunctuation: true,
      hangingList: true,
    };
    expect(convertText(node)).toMatchObject({
      maxLines: 5,
      leadingTrim: 'cap-height',
      hangingPunctuation: true,
      hangingList: true,
    });
  });

  it('rejects a zero line cap and clamps an oversized cap to the wire limit', () => {
    const zero = { ...makeNode(), maxLines: 0 };
    const oversized = { ...makeNode(), maxLines: MAX_TEXT_LINES + 1 };
    expect(convertText(zero).maxLines).toBeNull();
    expect(convertText(oversized).maxLines).toBe(MAX_TEXT_LINES);
  });

  it('preserves the other authored casing modes, including both small-caps encodings', () => {
    for (const [source, expected] of [
      ['LOWER', 'lower'],
      ['TITLE', 'title'],
      ['SMALL_CAPS', 'small-caps'],
      ['SMALL_CAPS_FORCED', 'small-caps'],
      ['ORIGINAL', 'none'],
    ] as const) {
      const marks = getRunMarks(convertText(makeNode({ textCase: source })));
      expect(findMark(marks, 'textCase')?.value, source).toBe(expected);
    }
  });

  it('distinguishes URL and node links in persisted run marks', () => {
    const url = {
      ...makeNode(),
      hyperlink: { type: 'URL', url: 'https://example.com' },
    };
    expect(findMark(getRunMarks(convertText(url)), 'hyperlink')?.value).toEqual(
      {
        type: 'url',
        value: 'https://example.com',
      },
    );

    const node = {
      ...makeNode(),
      hyperlink: { type: 'NODE', nodeID: 'node-123' },
    };
    expect(
      findMark(getRunMarks(convertText(node)), 'hyperlink')?.value,
    ).toEqual({
      type: 'node',
      value: 'node-123',
    });
  });
});

describe('convertText: line and number normalization', () => {
  function getParagraphs(
    node: ReturnType<typeof convertText>,
  ): ParagraphJson[] {
    const json = yXmlFragmentToProsemirrorJSON(node.doc) as {
      content?: ParagraphJson[];
    };
    return json.content ?? [];
  }

  it('preserves order and blank paragraphs across LF, U+2028 and CRLF', () => {
    const text = convertText(
      makeNode({
        textData: { characters: 'Line1\nLine2\u2028Line3\r\n\r\nLine4' },
      }),
    );
    expect(
      getParagraphs(text).map(({ content }) =>
        (content ?? []).map(({ text }) => text),
      ),
    ).toEqual([['Line1'], ['Line2'], ['Line3'], [], ['Line4']]);
  });

  it('keeps a single empty paragraph for empty text', () => {
    const paragraphs = getParagraphs(
      convertText(makeNode({ textData: { characters: '' } })),
    );
    expect(paragraphs).toHaveLength(1);
    expect(paragraphs[0]?.content ?? []).toHaveLength(0);
  });

  it('canonicalizes non-finite and out-of-range sizes while retaining a valid fraction', () => {
    for (const [fontSize, expected] of [
      [Number.NaN, 16],
      [Number.POSITIVE_INFINITY, 16],
      [0, 1],
      [-12, 1],
      [200_000, 100_000],
      [10.5, 10.5],
    ]) {
      const node = { ...makeNode(), fontSize };
      const marks = getRunMarks(convertText(node));
      expect(findMark(marks, 'fontSize')?.value, String(fontSize)).toBe(
        expected,
      );
    }
  });

  it('defaults paragraphSpacing and paragraphIndent to 0 when NaN', () => {
    const spacing = getParagraph(
      convertText({ ...makeNode(), paragraphSpacing: NaN }),
    );
    expect(spacing.attrs?.paragraphSpacing).toBe(0);
    const indent = getParagraph(
      convertText({ ...makeNode(), paragraphIndent: NaN }),
    );
    expect(indent.attrs?.paragraphIndent).toBe(0);
  });

  it('gives every paragraph the node spacing, so it is the gap between each pair', () => {
    const text = convertText({
      ...makeNode({ textData: { characters: 'One\nTwo\nThree' } }),
      paragraphSpacing: 14,
    });
    const json = yXmlFragmentToProsemirrorJSON(text.doc) as {
      content?: ParagraphJson[];
    };
    // The painters draw paragraph N's value above N, none above the first.
    expect(
      json.content?.map((paragraph) => paragraph.attrs?.paragraphSpacing),
    ).toEqual([14, 14, 14]);
  });
});

interface DocBlock {
  type: string;
  attrs?: Record<string, unknown>;
  text?: string;
  marks?: MarkJson[];
  content?: DocBlock[];
}

function getDoc(node: ReturnType<typeof convertText>): DocBlock {
  return yXmlFragmentToProsemirrorJSON(node.doc) as DocBlock;
}

describe('convertText: mixed per-run styles reach the PM fragment', () => {
  it('produces a paragraph with two runs carrying distinct weights', () => {
    const node = makeNode({
      textData: {
        characters: 'Hello world',
        characterStyleIDs: [0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1],
        styleOverrideTable: [
          {
            styleID: 1,
            fontName: {
              family: 'Inter',
              style: 'Bold',
              postscript: 'Inter-Bold',
            },
          },
        ],
      },
    });
    const runs = getDoc(convertText(node)).content?.[0]?.content ?? [];
    expect(runs).toHaveLength(2);
    expect(runs[0]?.text).toBe('Hello ');
    expect(
      runs[0]?.marks?.find((m) => m.type === 'fontWeight')?.attrs?.value,
    ).toBe(400);
    expect(runs[1]?.text).toBe('world');
    expect(
      runs[1]?.marks?.find((m) => m.type === 'fontWeight')?.attrs?.value,
    ).toBe(700);
  });
});

describe('convertText: lists', () => {
  function withLines(
    characters: string,
    lines: { lineType?: string; indentationLevel?: number }[],
  ): FigmaNodeChange {
    return makeNode({ textData: { characters, lines } });
  }

  it('routes plain-only docs through the flat builder: NO list nodes (regression)', () => {
    const doc = getDoc(
      convertText(
        withLines('one\ntwo', [{ lineType: 'PLAIN' }, { lineType: 'PLAIN' }]),
      ),
    );
    expect(doc.content?.every((b) => b.type === 'paragraph')).toBe(true);
  });

  it('wraps unordered lines in a bullet_list', () => {
    const doc = getDoc(
      convertText(
        withLines('a\nb', [
          { lineType: 'UNORDERED_LIST' },
          { lineType: 'UNORDERED_LIST' },
        ]),
      ),
    );
    const list = doc.content?.[0];
    expect(list?.type).toBe('bullet_list');
    expect(list?.content).toHaveLength(2);
    expect(list?.content?.[0]?.content?.[0]?.content?.[0]?.text).toBe('a');
  });

  it('wraps ordered lines in an ordered_list', () => {
    const doc = getDoc(
      convertText(
        withLines('first\nsecond', [
          { lineType: 'ORDERED_LIST' },
          { lineType: 'ORDERED_LIST' },
        ]),
      ),
    );
    expect(doc.content?.[0]?.type).toBe('ordered_list');
    expect(doc.content?.[0]?.attrs?.order).toBe(1);
  });

  it('nests an indented list line inside the previous list item', () => {
    const doc = getDoc(
      convertText(
        withLines('a\na.1\nb', [
          { lineType: 'UNORDERED_LIST', indentationLevel: 0 },
          { lineType: 'UNORDERED_LIST', indentationLevel: 1 },
          { lineType: 'UNORDERED_LIST', indentationLevel: 0 },
        ]),
      ),
    );
    const outer = doc.content?.[0];
    expect(outer?.type).toBe('bullet_list');
    expect(outer?.content).toHaveLength(2); // 'a' and 'b'
    const nested = outer?.content?.[0]?.content?.[1];
    expect(nested?.type).toBe('bullet_list');
    expect(nested?.content?.[0]?.content?.[0]?.content?.[0]?.text).toBe('a.1');
  });

  it('mixes a leading paragraph with a following list', () => {
    const doc = getDoc(
      convertText(
        withLines('intro\nitem', [
          { lineType: 'PLAIN' },
          { lineType: 'UNORDERED_LIST' },
        ]),
      ),
    );
    expect(doc.content?.[0]?.type).toBe('paragraph');
    expect(doc.content?.[1]?.type).toBe('bullet_list');
  });

  it('preserves per-run marks inside list items (T2 composes with T1)', () => {
    const node = makeNode({
      textData: {
        characters: 'Aa',
        characterStyleIDs: [0, 1],
        styleOverrideTable: [
          {
            styleID: 1,
            fontName: {
              family: 'Inter',
              style: 'Bold',
              postscript: 'Inter-Bold',
            },
          },
        ],
        lines: [{ lineType: 'UNORDERED_LIST' }],
      },
    });
    const itemPara = getDoc(convertText(node)).content?.[0]?.content?.[0]
      ?.content?.[0];
    const runs = itemPara?.content ?? [];
    expect(runs).toHaveLength(2);
    expect(
      runs[0]?.marks?.find((m) => m.type === 'fontWeight')?.attrs?.value,
    ).toBe(400);
    expect(
      runs[1]?.marks?.find((m) => m.type === 'fontWeight')?.attrs?.value,
    ).toBe(700);
  });

  it('warns (never-silent) when the list line count does not match the paragraph count', () => {
    const push = vi.fn();
    // 2 paragraphs ("a", "b") but only one line entry.
    convertText(
      makeNode({
        textData: {
          characters: 'a\nb',
          lines: [{ lineType: 'UNORDERED_LIST' }],
        },
      }),
      push,
    );
    expect(push).toHaveBeenCalledWith(
      'List',
      expect.stringContaining("doesn't match"),
    );
  });
});
