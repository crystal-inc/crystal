import { fc, it } from '@fast-check/vitest';
import { expect } from 'vitest';
import {
  documentEquals,
  emptyDocument,
  withNode,
} from '../../../src/model/document';
import type {
  CrystalAttrValue,
  CrystalAttrs,
  CrystalDocument,
} from '../../../src/model/types';
import { parse } from '../../../src/text/parse';
import { print, printOpenTag } from '../../../src/text/print';
import { PROPERTY_TIMEOUT_MS } from './_arbitraries';

/** A coordinate at the format's precision. */
const coord = fc.integer({ min: -100_000, max: 100_000 }).map((n) => n / 1000);
const handle = fc.option(fc.record({ x: coord, y: coord }), { nil: null });
const vertex = fc.record({
  x: coord,
  y: coord,
  handleIn: handle,
  handleOut: handle,
  vertexType: fc.constantFrom(
    'straight',
    'mirrored',
    'asymmetric',
    'disconnected',
  ),
});
/** A subpath, sometimes ending on its first vertex, as SVG import stores `… x0 y0 Z`. */
const subPaths = fc.array(
  fc
    .record({
      closed: fc.boolean(),
      vertices: fc.array(vertex, { minLength: 1, maxLength: 5 }),
      returnsTo: fc.option(vertex, { nil: undefined }),
    })
    .map(({ closed, vertices, returnsTo }) => ({
      closed,
      vertices: returnsTo
        ? [...vertices, { ...returnsTo, x: vertices[0]!.x, y: vertices[0]!.y }]
        : vertices,
    })),
  { minLength: 1, maxLength: 3 },
);
/** The paint a path carries: absent (its type's), none, or one colour. */
const paint = fc.constantFrom<CrystalAttrValue | undefined>(
  undefined,
  [],
  '#336699',
);

function docWith(
  subPaths: unknown,
  fill: CrystalAttrValue | undefined,
  stroke: CrystalAttrValue | undefined,
): CrystalDocument {
  {
    const attrs: Record<string, CrystalAttrValue> = {
      name: 'Path',
      x: 0,
      y: 0,
      w: 24,
      h: 24,
      subPaths: subPaths as unknown as CrystalAttrValue,
    };
    if (fill !== undefined) attrs.fill = fill;
    if (stroke !== undefined) attrs.stroke = stroke;
    return withNode(
      { ...emptyDocument(), pages: [{ id: 'p', name: 'Page' }] },
      {
        id: 'm',
        type: 'path',
        pageId: 'p',
        parentId: null,
        attrs: attrs as CrystalAttrs,
        text: null,
      },
    );
  }
}

const pathDoc = fc
  .record({ subPaths, fill: paint, stroke: paint })
  .map(({ subPaths, fill, stroke }) => docWith(subPaths, fill, stroke));

// P1/P2 for paths: the agent view (d where it reads back, subPaths otherwise) read back
// against the node it was printed from is no change, and the view is a fixed point.
it.prop([pathDoc], { numRuns: 200 })(
  'a path printed as d reads back to the same model',
  (doc) => {
    const text = print(doc, { agentSyntax: 'css' });
    const back = parse(text, {
      mode: 'strict',
      dialect: 'agent',
      sourceDocuments: [doc],
    });
    expect(back.diagnostics).toEqual([]);
    expect(documentEquals(back.doc, doc)).toBe(true);
    // Without the source the vertex types are derived, but the path draws the same.
    const fresh = parse(text, { mode: 'strict', dialect: 'agent' });
    expect(fresh.diagnostics).toEqual([]);
    expect(print(fresh.doc, { agentSyntax: 'css' })).toBe(text);
  },
  PROPERTY_TIMEOUT_MS,
);

// P3 for d: every path prints as d, and reading a d and printing it is a fixed point after
// the first pass (a closed path whose last vertex sits on its first reads back folded).
it.prop([subPaths], { numRuns: 200 })(
  'print(read(d)) is a fixed point',
  (written) => {
    const dOf = (text: string) => / d='([^']*)'/.exec(text)?.[1];
    const d = dOf(
      print(docWith(written, '#336699', []), { agentSyntax: 'css' }),
    );
    expect(d).toBeDefined();
    const reprint = (text: string) => {
      const read = parse(
        `<Path id="m" x={0} y={0} w={24} h={24} fill="#336699" d="${text}" />`,
        {
          mode: 'strict',
          dialect: 'agent',
          fragment: { pageId: 'p', parentId: null },
        },
      );
      expect(read.diagnostics).toEqual([]);
      return dOf(
        printOpenTag(read.doc.nodes.get('m')!, { agentSyntax: 'css' }),
      );
    };
    const once = reprint(d!);
    expect(once).toBeDefined();
    expect(reprint(once!)).toBe(once);
  },
  PROPERTY_TIMEOUT_MS,
);

const pathish = fc.stringMatching(/^[MmLlHhVvCcSsQqTtAaZz0-9 .,eE+-]{0,40}$/);

// P5: any path-data text ends in a value or a structured diagnostic, never a throw.
it.prop(
  [
    fc.oneof(pathish, fc.string()),
    fc.option(fc.oneof(fc.stringMatching(/^[-0-9 .,e]{0,20}$/), fc.string()), {
      nil: undefined,
    }),
    fc.option(fc.constantFrom('none', 'xMidYMid meet', 'xMaxYMin', ''), {
      nil: undefined,
    }),
    fc.option(fc.integer({ min: 0, max: 400 }), { nil: undefined }),
  ],
  { numRuns: 300 },
)(
  'reading d, viewBox and preserveAspectRatio never throws',
  (d, viewBox, par, w) => {
    const attr = (name: string, value: string | undefined) =>
      value === undefined ? '' : ` ${name}=${JSON.stringify(value)}`;
    const text = `<Path id="m" x={0} y={0}${w === undefined ? '' : ` w={${w}} h={${w}}`}${attr('d', d)}${attr('viewBox', viewBox ?? undefined)}${attr('preserveAspectRatio', par ?? undefined)} />`;
    for (const mode of ['strict', 'lenient'] as const) {
      const result = parse(text, {
        mode,
        dialect: 'agent',
        fragment: { pageId: 'p', parentId: null },
      });
      for (const diagnostic of result.diagnostics.filter((x) =>
        ['d', 'viewBox', 'preserveAspectRatio'].includes(x.attr ?? ''),
      )) {
        expect(diagnostic.expected).toEqual(expect.any(String));
        expect(diagnostic.got).toEqual(expect.any(String));
      }
      if (mode === 'lenient') expect(result.doc.nodes.has('m')).toBe(true);
    }
  },
);
