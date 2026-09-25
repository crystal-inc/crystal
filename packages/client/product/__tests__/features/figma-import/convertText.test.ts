import { describe, it, expect, vi } from 'vitest';
import { yXmlFragmentToProsemirrorJSON } from 'y-prosemirror';
import { MAX_TEXT_LINES } from '@repo/engine/nodes';
import { convertText } from '@/features/figma-import/convertText';
import type { FigmaNodeChange } from '@/features/figma-import/parseFigFile';

interface MarkAttrs { value?: unknown; tokenRef?: unknown }
interface MarkJson { type: string; attrs?: MarkAttrs }
interface RunJson { type: 'text'; text?: string; marks?: MarkJson[] }
interface ParagraphJson { type: 'paragraph'; attrs?: Record<string, unknown>; content?: RunJson[] }

function getParagraph(node: ReturnType<typeof convertText>): ParagraphJson {
  const json = yXmlFragmentToProsemirrorJSON(node.doc) as { content?: ParagraphJson[] };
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

describe('convertText — color from fill', () => {
  it('maps the text node solid fill to a color mark (hex)', () => {
    const node = makeNode({ fillPaints: [{ type: 'SOLID', color: { r: 1, g: 1, b: 1, a: 1 }, visible: true }] });
    expect(findMark(getRunMarks(convertText(node)), 'color')?.value).toBe('#ffffff');
  });

  it('skips hidden fills and uses the first visible solid fill', () => {
    const node = makeNode({
      fillPaints: [
        { type: 'SOLID', color: { r: 1, g: 1, b: 1, a: 1 }, visible: false },
        { type: 'SOLID', color: { r: 1, g: 0, b: 0, a: 1 }, visible: true },
      ],
    });
    expect(findMark(getRunMarks(convertText(node)), 'color')?.value).toBe('#ff0000');
  });

  it('defaults to black when the text node has no fill', () => {
    expect(findMark(getRunMarks(convertText(makeNode())), 'color')?.value).toBe('#000000');
  });
});

describe('convertText — font weight + style from fontName.style', () => {
  it('parses italic out of the style string and sets the fontStyle mark', () => {
    const marks = getRunMarks(convertText(makeNode({ fontName: { family: 'Inter', style: 'Bold Italic', postscript: 'Inter-BoldItalic' } })));
    expect(findMark(marks, 'fontStyle')?.value).toBe('italic');
    expect(findMark(marks, 'fontWeight')?.value).toBe(700);
  });

  it('sets fontStyle "italic" for a plain Italic style (weight stays 400)', () => {
    const marks = getRunMarks(convertText(makeNode({ fontName: { family: 'Inter', style: 'Italic', postscript: 'Inter-Italic' } })));
    expect(findMark(marks, 'fontStyle')?.value).toBe('italic');
    expect(findMark(marks, 'fontWeight')?.value).toBe(400);
  });

  it('defaults fontStyle to "normal" for upright styles and when fontName is absent', () => {
    const upright = getRunMarks(convertText(makeNode({ fontName: { family: 'Inter', style: 'Regular', postscript: 'Inter-Regular' } })));
    expect(findMark(upright, 'fontStyle')?.value).toBe('normal');
    expect(findMark(getRunMarks(convertText(makeNode())), 'fontStyle')?.value).toBe('normal');
  });
});

describe('convertText — autoResize 4-state mapping', () => {
  it('maps NONE to fixed', () => {
    expect(convertText(makeNode({ textAutoResize: 'NONE' })).autoResize).toBe('fixed');
  });
  it('maps HEIGHT to auto-height', () => {
    expect(convertText(makeNode({ textAutoResize: 'HEIGHT' })).autoResize).toBe('auto-height');
  });
  it('maps WIDTH_AND_HEIGHT to auto-both', () => {
    expect(convertText(makeNode({ textAutoResize: 'WIDTH_AND_HEIGHT' })).autoResize).toBe('auto-both');
  });
  it('maps TRUNCATE to fixed + textTruncation: "ending"', () => {
    const t = convertText(makeNode({ textAutoResize: 'TRUNCATE' }));
    expect(t.autoResize).toBe('fixed');
    expect(t.textTruncation).toBe('ending');
  });
  it('defaults to fixed when textAutoResize is omitted', () => {
    expect(convertText(makeNode()).autoResize).toBe('fixed');
  });
});

describe('convertText — new container fields default sensibly when omitted', () => {
  it('all booleans default false, textTruncation: "none", maxLines: null, leadingTrim: "none"', () => {
    const t = convertText(makeNode());
    expect(t.textTruncation).toBe('none');
    expect(t.maxLines).toBeNull();
    expect(t.leadingTrim).toBe('none');
    expect(t.hangingPunctuation).toBe(false);
    expect(t.hangingList).toBe(false);
  });

  it('honours explicit textTruncation ENDING even without TRUNCATE autoResize', () => {
    const node = makeNode({ textAutoResize: 'NONE' }) as FigmaNodeChange;
    (node as unknown as { textTruncation: string }).textTruncation = 'ENDING';
    expect(convertText(node).textTruncation).toBe('ending');
  });

  it('clamps maxLines floor at 1 — values < 1 collapse to null', () => {
    const okNode = makeNode() as FigmaNodeChange;
    (okNode as unknown as { maxLines: number }).maxLines = 5;
    expect(convertText(okNode).maxLines).toBe(5);

    const zeroNode = makeNode() as FigmaNodeChange;
    (zeroNode as unknown as { maxLines: number }).maxLines = 0;
    expect(convertText(zeroNode).maxLines).toBeNull();
  });

  it('clamps maxLines to the canonical wire-safe limit', () => {
    const node = makeNode() as FigmaNodeChange;
    (node as unknown as { maxLines: number }).maxLines = MAX_TEXT_LINES + 1;

    expect(convertText(node).maxLines).toBe(MAX_TEXT_LINES);
  });

  it('maps CAP_HEIGHT leadingTrim to cap-height', () => {
    const node = makeNode() as FigmaNodeChange;
    (node as unknown as { leadingTrim: string }).leadingTrim = 'CAP_HEIGHT';
    expect(convertText(node).leadingTrim).toBe('cap-height');
  });

  it('passes through hangingPunctuation and hangingList when present', () => {
    const node = makeNode() as FigmaNodeChange;
    (node as unknown as { hangingPunctuation: boolean }).hangingPunctuation = true;
    (node as unknown as { hangingList: boolean }).hangingList = true;
    const t = convertText(node);
    expect(t.hangingPunctuation).toBe(true);
    expect(t.hangingList).toBe(true);
  });
});

describe('convertText — paragraph attrs', () => {
  it('paragraphSpacing and paragraphIndent default to 0', () => {
    const para = getParagraph(convertText(makeNode()));
    expect(para.attrs?.paragraphSpacing).toBe(0);
    expect(para.attrs?.paragraphIndent).toBe(0);
  });

  it('honours paragraphIndent when provided on the source node', () => {
    const node = makeNode() as FigmaNodeChange;
    (node as unknown as { paragraphIndent: number }).paragraphIndent = 24;
    const para = getParagraph(convertText(node));
    expect(para.attrs?.paragraphIndent).toBe(24);
  });

  it('maps JUSTIFIED textAlignHorizontal to justify', () => {
    const para = getParagraph(convertText(makeNode({ textAlignHorizontal: 'JUSTIFIED' })));
    expect(para.attrs?.textAlign).toBe('justify');
  });
});

describe('convertText — lineHeight unit union', () => {
  it('maps PIXELS to { unit: "px", value }', () => {
    const marks = getRunMarks(
      convertText(makeNode({ lineHeight: { value: 24, units: 'PIXELS' } })),
    );
    expect(findMark(marks, 'lineHeight')?.value).toEqual({ unit: 'px', value: 24 });
  });
  it('maps PERCENT to { unit: "percent", value }', () => {
    const marks = getRunMarks(
      convertText(makeNode({ lineHeight: { value: 150, units: 'PERCENT' } })),
    );
    expect(findMark(marks, 'lineHeight')?.value).toEqual({ unit: 'percent', value: 150 });
  });
  it('defaults to { unit: "auto" } when lineHeight is absent', () => {
    const marks = getRunMarks(convertText(makeNode()));
    expect(findMark(marks, 'lineHeight')?.value).toEqual({ unit: 'auto' });
  });
});

describe('convertText — letterSpacing unit union', () => {
  it('maps PIXELS to { unit: "px", value }', () => {
    const marks = getRunMarks(
      convertText(makeNode({ letterSpacing: { value: 0.5, units: 'PIXELS' } })),
    );
    expect(findMark(marks, 'letterSpacing')?.value).toEqual({ unit: 'px', value: 0.5 });
  });
  it('maps PERCENT to { unit: "percent", value }', () => {
    const marks = getRunMarks(
      convertText(makeNode({ letterSpacing: { value: 5, units: 'PERCENT' } })),
    );
    expect(findMark(marks, 'letterSpacing')?.value).toEqual({ unit: 'percent', value: 5 });
  });
  it('defaults to { unit: "px", value: 0 } when letterSpacing is absent', () => {
    const marks = getRunMarks(convertText(makeNode()));
    expect(findMark(marks, 'letterSpacing')?.value).toEqual({ unit: 'px', value: 0 });
  });
});

describe('convertText — textCase mapping', () => {
  it.each([
    ['UPPER', 'upper'],
    ['LOWER', 'lower'],
    ['TITLE', 'title'],
    ['SMALL_CAPS', 'small-caps'],
    ['SMALL_CAPS_FORCED', 'small-caps'],
    ['ORIGINAL', 'none'],
    [undefined, 'none'],
  ])('maps %s to %s', (input, expected) => {
    const marks = getRunMarks(
      convertText(makeNode({ textCase: input as string | undefined })),
    );
    expect(findMark(marks, 'textCase')?.value).toBe(expected);
  });

  it('emits textCase mark, never the retired textTransform mark', () => {
    const marks = getRunMarks(convertText(makeNode({ textCase: 'UPPER' })));
    expect(marks.some((m) => m.type === 'textCase')).toBe(true);
    expect(marks.some((m) => m.type === 'textTransform')).toBe(false);
  });
});

describe('convertText — decoration sub-marks (only emitted when present)', () => {
  it('omits sub-decoration marks when source has none', () => {
    const marks = getRunMarks(convertText(makeNode()));
    for (const subMark of [
      'textDecorationStyle',
      'textDecorationOffset',
      'textDecorationThickness',
      'textDecorationColor',
      'textDecorationSkipInk',
    ]) {
      expect(marks.some((m) => m.type === subMark), subMark).toBe(false);
    }
  });

  it('emits textDecorationStyle when source provides it', () => {
    const node = makeNode() as FigmaNodeChange;
    (node as unknown as { textDecorationStyle: string }).textDecorationStyle = 'WAVY';
    const marks = getRunMarks(convertText(node));
    expect(findMark(marks, 'textDecorationStyle')?.value).toBe('wavy');
  });

  it('emits textDecorationThickness and textDecorationOffset as numbers', () => {
    const node = makeNode() as FigmaNodeChange;
    (node as unknown as { textDecorationThickness: number }).textDecorationThickness = 2;
    (node as unknown as { textDecorationOffset: number }).textDecorationOffset = 3;
    const marks = getRunMarks(convertText(node));
    expect(findMark(marks, 'textDecorationThickness')?.value).toBe(2);
    expect(findMark(marks, 'textDecorationOffset')?.value).toBe(3);
  });

  it('emits textDecorationColor as a parseable hex string, not an RGBA object', () => {
    // The renderer reads textDecorationColor as a CSS string (parseColorToTint);
    // an RGBA object there fails to parse and the decoration renders black.
    const node = makeNode() as FigmaNodeChange;
    (node as unknown as { textDecorationColor: { r: number; g: number; b: number; a: number } }).textDecorationColor = {
      r: 1, g: 0, b: 0, a: 1,
    };
    const value = findMark(getRunMarks(convertText(node)), 'textDecorationColor')?.value;
    expect(typeof value).toBe('string');
    expect(value).toBe('#ff0000ff');
  });

  it('emits textDecorationSkipInk as boolean', () => {
    const node = makeNode() as FigmaNodeChange;
    (node as unknown as { textDecorationSkipInk: boolean }).textDecorationSkipInk = false;
    const marks = getRunMarks(convertText(node));
    expect(findMark(marks, 'textDecorationSkipInk')?.value).toBe(false);
  });
});

describe('convertText — hyperlink', () => {
  it('omits hyperlink mark when source has none', () => {
    const marks = getRunMarks(convertText(makeNode()));
    expect(marks.some((m) => m.type === 'hyperlink')).toBe(false);
  });

  it('emits hyperlink for type URL', () => {
    const node = makeNode() as FigmaNodeChange;
    (node as unknown as { hyperlink: { type: string; url: string } }).hyperlink = {
      type: 'URL',
      url: 'https://example.com',
    };
    const marks = getRunMarks(convertText(node));
    expect(findMark(marks, 'hyperlink')?.value).toEqual({
      type: 'url',
      value: 'https://example.com',
    });
  });

  it('emits hyperlink for type NODE', () => {
    const node = makeNode() as FigmaNodeChange;
    (node as unknown as { hyperlink: { type: string; nodeID: string } }).hyperlink = {
      type: 'NODE',
      nodeID: 'node-123',
    };
    const marks = getRunMarks(convertText(node));
    expect(findMark(marks, 'hyperlink')?.value).toEqual({ type: 'node', value: 'node-123' });
  });
});

describe('convertText — multi-line splits into one paragraph per line', () => {
  function getParagraphs(node: ReturnType<typeof convertText>): ParagraphJson[] {
    const json = yXmlFragmentToProsemirrorJSON(node.doc) as { content?: ParagraphJson[] };
    return json.content ?? [];
  }

  it('splits \\n into one paragraph per line, preserving order', () => {
    const paras = getParagraphs(convertText(makeNode({ textData: { characters: 'Line1\nLine2\nLine3' } })));
    expect(paras).toHaveLength(3);
    expect(paras[0]?.content?.[0]?.text).toBe('Line1');
    expect(paras[1]?.content?.[0]?.text).toBe('Line2');
    expect(paras[2]?.content?.[0]?.text).toBe('Line3');
  });

  it('splits on the U+2028 line separator (Figma soft break)', () => {
    const paras = getParagraphs(convertText(makeNode({ textData: { characters: 'A\u2028B' } })));
    expect(paras).toHaveLength(2);
    expect(paras[0]?.content?.[0]?.text).toBe('A');
    expect(paras[1]?.content?.[0]?.text).toBe('B');
  });

  it('counts CRLF as a single break and yields a blank paragraph for empty lines', () => {
    const paras = getParagraphs(convertText(makeNode({ textData: { characters: 'A\r\n\r\nB' } })));
    expect(paras).toHaveLength(3);
    expect(paras[0]?.content?.[0]?.text).toBe('A');
    expect(paras[1]?.content ?? []).toHaveLength(0);
    expect(paras[2]?.content?.[0]?.text).toBe('B');
  });

  it('keeps a single empty paragraph for empty text', () => {
    const paras = getParagraphs(convertText(makeNode({ textData: { characters: '' } })));
    expect(paras).toHaveLength(1);
    expect(paras[0]?.content ?? []).toHaveLength(0);
  });
});

describe('convertText — numeric fields use canonical model values', () => {
  function withNumber(field: string, value: number): FigmaNodeChange {
    const node = makeNode() as FigmaNodeChange;
    (node as unknown as Record<string, number>)[field] = value;
    return node;
  }

  it('uses the text baseline when fontSize is non-finite', () => {
    for (const invalid of [Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(
        findMark(getRunMarks(convertText(withNumber('fontSize', invalid))), 'fontSize')?.value,
      ).toBe(16);
    }
  });
  it('clamps finite fontSize values to the canonical range', () => {
    for (const [input, expected] of [
      [0, 1],
      [-12, 1],
      [200_000, 100_000],
    ] as const) {
      expect(
        findMark(getRunMarks(convertText(withNumber('fontSize', input))), 'fontSize')?.value,
      ).toBe(expected);
    }
  });
  it('keeps a valid fractional fontSize', () => {
    expect(findMark(getRunMarks(convertText(withNumber('fontSize', 10.5))), 'fontSize')?.value).toBe(10.5);
  });
  it('defaults paragraphSpacing and paragraphIndent to 0 when NaN', () => {
    const para = getParagraph(convertText(withNumber('paragraphSpacing', NaN)));
    expect(para.attrs?.paragraphSpacing).toBe(0);
    const para2 = getParagraph(convertText(withNumber('paragraphIndent', NaN)));
    expect(para2.attrs?.paragraphIndent).toBe(0);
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

describe('convertText — mixed per-run styles reach the PM fragment', () => {
  it('produces a paragraph with two runs carrying distinct weights', () => {
    const node = makeNode({
      textData: {
        characters: 'Hello world',
        characterStyleIDs: [0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1],
        styleOverrideTable: [{ styleID: 1, fontName: { family: 'Inter', style: 'Bold', postscript: 'Inter-Bold' } }],
      },
    });
    const runs = getDoc(convertText(node)).content?.[0]?.content ?? [];
    expect(runs).toHaveLength(2);
    expect(runs[0]?.text).toBe('Hello ');
    expect(runs[0]?.marks?.find((m) => m.type === 'fontWeight')?.attrs?.value).toBe(400);
    expect(runs[1]?.text).toBe('world');
    expect(runs[1]?.marks?.find((m) => m.type === 'fontWeight')?.attrs?.value).toBe(700);
  });

  it('keeps producing a single run when there is no per-run data (regression)', () => {
    const runs = getDoc(convertText(makeNode({ textData: { characters: 'uniform' } }))).content?.[0]?.content ?? [];
    expect(runs).toHaveLength(1);
    expect(runs[0]?.text).toBe('uniform');
  });
});

describe('convertText — lists', () => {
  function withLines(characters: string, lines: { lineType?: string; indentationLevel?: number }[]): FigmaNodeChange {
    return makeNode({ textData: { characters, lines } });
  }

  it('routes plain-only docs through the flat builder — NO list nodes (regression)', () => {
    const doc = getDoc(convertText(withLines('one\ntwo', [{ lineType: 'PLAIN' }, { lineType: 'PLAIN' }])));
    expect(doc.content?.every((b) => b.type === 'paragraph')).toBe(true);
  });

  it('wraps unordered lines in a bullet_list', () => {
    const doc = getDoc(
      convertText(withLines('a\nb', [
        { lineType: 'UNORDERED_LIST' },
        { lineType: 'UNORDERED_LIST' },
      ])),
    );
    const list = doc.content?.[0];
    expect(list?.type).toBe('bullet_list');
    expect(list?.content).toHaveLength(2);
    expect(list?.content?.[0]?.content?.[0]?.content?.[0]?.text).toBe('a');
  });

  it('wraps ordered lines in an ordered_list', () => {
    const doc = getDoc(
      convertText(withLines('first\nsecond', [
        { lineType: 'ORDERED_LIST' },
        { lineType: 'ORDERED_LIST' },
      ])),
    );
    expect(doc.content?.[0]?.type).toBe('ordered_list');
    expect(doc.content?.[0]?.attrs?.order).toBe(1);
  });

  it('nests an indented list line inside the previous list item', () => {
    const doc = getDoc(
      convertText(withLines('a\na.1\nb', [
        { lineType: 'UNORDERED_LIST', indentationLevel: 0 },
        { lineType: 'UNORDERED_LIST', indentationLevel: 1 },
        { lineType: 'UNORDERED_LIST', indentationLevel: 0 },
      ])),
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
      convertText(withLines('intro\nitem', [
        { lineType: 'PLAIN' },
        { lineType: 'UNORDERED_LIST' },
      ])),
    );
    expect(doc.content?.[0]?.type).toBe('paragraph');
    expect(doc.content?.[1]?.type).toBe('bullet_list');
  });

  it('preserves per-run marks inside list items (T2 composes with T1)', () => {
    const node = makeNode({
      textData: {
        characters: 'Aa',
        characterStyleIDs: [0, 1],
        styleOverrideTable: [{ styleID: 1, fontName: { family: 'Inter', style: 'Bold', postscript: 'Inter-Bold' } }],
        lines: [{ lineType: 'UNORDERED_LIST' }],
      },
    });
    const itemPara = getDoc(convertText(node)).content?.[0]?.content?.[0]?.content?.[0];
    const runs = itemPara?.content ?? [];
    expect(runs).toHaveLength(2);
    expect(runs[0]?.marks?.find((m) => m.type === 'fontWeight')?.attrs?.value).toBe(400);
    expect(runs[1]?.marks?.find((m) => m.type === 'fontWeight')?.attrs?.value).toBe(700);
  });

  it('warns (never-silent) when the list line count does not match the paragraph count', () => {
    const push = vi.fn();
    // 2 paragraphs ("a", "b") but only one line entry.
    convertText(makeNode({ textData: { characters: 'a\nb', lines: [{ lineType: 'UNORDERED_LIST' }] } }), push);
    expect(push).toHaveBeenCalledWith('List', expect.stringContaining("doesn't match"));
  });
});
