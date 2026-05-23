import { describe, it, expect, beforeEach, vi } from 'vitest';
import * as Y from 'yjs';

/**
 * Builder tests run against a faked CanvasKit. We pre-shape a deterministic
 * fixture of `ShapedLine`s (one glyph per code unit, advance = fontSize / 2)
 * so the post-build mapping logic — paragraph splitting, cluster → PM
 * mapping, run attribution — can be asserted without touching real Skia.
 */

type FakeShapedRun = {
  size: number;
  fakeBold: boolean;
  fakeItalic: boolean;
  glyphs: Uint16Array;
  positions: Float32Array;
  offsets: Uint32Array;
};

type FakeShapedLine = {
  textRange: { first: number; last: number };
  top: number;
  bottom: number;
  baseline: number;
  runs: FakeShapedRun[];
};

/**
 * Build a 1-glyph-per-code-unit shaped fixture. Advance is `8` px and the
 * line covers `[first, last)`. `paraSpans` lets the caller embed source text
 * if needed — here we just need to produce realistic `offsets` arrays.
 */
function makeShapedLine(first: number, last: number, glyphsCount: number): FakeShapedLine {
  const glyphIds = new Uint16Array(glyphsCount);
  for (let i = 0; i < glyphsCount; i++) glyphIds[i] = 100 + i; // arbitrary IDs
  // positions: pairs of (x, y), N + 1 pairs total. Advance 8px per glyph.
  const positions = new Float32Array((glyphsCount + 1) * 2);
  for (let i = 0; i <= glyphsCount; i++) {
    positions[i * 2] = i * 8;
    positions[i * 2 + 1] = 0;
  }
  // offsets: paragraph-wide cluster start per glyph (1:1), + sentinel.
  const offsets = new Uint32Array(glyphsCount + 1);
  for (let i = 0; i <= glyphsCount; i++) offsets[i] = first + i;
  return {
    textRange: { first, last },
    top: 0,
    bottom: 16,
    baseline: 12,
    runs: [
      {
        size: 16,
        fakeBold: false,
        fakeItalic: false,
        glyphs: glyphIds,
        positions,
        offsets,
      },
    ],
  };
}

/**
 * Module-scoped mutable fixture so each test can install its own shaped
 * lines + line metrics before the fake builder.build() returns them.
 */
let nextShapedLines: FakeShapedLine[] = [];
let nextLineMetrics: { height: number; baseline: number }[] = [];

function setupFakeCanvasKit(): {
  pushStyle: ReturnType<typeof vi.fn>;
  addText: ReturnType<typeof vi.fn>;
  pop: ReturnType<typeof vi.fn>;
  layout: ReturnType<typeof vi.fn>;
  paragraphDelete: ReturnType<typeof vi.fn>;
} {
  const pushStyle = vi.fn();
  const addText = vi.fn();
  const pop = vi.fn();
  const layout = vi.fn();
  const paragraphDelete = vi.fn();
  const builderDelete = vi.fn();
  const providerDelete = vi.fn();

  const fakeParagraph = {
    layout,
    getShapedLines: vi.fn(() => nextShapedLines),
    getLineMetrics: vi.fn(() => nextLineMetrics),
    didExceedMaxLines: vi.fn(() => false),
    delete: paragraphDelete,
  };
  const fakeBuilder = {
    pushStyle,
    addText,
    pop,
    build: vi.fn(() => fakeParagraph),
    delete: builderDelete,
  };
  const fakeProvider = {
    registerFont: vi.fn(),
    delete: providerDelete,
  };

  const fakeCanvasKit = {
    BLACK: [0, 0, 0, 1],
    parseColorString: vi.fn((_s: string) => [1, 1, 1, 1]),
    ParagraphStyle: vi.fn(function (this: object, opts: unknown) {
      Object.assign(this, opts ?? {});
    }),
    ParagraphBuilder: {
      MakeFromFontProvider: vi.fn(() => fakeBuilder),
    },
    TypefaceFontProvider: { Make: vi.fn(() => fakeProvider) },
    FontWeight: {
      Invisible: 0, Thin: 100, ExtraLight: 200, Light: 300,
      Normal: 400, Medium: 500, SemiBold: 600, Bold: 700,
      ExtraBold: 800, Black: 900, ExtraBlack: 1000,
    },
    FontSlant: { Upright: 0, Italic: 1, Oblique: 2 },
    TextStyle: vi.fn(function (this: object, ts: unknown) {
      Object.assign(this, ts ?? {});
    }),
    Typeface: {
      MakeTypefaceFromData: vi.fn(() => ({ delete: vi.fn() })),
    },
  };

  vi.doMock('canvaskit-wasm', () => ({ default: vi.fn(async () => fakeCanvasKit) }));
  vi.doMock('canvaskit-wasm/bin/canvaskit.wasm?url', () => ({ default: '/mock/canvaskit.wasm' }));

  return { pushStyle, addText, pop, layout, paragraphDelete };
}

/**
 * Build a YXmlFragment from a PM JSON tree — uses the same `prosemirrorJSONToYXmlFragment`
 * roundtrip that production uses on the way in. We construct via a Y.Doc so
 * the fragment is attached and observable.
 */
function makeFragmentFromPMJson(json: {
  type: string;
  content?: (
    | { type: 'paragraph'; content?: { type: 'text'; text: string; marks?: { type: string; attrs?: Record<string, unknown> }[] }[]; attrs?: Record<string, unknown> }
  )[];
}): Y.XmlFragment {
  // Hand-build a Y.XmlFragment that yXmlFragmentToProsemirrorJSON will
  // round-trip back to a node like ours. y-prosemirror's helper expects
  // doc-shaped data with paragraphs containing text nodes.
  const doc = new Y.Doc();
  const fragment = doc.getXmlFragment('prosemirror');

  for (const block of json.content ?? []) {
    if (block.type !== 'paragraph') continue;
    const paragraph = new Y.XmlElement('paragraph');
    if (block.attrs) {
      for (const [k, v] of Object.entries(block.attrs)) {
        paragraph.setAttribute(k, String(v));
      }
    }
    for (const inline of block.content ?? []) {
      const textNode = new Y.XmlText();
      if (inline.marks && inline.marks.length > 0) {
        const attributes: Record<string, unknown> = {};
        for (const mark of inline.marks) {
          attributes[mark.type] = mark.attrs ?? {};
        }
        textNode.insert(0, inline.text, attributes);
      } else {
        textNode.insert(0, inline.text);
      }
      paragraph.insert(0, [textNode]);
    }
    fragment.insert(fragment.length, [paragraph]);
  }
  return fragment;
}

// Pre-populate the font registry so `waitForFirstFont()` resolves
// immediately. The production gate exists to prevent the first text recompute
// from racing the host app's font fetch; tests own their lifecycle so we
// install a fake font synchronously in setup.
async function preloadFakeFont(): Promise<void> {
  const { registerFont } = await import('../../../../src/shapes/text/canvaskit/fontRegistry');
  await registerFont('Inter', new Uint8Array([1, 2, 3, 4]).buffer);
}

describe('buildSkiaParagraph', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.doUnmock('canvaskit-wasm');
    vi.doUnmock('canvaskit-wasm/bin/canvaskit.wasm?url');
    nextShapedLines = [];
    nextLineMetrics = [];
  });

  it('builds a paragraph from a YXmlFragment with a single text run', async () => {
    const handles = setupFakeCanvasKit(); await preloadFakeFont();
    nextShapedLines = [makeShapedLine(0, 5, 5)]; // "hello" — 5 glyphs at offsets 0..5
    nextLineMetrics = [{ height: 16, baseline: 12 }];

    const fragment = makeFragmentFromPMJson({
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'hello' }] }],
    });

    const { buildSkiaParagraph } = await import('../../../../src/shapes/text/canvaskit/paragraphBuilder');

    const result = await buildSkiaParagraph(fragment, {
      boxWidth: 200, boxHeight: 100,
      autoResize: 'fixed',
      verticalAlign: 'top',
      textTruncation: 'none',
      maxLines: null,
    });

    expect(result.lines).toHaveLength(1);
    const line = result.lines[0]!;
    expect(line.runs).toHaveLength(1);
    const run = line.runs[0]!;
    expect(run.glyphIds).toHaveLength(5);
    // First content position inside a paragraph is PM 1 (one past the open
    // token), and an inclusive end of the last glyph runs to PM 6.
    expect(run.pmStart).toBe(1);
    expect(run.pmEnd).toBe(6);
    expect(handles.layout).toHaveBeenCalledWith(200);
  });

  it('preserves PM positions across runs with different marks', async () => {
    // Fragment: <p>foo<strong>BAR</strong>baz</p> — three runs of length 3.
    // Expected PM positions:
    //   run 1 'foo' → pmStart 1, pmEnd 4
    //   run 2 'BAR' → pmStart 4, pmEnd 7
    //   run 3 'baz' → pmStart 7, pmEnd 10
    setupFakeCanvasKit(); await preloadFakeFont();
    // Skia returns one shaped run per fontStyle-block typically; here we
    // simulate that by producing three Skia runs in one line. Each has 3
    // glyphs at consecutive offsets.
    const line: FakeShapedLine = {
      textRange: { first: 0, last: 9 },
      top: 0,
      bottom: 16,
      baseline: 12,
      runs: [
        // Run 1 — 'foo' at builder offsets 0..3
        {
          size: 16,
          fakeBold: false,
          fakeItalic: false,
          glyphs: new Uint16Array([1, 2, 3]),
          positions: new Float32Array([0, 0, 8, 0, 16, 0, 24, 0]),
          offsets: new Uint32Array([0, 1, 2, 3]),
        },
        // Run 2 — 'BAR' at 3..6
        {
          size: 16,
          fakeBold: false,
          fakeItalic: false,
          glyphs: new Uint16Array([4, 5, 6]),
          positions: new Float32Array([0, 0, 8, 0, 16, 0, 24, 0]),
          offsets: new Uint32Array([3, 4, 5, 6]),
        },
        // Run 3 — 'baz' at 6..9
        {
          size: 16,
          fakeBold: false,
          fakeItalic: false,
          glyphs: new Uint16Array([7, 8, 9]),
          positions: new Float32Array([0, 0, 8, 0, 16, 0, 24, 0]),
          offsets: new Uint32Array([6, 7, 8, 9]),
        },
      ],
    };
    nextShapedLines = [line];
    nextLineMetrics = [{ height: 16, baseline: 12 }];

    const fragment = makeFragmentFromPMJson({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'foo' },
            { type: 'text', text: 'BAR', marks: [{ type: 'fontWeight', attrs: { value: 700 } }] },
            { type: 'text', text: 'baz' },
          ],
        },
      ],
    });

    const { buildSkiaParagraph } = await import('../../../../src/shapes/text/canvaskit/paragraphBuilder');

    const result = await buildSkiaParagraph(fragment, {
      boxWidth: 500, boxHeight: 100,
      autoResize: 'fixed', verticalAlign: 'top', textTruncation: 'none', maxLines: null,
    });

    expect(result.lines).toHaveLength(1);
    const runs = result.lines[0]!.runs;
    expect(runs).toHaveLength(3);
    expect(runs[0]!.pmStart).toBe(1);
    expect(runs[0]!.pmEnd).toBe(4);
    expect(runs[1]!.pmStart).toBe(4);
    expect(runs[1]!.pmEnd).toBe(7);
    expect(runs[2]!.pmStart).toBe(7);
    expect(runs[2]!.pmEnd).toBe(10);
    // The bold middle run should carry the bold weight from the marks.
    expect(runs[1]!.fontWeight).toBe(700);
  });

  it('returns multiple lines when Skia reports wrapped shaped lines', async () => {
    setupFakeCanvasKit(); await preloadFakeFont();
    // Long text broken across two shaped lines: "hello" then "world".
    nextShapedLines = [
      makeShapedLine(0, 5, 5),
      makeShapedLine(5, 10, 5),
    ];
    nextLineMetrics = [
      { height: 16, baseline: 12 },
      { height: 16, baseline: 12 },
    ];

    const fragment = makeFragmentFromPMJson({
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'helloworld' }] }],
    });

    const { buildSkiaParagraph } = await import('../../../../src/shapes/text/canvaskit/paragraphBuilder');
    const result = await buildSkiaParagraph(fragment, {
      boxWidth: 10, boxHeight: 100,
      autoResize: 'fixed', verticalAlign: 'top', textTruncation: 'none', maxLines: null,
    });

    expect(result.lines.length).toBe(2);
    // Second line should be stacked below the first.
    expect(result.lines[1]!.blockStart).toBeGreaterThan(result.lines[0]!.blockStart);
  });

  it('caller owns the returned paragraph handle', async () => {
    const { paragraphDelete } = setupFakeCanvasKit(); await preloadFakeFont();
    nextShapedLines = [makeShapedLine(0, 3, 3)];
    nextLineMetrics = [{ height: 16, baseline: 12 }];

    const fragment = makeFragmentFromPMJson({
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'foo' }] }],
    });

    const { buildSkiaParagraph } = await import('../../../../src/shapes/text/canvaskit/paragraphBuilder');
    const result = await buildSkiaParagraph(fragment, {
      boxWidth: 200, boxHeight: 100,
      autoResize: 'fixed', verticalAlign: 'top', textTruncation: 'none', maxLines: null,
    });

    // The builder helper does NOT delete the paragraph itself — caller does.
    expect(paragraphDelete).not.toHaveBeenCalled();
    result.paragraph.delete();
    expect(paragraphDelete).toHaveBeenCalledTimes(1);
  });
});
