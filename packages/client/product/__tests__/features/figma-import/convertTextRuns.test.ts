import { describe, it, expect, vi } from 'vitest';
import { buildStyledParagraphs } from '@/features/figma-import/convertTextRuns';
import type {
  FigmaNodeChange,
  FigmaTextData,
} from '@/features/figma-import/parseFigFile';

type RunMark = { type: string; attrs: { value: unknown; tokenRef: null } };

function makeNode(
  textData: FigmaTextData,
  overrides: Partial<FigmaNodeChange> = {},
): FigmaNodeChange {
  return { type: 'TEXT', textData, ...overrides } as FigmaNodeChange;
}

function markValue(marks: readonly RunMark[], type: string): unknown {
  return marks.find((m) => m.type === type)?.attrs.value;
}

const BOLD = { family: 'Inter', style: 'Bold', postscript: 'Inter-Bold' };

describe('buildStyledParagraphs — mixed per-run styles', () => {
  it('splits "Hello world" into two runs at the style boundary (weight 400 / 700)', () => {
    // H e l l o SPACE → styleID 0 (base), w o r l d → styleID 1 (Bold).
    const node = makeNode({
      characters: 'Hello world',
      characterStyleIDs: [0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1],
      styleOverrideTable: [{ styleID: 1, fontName: BOLD }],
    });
    const [para] = buildStyledParagraphs(node);
    expect(para?.runs).toHaveLength(2);
    expect(para?.runs[0]?.text).toBe('Hello ');
    expect(markValue(para!.runs[0]!.marks as RunMark[], 'fontWeight')).toBe(
      400,
    );
    expect(para?.runs[1]?.text).toBe('world');
    expect(markValue(para!.runs[1]!.marks as RunMark[], 'fontWeight')).toBe(
      700,
    );
  });

  it('applies a mid-string fontSize override to exactly its run', () => {
    // "AB" base 20, "CD" override 40.
    const node = makeNode(
      {
        characters: 'ABCD',
        characterStyleIDs: [0, 0, 2, 2],
        styleOverrideTable: [{ styleID: 2, fontSize: 40 }],
      },
      { fontSize: 20 },
    );
    const [para] = buildStyledParagraphs(node);
    expect(para?.runs).toHaveLength(2);
    expect(markValue(para!.runs[0]!.marks as RunMark[], 'fontSize')).toBe(20);
    expect(markValue(para!.runs[1]!.marks as RunMark[], 'fontSize')).toBe(40);
  });

  it('applies a per-run color override from the override fillPaints', () => {
    const node = makeNode(
      {
        characters: 'red blue',
        // "red " → base, "blue" → styleID 5.
        characterStyleIDs: [0, 0, 0, 0, 5, 5, 5, 5],
        styleOverrideTable: [
          {
            styleID: 5,
            fillPaints: [
              {
                type: 'SOLID',
                color: { r: 0, g: 0, b: 1, a: 1 },
                visible: true,
              },
            ],
          },
        ],
      },
      {
        fillPaints: [
          { type: 'SOLID', color: { r: 1, g: 0, b: 0, a: 1 }, visible: true },
        ],
      },
    );
    const [para] = buildStyledParagraphs(node);
    expect(
      markValue(para!.runs[0]!.marks as RunMark[], 'fills'),
    ).toBeUndefined();
    expect(markValue(para!.runs[1]!.marks as RunMark[], 'fills')).toMatchObject(
      [
        {
          paint: { type: 'solid', color: { r: 0, g: 0, b: 1, a: 1 } },
          opacity: 1,
          visible: true,
        },
      ],
    );
  });

  it('applies a per-run letterSpacing / textDecoration override to just its run', () => {
    const node = makeNode({
      characters: 'ab',
      characterStyleIDs: [0, 7],
      styleOverrideTable: [
        {
          styleID: 7,
          letterSpacing: { value: 4, units: 'PIXELS' },
          textDecoration: 'UNDERLINE',
        },
      ],
    });
    const [para] = buildStyledParagraphs(node);
    expect(
      markValue(para!.runs[0]!.marks as RunMark[], 'letterSpacing'),
    ).toEqual({ unit: 'px', value: 0 });
    expect(markValue(para!.runs[0]!.marks as RunMark[], 'textDecoration')).toBe(
      'none',
    );
    expect(
      markValue(para!.runs[1]!.marks as RunMark[], 'letterSpacing'),
    ).toEqual({ unit: 'px', value: 4 });
    expect(markValue(para!.runs[1]!.marks as RunMark[], 'textDecoration')).toBe(
      'underline',
    );
  });

  it('groups runs WITHIN each paragraph while line breaks still split paragraphs', () => {
    // "Aa\nBb" — 'A' base, 'a' bold, break, 'B' bold, 'b' base.
    const node = makeNode({
      characters: 'Aa\nBb',
      characterStyleIDs: [0, 1, 0 /* \n */, 1, 0],
      styleOverrideTable: [{ styleID: 1, fontName: BOLD }],
    });
    const paras = buildStyledParagraphs(node);
    expect(paras).toHaveLength(2);
    // Paragraph 0: 'A'(400) + 'a'(700)
    expect(paras[0]?.runs.map((r) => r.text)).toEqual(['A', 'a']);
    expect(markValue(paras[0]!.runs[0]!.marks as RunMark[], 'fontWeight')).toBe(
      400,
    );
    expect(markValue(paras[0]!.runs[1]!.marks as RunMark[], 'fontWeight')).toBe(
      700,
    );
    // Paragraph 1: 'B'(700) + 'b'(400)
    expect(paras[1]?.runs.map((r) => r.text)).toEqual(['B', 'b']);
    expect(markValue(paras[1]!.runs[0]!.marks as RunMark[], 'fontWeight')).toBe(
      700,
    );
    expect(markValue(paras[1]!.runs[1]!.marks as RunMark[], 'fontWeight')).toBe(
      400,
    );
  });

  it('keeps a surrogate-pair emoji intact when both units share a styleID', () => {
    // "a😀b" — 'a' base, 😀 (two code units) styleID 1, 'b' base.
    const emoji = '😀';
    expect(emoji.length).toBe(2); // surrogate pair = 2 UTF-16 code units
    const node = makeNode({
      characters: `a${emoji}b`,
      characterStyleIDs: [0, 1, 1, 0],
      styleOverrideTable: [{ styleID: 1, fontName: BOLD }],
    });
    const [para] = buildStyledParagraphs(node);
    expect(para?.runs.map((r) => r.text)).toEqual(['a', emoji, 'b']);
    // The emoji run is whole (not a lone surrogate).
    expect(para?.runs[1]?.text.length).toBe(2);
  });
});

describe('buildStyledParagraphs — fallback + never-silent', () => {
  it('falls back to one run per line (base marks) when there is no per-run data', () => {
    const node = makeNode({ characters: 'plain text' }, { fontName: BOLD });
    const [para] = buildStyledParagraphs(node);
    expect(para?.runs).toHaveLength(1);
    expect(para?.runs[0]?.text).toBe('plain text');
    // Base marks carry the node's bold weight.
    expect(markValue(para!.runs[0]!.marks as RunMark[], 'fontWeight')).toBe(
      700,
    );
  });

  it('falls back + warns when characterStyleIDs length mismatches characters', () => {
    const push = vi.fn();
    const node = makeNode({
      characters: 'abcd',
      characterStyleIDs: [0, 1], // too short
      styleOverrideTable: [{ styleID: 1, fontName: BOLD }],
    });
    const [para] = buildStyledParagraphs(node, push);
    expect(para?.runs).toHaveLength(1);
    expect(para?.runs[0]?.text).toBe('abcd');
    expect(push).toHaveBeenCalledWith(
      'Mixed text',
      expect.stringContaining('length'),
    );
  });

  it('warns once when a run carries font variations (variable-font axes) it cannot model', () => {
    const push = vi.fn();
    const node = makeNode({
      characters: 'ab',
      characterStyleIDs: [0, 1],
      styleOverrideTable: [
        { styleID: 1, fontVariations: [{ axis: 'wght', value: 650 }] },
      ],
    });
    buildStyledParagraphs(node, push);
    expect(push).toHaveBeenCalledWith(
      'Mixed text',
      expect.stringContaining('font variations'),
    );
  });

  it('warns when a run references a style id absent from the override table', () => {
    const push = vi.fn();
    const node = makeNode({
      characters: 'ab',
      characterStyleIDs: [0, 7], // style id 7 has no entry in the table
      styleOverrideTable: [{ styleID: 1, fontName: BOLD }],
    });
    buildStyledParagraphs(node, push);
    expect(push).toHaveBeenCalledWith(
      'Mixed text',
      expect.stringContaining('style id 7'),
    );
  });

  it('reports a substituted font once per family across runs', () => {
    const push = vi.fn();
    const node = makeNode(
      {
        characters: 'ab',
        characterStyleIDs: [1, 1],
        styleOverrideTable: [
          {
            styleID: 1,
            fontName: {
              family: 'Papyrus',
              style: 'Regular',
              postscript: 'Papyrus',
            },
          },
        ],
      },
      {
        fontName: {
          family: 'Papyrus',
          style: 'Regular',
          postscript: 'Papyrus',
        },
      },
    );
    buildStyledParagraphs(node, push);
    const fontWarnings = push.mock.calls.filter((c) => c[0] === 'Font');
    expect(fontWarnings).toHaveLength(1);
  });
});
