import { solidFill, hexToRgba } from '@repo/paint';
import { describe, it, expect } from 'vitest';
import { parseSvg } from '../../src/svg-import';
import { SVG_TEXT_ASCENT_RATIO } from '../../src/svg-import/convertText';
import { readPlainText, textFragmentToPmJson } from '../../src/nodes';

/** Wrap markup in an identity-transform SVG (width === viewBox → no scaling). */
const IDENTITY_SVG = (inner: string): string =>
  `<svg width="100" height="100" viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg">${inner}</svg>`;

function children(tree: any): any[] {
  return tree._children ?? [];
}
function firstText(tree: any): any {
  return children(tree).find((c) => c.type === 'text');
}
function runsOf(node: any): any[] {
  const json = textFragmentToPmJson(node.components.text.doc) as any;
  return json.content[0].content;
}
function markValue(run: any, type: string): unknown {
  return run.marks?.find((m: any) => m.type === type)?.attrs?.value;
}
function paragraphAttrs(node: any): any {
  const json = textFragmentToPmJson(node.components.text.doc) as any;
  return json.content[0].attrs;
}

describe('svg-import: <text> → native text node', () => {
  it('imports a plain <text> as a text BaseNode with content + color + size marks', async () => {
    const { tree } = await parseSvg(
      IDENTITY_SVG(
        '<text x="10" y="20" font-size="16" fill="red">Hello</text>',
      ),
    );
    const text = firstText(tree);
    expect(text).toBeDefined();
    expect(text.type).toBe('text');
    expect(readPlainText(text.components.text.doc)).toBe('Hello');

    const run = runsOf(text)[0];
    expect(markValue(run, 'fills')).toMatchObject([
      solidFill(hexToRgba('#ff0000')),
    ]);
    expect(markValue(run, 'fontSize')).toBe(16);
    expect(markValue(run, 'fontFamily')).toBe('Inter');
  });

  it('positions the box by x and baseline-adjusted y (SVG y is the baseline)', async () => {
    const { tree } = await parseSvg(
      IDENTITY_SVG(
        '<text x="10" y="20" font-size="16" fill="red">Hello</text>',
      ),
    );
    const t = firstText(tree).components.transform;
    expect(t.x).toBe(10);
    // SVG text y (20) is the baseline; the box top sits an ascent above it.
    expect(t.y).toBe(Math.round(20 - 16 * SVG_TEXT_ASCENT_RATIO));
    expect(t.y).toBeLessThan(20);
  });

  it('maps multiple <tspan> runs to per-run marks (fill + weight)', async () => {
    const { tree } = await parseSvg(
      IDENTITY_SVG(
        '<text x="0" y="20" font-size="16">' +
          '<tspan fill="#ff0000" font-weight="bold">Bold</tspan>' +
          '<tspan fill="#0000ff">Blue</tspan>' +
          '</text>',
      ),
    );
    const runs = runsOf(firstText(tree));
    expect(runs).toHaveLength(2);
    expect(runs[0].text).toBe('Bold');
    expect(markValue(runs[0], 'fills')).toMatchObject([
      solidFill(hexToRgba('#ff0000')),
    ]);
    expect(markValue(runs[0], 'fontWeight')).toBe(700);
    expect(runs[1].text).toBe('Blue');
    expect(markValue(runs[1], 'fills')).toMatchObject([
      solidFill(hexToRgba('#0000ff')),
    ]);
    // A run with no explicit weight inherits the schema default (no mark).
    expect(markValue(runs[1], 'fontWeight')).toBeUndefined();
  });

  it('keeps intermediate font-weight values instead of collapsing them to 400 / 700', async () => {
    const { tree } = await parseSvg(
      IDENTITY_SVG(
        '<text x="0" y="20">' +
          '<tspan font-weight="500">Medium</tspan>' +
          '<tspan font-weight="semibold">Semi</tspan>' +
          '<tspan font-weight="300">Light</tspan>' +
          '</text>',
      ),
    );
    const runs = runsOf(firstText(tree));
    expect(runs.map((run) => markValue(run, 'fontWeight'))).toEqual([
      500, 600, 300,
    ]);
  });

  it('maps text-anchor="middle" to centered paragraph alignment', async () => {
    const { tree } = await parseSvg(
      IDENTITY_SVG('<text x="50" y="20" text-anchor="middle">Centered</text>'),
    );
    expect(paragraphAttrs(firstText(tree)).textAlign).toBe('center');
  });

  it('maps text-anchor="end" to right alignment', async () => {
    const { tree } = await parseSvg(
      IDENTITY_SVG('<text x="90" y="20" text-anchor="end">Right</text>'),
    );
    expect(paragraphAttrs(firstText(tree)).textAlign).toBe('right');
  });

  it('imports italic <text> as a fontStyle mark', async () => {
    const { tree } = await parseSvg(
      IDENTITY_SVG('<text x="0" y="20" font-style="italic">Slanted</text>'),
    );
    expect(markValue(runsOf(firstText(tree))[0], 'fontStyle')).toBe('italic');
  });

  it('canonicalizes the final fontSize after an SVG transform scale', async () => {
    const { tree } = await parseSvg(
      IDENTITY_SVG(
        '<text x="0" y="20" font-size="16" transform="scale(10000)">Large</text>',
      ),
    );

    expect(markValue(runsOf(firstText(tree))[0], 'fontSize')).toBe(100_000);
  });

  it('inherits font-family from an ancestor <g>', async () => {
    const { tree } = await parseSvg(
      IDENTITY_SVG(
        '<g font-family="Roboto"><text x="0" y="20">Inherited</text></g>',
      ),
    );
    const group = children(tree).find(
      (c: { type: string }) => c.type === 'group',
    );
    const text = group._children.find(
      (c: { type: string }) => c.type === 'text',
    );
    expect(markValue(runsOf(text)[0], 'fontFamily')).toBe('Roboto');
  });
});

describe('svg-import: <text> unsupported features (never silent)', () => {
  it('reports textLength as an unsupported text feature but still imports the text', async () => {
    const { tree, skipReport } = await parseSvg(
      IDENTITY_SVG('<text x="0" y="20" textLength="200">Wide</text>'),
    );
    // The text still imports: only the textLength constraint is dropped.
    expect(firstText(tree)).toBeDefined();
    const entry = skipReport.skipped.find((s) => s.kind === 'text-feature');
    expect(entry?.details).toContain('textLength');
  });

  it('reports per-glyph rotate as unsupported', async () => {
    const { skipReport } = await parseSvg(
      IDENTITY_SVG('<text x="0" y="20" rotate="45">Spin</text>'),
    );
    expect(
      skipReport.skipped.some(
        (s) => s.kind === 'text-feature' && s.details?.includes('rotate'),
      ),
    ).toBe(true);
  });

  it('reports <textPath> as unsupported (deferred) without crashing', async () => {
    const { skipReport } = await parseSvg(
      IDENTITY_SVG(
        '<defs><path id="p" d="M0 0 L100 0"/></defs>' +
          '<text><textPath href="#p">Curved</textPath></text>',
      ),
    );
    expect(
      skipReport.skipped.some(
        (s) => s.kind === 'text-feature' && s.details?.includes('textPath'),
      ),
    ).toBe(true);
  });
});

it('imports transparent text as an explicit empty Fill list', async () => {
  const { tree } = await parseSvg(
    IDENTITY_SVG('<text fill="none">Clear</text>'),
  );
  expect(markValue(runsOf(firstText(tree))[0], 'fills')).toEqual([]);
});

it('imports text gradients through the same Fill model as shape paints', async () => {
  const { tree, skipReport } = await parseSvg(
    IDENTITY_SVG(
      '<defs><linearGradient id="g"><stop offset="0" stop-color="red"/><stop offset="1" stop-color="blue"/></linearGradient></defs><text fill="url(#g)">Gradient</text>',
    ),
  );
  expect(markValue(runsOf(firstText(tree))[0], 'fills')).toMatchObject([
    {
      paint: {
        type: 'linear-gradient',
        stops: [
          { position: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
          { position: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
        ],
      },
    },
  ]);
  expect(
    skipReport.skipped.some((entry) => entry.details?.includes('gradientFill')),
  ).toBe(false);
});
