import { describe, expect, it } from 'vitest';
import {
  documentEquals,
  emptyDocument,
  withNode,
} from '../../src/model/document';
import type {
  CrystalAttrs,
  CrystalAttrValue,
  CrystalDocument,
} from '../../src/model/types';
import { parse } from '../../src/text/parse';
import { print } from '../../src/text/print';

const fragment = { pageId: 'p', parentId: null };

function read(text: string, mode: 'strict' | 'lenient' = 'strict') {
  return parse(text, { mode, dialect: 'agent', fragment });
}

function attrsOf(text: string, id = 'm'): CrystalAttrs {
  const result = read(text);
  expect(result.diagnostics).toEqual([]);
  return result.doc.nodes.get(id)!.attrs;
}

const v = (
  x: number,
  y: number,
  handleIn: { x: number; y: number } | null = null,
  handleOut: { x: number; y: number } | null = null,
  vertexType = handleIn || handleOut ? 'disconnected' : 'straight',
) => ({ x, y, handleIn, handleOut, vertexType });

function pathDoc(attrs: CrystalAttrs): CrystalDocument {
  return withNode(
    { ...emptyDocument(), pages: [{ id: 'p', name: 'Page' }] },
    {
      id: 'm',
      type: 'path',
      pageId: 'p',
      parentId: null,
      attrs: { name: 'Path', x: 0, y: 0, w: 24, h: 24, ...attrs },
      text: null,
    },
  );
}

/** The one Path line of the agent view. */
function agentLine(doc: CrystalDocument): string {
  return print(doc, { agentSyntax: 'css' })
    .split('\n')
    .find((line) => line.includes('<Path'))!
    .trim();
}

describe('agent dialect: reading d', () => {
  it('lowers d to subPaths in the element px', () => {
    const attrs = attrsOf(
      `<Path id="m" x={0} y={0} w={24} h={24} viewBox="0 0 24 24" d="M5 12l5 5L20 7" stroke="#7DD3FC" strokeWidth={2} fill="none" />`,
    );
    expect(attrs.subPaths).toEqual([
      { closed: false, vertices: [v(5, 12), v(10, 17), v(20, 7)] },
    ]);
    expect(attrs).toMatchObject({
      stroke: '#7DD3FC',
      strokeWidth: 2,
    });
    // No fill is the type's default, left out as a node read from the workspace leaves it.
    expect(attrs).not.toHaveProperty('fill');
    expect(attrs).not.toHaveProperty('d');
    expect(attrs).not.toHaveProperty('viewBox');
  });

  it('scales a viewBox into w h by preserveAspectRatio', () => {
    const points = (text: string) =>
      (
        attrsOf(text).subPaths as { vertices: { x: number; y: number }[] }[]
      )[0]!.vertices.map(({ x, y }) => [x, y]);
    expect(
      points(
        `<Path id="m" x={0} y={0} w={48} h={48} viewBox="0 0 24 24" d="M0 0L24 24" />`,
      ),
    ).toEqual([
      [0, 0],
      [48, 48],
    ]);
    expect(
      points(
        `<Path id="m" x={0} y={0} w={48} h={24} viewBox="0 0 24 24" preserveAspectRatio="none" d="M0 0L24 24" />`,
      ),
    ).toEqual([
      [0, 0],
      [48, 24],
    ]);
    expect(
      points(
        `<Path id="m" x={0} y={0} w={48} h={24} viewBox="0 0 24 24" preserveAspectRatio="xMidYMid meet" d="M0 0L24 24" />`,
      ),
    ).toEqual([
      [12, 0],
      [36, 24],
    ]);
    expect(
      points(
        `<Path id="m" x={0} y={0} w={10} h={10} viewBox="0 -960 960 960" d="M0 -960L960 0" />`,
      ),
    ).toEqual([
      [0, 0],
      [10, 10],
    ]);
  });

  it('takes a missing w h from the viewBox, else from the path bounds', () => {
    expect(
      attrsOf(`<Path id="m" x={0} y={0} viewBox="0 0 24 12" d="M0 0L1 1" />`),
    ).toMatchObject({ w: 24, h: 12 });
    expect(
      attrsOf(
        `<Path id="m" x={0} y={0} w={48} viewBox="0 0 24 12" d="M0 0L1 1" />`,
      ),
    ).toMatchObject({ w: 48, h: 24 });
    expect(
      attrsOf(`<Path id="m" x={0} y={0} d="M2 3L20 7.5" />`),
    ).toMatchObject({ w: 20, h: 7.5 });
  });

  it("means SVG's paint: black fill unless a paint is written, no stroke", () => {
    const bare = attrsOf(
      `<Path id="m" x={0} y={0} w={4} h={4} d="M0 0L4 4Z" />`,
    );
    expect(bare).toMatchObject({ fill: '#000000', stroke: [] });
    const stroked = attrsOf(
      `<Path id="m" x={0} y={0} w={4} h={4} d="M0 0L4 4" stroke="#112233" />`,
    );
    expect(stroked.stroke).toBe('#112233');
    expect(stroked.fill).toBeUndefined(); // the type's default: no fill
    const filled = attrsOf(
      `<Path id="m" x={0} y={0} w={4} h={4} d="M0 0L4 4Z" fill="#445566" />`,
    );
    expect(filled).toMatchObject({ fill: '#445566', stroke: [] });
    // subPaths keep v1's defaults (a 1px black stroke), in the dialect too.
    const v1 = attrsOf(
      `<Path id="m" x={0} y={0} w={4} h={4} subPaths={[{"vertices":[{"x":0,"y":0},{"x":4,"y":4}],"closed":false}]} />`,
    );
    expect(v1.stroke).toBeUndefined();
    expect(v1.fill).toBeUndefined();
  });

  it('reads arcs as cubics, each M as a subpath, and folds a return to the start', () => {
    const attrs = attrsOf(
      `<Path id="m" x={0} y={0} w={20} h={20} d="M0 10A10 10 0 0 1 20 10M0 0C5 -5 10 5 0 0Z" />`,
    );
    const subPaths = attrs.subPaths as {
      closed: boolean;
      vertices: ReturnType<typeof v>[];
    }[];
    expect(subPaths).toHaveLength(2);
    expect(subPaths[0]!.vertices.length).toBeGreaterThan(1);
    expect(subPaths[0]!.vertices.slice(1).every((x) => x.handleIn)).toBe(true);
    // `C … 0 0Z` ends where it starts: one vertex carrying both handles.
    expect(subPaths[1]).toEqual({
      closed: true,
      vertices: [v(0, 0, { x: 10, y: 5 }, { x: 5, y: -5 })],
    });
  });

  it('refuses a value it cannot read, saying what it expected', () => {
    const cases: [string, string][] = [
      [`d=""`, 'd'],
      [`d="M0 0L"`, 'd'],
      [`d="L0 0"`, 'd'],
      [`d="M0 0L1 1" subPaths={[]}`, 'd'],
      [`d="M0 0L1 1" viewBox="0 0 0 10"`, 'viewBox'],
      [
        `d="M0 0L1 1" viewBox="0 0 10 10" preserveAspectRatio="xMinYMin slice"`,
        'preserveAspectRatio',
      ],
      [`viewBox="0 0 10 10"`, 'viewBox'],
      [`d="M0 0L1e400 0"`, 'd'],
    ];
    for (const [written, attr] of cases) {
      const strict = read(`<Path id="m" x={0} y={0} w={4} h={4} ${written} />`);
      expect(strict.ok, written).toBe(false);
      expect(strict.diagnostics, written).toMatchObject([
        {
          code: 'invalid-attr',
          attr,
          expected: expect.any(String),
          got: expect.any(String),
        },
      ]);
      const lenient = read(
        `<Path id="m" x={0} y={0} w={4} h={4} ${written} />`,
        'lenient',
      );
      const node = lenient.doc.nodes.get('m')!;
      expect(node.attrs, written).not.toHaveProperty('d');
      expect(node.attrs, written).not.toHaveProperty('viewBox');
    }
  });

  it('reads d only on a Path, and only in the dialect', () => {
    const rect = read(`<Rect id="r" x={0} y={0} w={4} h={4} d="M0 0L1 1" />`);
    expect(rect.diagnostics).toMatchObject([
      { code: 'unknown-attr', attr: 'd' },
    ]);
    const v1 = parse(`<Path id="m" x={0} y={0} w={4} h={4} d="M0 0L1 1" />`, {
      mode: 'lenient',
      fragment,
    });
    expect(v1.diagnostics).toMatchObject([{ code: 'unknown-attr', attr: 'd' }]);
  });
});

describe('agent dialect: viewBox beside subPaths', () => {
  const glyph = JSON.stringify([
    {
      closed: false,
      vertices: [
        v(0, 0, null, { x: 7, y: 0 }, 'mirrored'),
        v(14, 14, { x: -7, y: 0 }, null, 'mirrored'),
      ],
    },
  ]);

  it('scales the vertices from the viewBox into w h, keeping vertex types', () => {
    // What a `set` of `x y w h viewBox` reads: the merged element holds the Path's own
    // subPaths, drawn in its old 14 × 14 box, which the viewBox names.
    const attrs = attrsOf(
      `<Path id="m" x={3} y={3} w={8} h={8} viewBox="0 0 14 14" fill="none" stroke="#111111" subPaths={${glyph}} />`,
    );
    expect(attrs).toMatchObject({ x: 3, y: 3, w: 8, h: 8 });
    expect(attrs.subPaths).toEqual([
      {
        closed: false,
        vertices: [
          v(0, 0, null, { x: 4, y: 0 }, 'mirrored'),
          v(8, 8, { x: -4, y: 0 }, null, 'mirrored'),
        ],
      },
    ]);
    expect(attrs).not.toHaveProperty('viewBox');
    // Written as subPaths, not d: the paint stays as written, no SVG defaults.
    expect(attrs.stroke).toBe('#111111');
  });

  it('refits the drawing so the part the viewBox names fills the box', () => {
    const attrs = attrsOf(
      `<Path id="m" x={0} y={0} w={14} h={14} viewBox="0 0 7 7" subPaths={${glyph}} />`,
    );
    expect(
      (
        attrs.subPaths as { vertices: { x: number; y: number }[] }[]
      )[0]!.vertices.map(({ x, y }) => [x, y]),
    ).toEqual([
      [0, 0],
      [28, 28],
    ]);
  });

  it('refuses a viewBox with neither d nor subPaths, and preserveAspectRatio alone', () => {
    for (const [written, attr] of [
      [`viewBox="0 0 10 10"`, 'viewBox'],
      [`preserveAspectRatio="none" subPaths={${glyph}}`, 'preserveAspectRatio'],
    ] as const) {
      const result = read(`<Path id="m" x={0} y={0} w={4} h={4} ${written} />`);
      expect(result.diagnostics, written).toMatchObject([
        { code: 'invalid-attr', attr },
      ]);
    }
  });
});

describe('agent dialect: printing d', () => {
  const curved = [
    {
      closed: true,
      vertices: [
        v(0, 12, null, { x: 0, y: -6.6274 }, 'asymmetric'),
        v(12, 0.5, { x: -6.6274, y: 0 }, { x: 6.6274, y: 0 }, 'mirrored'),
        v(24, 12, { x: 0, y: -6.6274 }, null),
      ],
    },
    { closed: false, vertices: [v(4, 20), v(20, 20)] },
  ] as unknown as CrystalAttrValue;

  it('prints absolute d at the format precision in its shortest spelling', () => {
    const doc = pathDoc({ subPaths: curved, stroke: [], fill: '#0A1F7A' });
    expect(agentLine(doc)).toBe(
      `<Path id='m' x={0} y={0} w={24} h={24} fill='#0A1F7A' d='M0 12C0 5.3726 5.3726 .5 12 .5C18.6274 .5 24 5.3726 24 12ZM4 20L20 20' />`,
    );
    expect(print(doc)).not.toContain(' d=');
  });

  it('reads the view back as no change, taking vertex types from the source', () => {
    const doc = pathDoc({ subPaths: curved, stroke: [], fill: '#0A1F7A' });
    const text = print(doc, { agentSyntax: 'css' });
    const back = parse(text, {
      mode: 'strict',
      dialect: 'agent',
      sourceDocuments: [doc],
    });
    expect(back.diagnostics).toEqual([]);
    expect(documentEquals(back.doc, doc)).toBe(true);
    // Without the source the path draws the same, typed by its handles.
    const fresh = parse(text, { mode: 'strict', dialect: 'agent' });
    const vertices = (
      fresh.doc.nodes.get('m')!.attrs.subPaths as {
        vertices: { vertexType: string; handleIn: unknown }[];
      }[]
    )[0]!.vertices;
    expect(vertices.map((x) => x.vertexType)).toEqual([
      'disconnected',
      'disconnected',
      'disconnected',
    ]);
    expect(vertices[0]!.handleIn).toBeNull();
    expect(print(fresh.doc, { agentSyntax: 'css' })).toBe(text);
  });

  it("takes a fill / hug path's size from the source, not from its d bounds", () => {
    const page = { ...emptyDocument(), pages: [{ id: 'p', name: 'Page' }] };
    const doc = withNode(
      withNode(page, {
        id: 'row',
        type: 'frame',
        pageId: 'p',
        parentId: null,
        attrs: {
          name: 'Row',
          x: 0,
          y: 0,
          w: 40,
          h: 30,
          layout: 'row',
          padding: 0,
          gap: 0,
        },
        text: null,
      }),
      {
        id: 'm',
        type: 'path',
        pageId: 'p',
        parentId: 'row',
        // The bounds of `M0 0L1 1` are 1 x 1: the layout, not the data, sizes this path.
        attrs: {
          name: 'Path',
          x: 0,
          y: 0,
          w: 12,
          h: 30,
          sizeH: 'fill',
          subPaths: [{ closed: false, vertices: [v(0, 0), v(1, 1)] }],
        },
        text: null,
      },
    );
    const text = print(doc, { agentSyntax: 'css' });
    expect(agentLine(doc)).toContain(`h='fill'`);
    const back = parse(text, {
      mode: 'strict',
      dialect: 'agent',
      sourceDocuments: [doc],
    });
    expect(back.diagnostics).toEqual([]);
    expect(back.doc.nodes.get('m')!.attrs).toMatchObject({ w: 12, h: 30 });
    expect(documentEquals(back.doc, doc)).toBe(true);
  });

  it('gives a changed geometry derived vertex types', () => {
    const doc = pathDoc({ subPaths: curved, stroke: [], fill: '#0A1F7A' });
    const moved = agentLine(doc).replace('M4 20L20 20', 'M4 20L20 21');
    const back = parse(moved, {
      mode: 'strict',
      dialect: 'agent',
      fragment,
      sourceDocuments: [doc],
    });
    const subPaths = back.doc.nodes.get('m')!.attrs.subPaths as {
      vertices: { vertexType: string }[];
    }[];
    expect(subPaths[0]!.vertices[1]!.vertexType).toBe('disconnected');
    expect(subPaths[1]!.vertices[1]).toEqual(v(20, 21));
  });

  it('prints d for a stroke icon that stores its empty fill, and reads it back as no change', () => {
    // A placed or drawn stroke icon keeps `fill={[]}` explicitly beside its stroke.
    const doc = pathDoc({
      subPaths: [
        { closed: false, vertices: [v(10.5, 2.5), v(2, 12), v(12.5, 12)] },
        {
          closed: false,
          vertices: [
            v(5.4, 8.2, null, { x: 1.1, y: 1 }),
            v(7, 12, { x: 0, y: -1.5 }),
          ],
        },
      ].map((sub) => ({
        ...sub,
        vertices: sub.vertices.map((x) => ({
          ...x,
          vertexType: 'disconnected',
        })),
      })) as unknown as CrystalAttrValue,
      fill: [],
      stroke: '#888888',
    });
    expect(agentLine(doc)).toBe(
      `<Path id='m' x={0} y={0} w={24} h={24} fill='none' stroke='#888888' d='M10.5 2.5L2 12L12.5 12M5.4 8.2C6.5 9.2 7 10.5 7 12' />`,
    );
    const back = parse(print(doc, { agentSyntax: 'css' }), {
      mode: 'strict',
      dialect: 'agent',
      sourceDocuments: [doc],
    });
    expect(back.diagnostics).toEqual([]);
    expect(documentEquals(back.doc, doc)).toBe(true);
  });

  it("states the type's default stroke and reads it back to the same model", () => {
    const doc = pathDoc({
      subPaths: [
        { closed: false, vertices: [v(0, 0), v(-0.25, 3)] },
      ] as unknown as CrystalAttrValue,
    });
    expect(agentLine(doc)).toBe(
      `<Path id='m' x={0} y={0} w={24} h={24} fill='none' stroke='#000000' d='M0 0L-.25 3' />`,
    );
    const back = parse(print(doc, { agentSyntax: 'css' }), {
      mode: 'strict',
      dialect: 'agent',
    });
    expect(documentEquals(back.doc, doc)).toBe(true);
  });

  it('prints d for a path that returns to its start, as SVG import stores one', () => {
    // `M0 0C4-4 8-4 8 0C8 4 4 4 0 0Z` imported: a last vertex on the first, joined by a
    // zero-length straight segment. Its `d` reads back folded, so only the source keeps it.
    const doc = pathDoc({
      subPaths: [
        {
          closed: true,
          vertices: [
            v(0, 0, null, { x: 4, y: -4 }),
            v(8, 0, { x: 0, y: -4 }, { x: 0, y: 4 }),
            v(0, 0, { x: 4, y: 4 }, null),
          ],
        },
      ] as unknown as CrystalAttrValue,
      stroke: [],
      fill: '#0A1F7A',
    });
    expect(agentLine(doc)).toBe(
      `<Path id='m' x={0} y={0} w={24} h={24} fill='#0A1F7A' d='M0 0C4-4 8-4 8 0C8 4 4 4 0 0Z' />`,
    );
    const back = parse(print(doc, { agentSyntax: 'css' }), {
      mode: 'strict',
      dialect: 'agent',
      sourceDocuments: [doc],
    });
    expect(back.diagnostics).toEqual([]);
    expect(documentEquals(back.doc, doc)).toBe(true);
  });

  it('prints a straight closing duplicate folded, as d reads it back', () => {
    // Found by the agent-view fixed-point property (seed -1483262730): `M0 0L0 0Z` read back
    // folds the zero-length closing segment, so printing it unfolded never reprinted the same.
    const doc = pathDoc({
      subPaths: [
        { closed: true, vertices: [v(0, 0), v(0, 0)] },
        { closed: false, vertices: [v(0, 0)] },
      ] as unknown as CrystalAttrValue,
    });
    const text = print(doc, { agentSyntax: 'css' });
    expect(agentLine(doc)).toBe(
      `<Path id='m' x={0} y={0} w={24} h={24} fill='none' stroke='#000000' d='M0 0ZM0 0' />`,
    );
    const withSource = parse(text, {
      mode: 'strict',
      dialect: 'agent',
      sourceDocuments: [doc],
    });
    expect(withSource.diagnostics).toEqual([]);
    expect(documentEquals(withSource.doc, doc)).toBe(true);
    const fresh = parse(text, { mode: 'strict', dialect: 'agent' });
    expect(fresh.diagnostics).toEqual([]);
    expect(print(fresh.doc, { agentSyntax: 'css' })).toBe(text);
  });

  it('prints subPaths as they are when d would not read back to them', () => {
    const empty = pathDoc({
      subPaths: [
        { closed: false, vertices: [] },
      ] as unknown as CrystalAttrValue,
      stroke: [],
    });
    expect(agentLine(empty)).toContain('subPaths=');
  });
});
