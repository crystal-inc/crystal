import { describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { MAX_NODE_NAME_LENGTH } from '@repo/engine/nodes';
import { componentsFromAttrs } from '../../src/model/attrs';
import { childrenOf, documentEquals } from '../../src/model/document';
import { parse } from '../../src/text/parse';
import { print } from '../../src/text/print';

const FULL = `<Crystal version="1" baseFontSize={16}>
  <Tokens id="core" name="Core">
    color.brand: color = "#5b6cff"
  </Tokens>
  <Themes>
    <ThemeGroup id="mode" name="Mode" active="light">
      <Theme id="light" name="Light" sets={{"core":"enabled"}} />
    </ThemeGroup>
  </Themes>
  <Page id="p1" name="Home">
    <Frame id="hero" name="Hero" x={0} y={0} w={1440} h={720} fill="#0b1020" layout="column" gap={24} padding={48}>
      <Text id="hero.title" name="Title" x={48} y={48} w={800} h={64}>
        Write <b>together</b>
      </Text>
      <Instance id="hero.cta" name="CTA" x={48} y={160} w={160} h={48} of="Button/Primary" ofSet="Button" />
    </Frame>
    {/* collapsed */}
    <Rect id="r" name="R" x={10} y={10} w={5} h={5} />
  </Page>
</Crystal>
`;

it('validates text attributes without preparing an editable body for each text node', () => {
  const xml = Array.from(
    { length: 64 },
    (_, i) =>
      `<Text id="text-${i}" autoResize="fixed">Hello <b>world</b></Text>`,
  ).join('\n');
  const options = {
    mode: 'lenient',
    fragment: { pageId: 'page', parentId: null },
  } as const;
  // A catalogue entry for initial Text defaults may be initialized once.
  parse('<Text id="warmup" />', options);
  const get = vi.spyOn(Y.Doc.prototype, 'get');
  try {
    const result = parse(xml, options);
    expect(result.diagnostics).toEqual([]);
    expect(result.doc.nodes.size).toBe(64);
    expect(get.mock.calls.filter(([key]) => key === 'text-doc')).toHaveLength(
      0,
    );
  } finally {
    get.mockRestore();
  }
});

it('orders nested JSON keys once and preserves the rounding of bare and braced node numbers', () => {
  const sort = vi.spyOn(Array.prototype, 'sort');
  try {
    const parsed = parse(
      '<Frame id="a" x=427413302102.62646 props={{"omega":2,"alpha":[427413302102.62646,1.234567],"middle":3}} />',
      { mode: 'lenient', fragment: { pageId: 'page', parentId: null } },
    );
    expect(parsed.diagnostics).toEqual([]);
    expect(parsed.doc.nodes.get('a')?.attrs).toMatchObject({
      x: 427413302102.6265,
      props: { alpha: [427413302102.6266, 1.2346], middle: 3, omega: 2 },
    });
    expect(
      sort.mock.contexts.filter(
        (keys) =>
          Array.isArray(keys) && keys.length === 3 && keys.includes('omega'),
      ),
    ).toHaveLength(1);
  } finally {
    sort.mockRestore();
  }
});

describe('parse (strict)', () => {
  it.each([
    { contour: { vertices: [{ x: 10 }] }, field: 'vertices[0].y' },
    { contour: { closed: null, vertices: [] }, field: 'subPaths[0].closed' },
    { contour: { vertices: null }, field: 'subPaths[0].vertices' },
    {
      contour: { vertices: [{ x: 0, y: 0, handleIn: 0 }] },
      field: 'vertices[0].handleIn',
    },
    {
      contour: { vertices: [{ x: 0, y: 0, handleOut: { x: 0 } }] },
      field: 'vertices[0].handleOut.y',
    },
    {
      contour: { vertices: [{ x: 0, y: 0, vertexType: null }] },
      field: 'vertices[0].vertexType',
    },
    {
      contour: { vertices: [{ x: 0, y: 0, vertexType: 'smooth' }] },
      field: 'vertices[0].vertexType',
    },
  ])(
    'reports invalid path data at $field before writing it',
    ({ contour, field }) => {
      const { ok, diagnostics } = parse(
        `<Path id="p" subPaths={${JSON.stringify([contour])}} />`,
        { mode: 'strict', fragment: { pageId: 'page', parentId: null } },
      );
      expect(ok).toBe(false);
      expect(diagnostics).toContainEqual(
        expect.objectContaining({
          code: 'invalid-attr',
          attr: 'subPaths',
          message: expect.stringContaining(field),
        }),
      );
    },
  );

  it('parses a full document into pages, tokens, themes and ordered nodes', () => {
    const { doc, diagnostics, ok } = parse(FULL, { mode: 'strict' });
    expect(diagnostics).toEqual([]);
    expect(ok).toBe(true);
    expect(doc.baseFontSize).toBe(16);
    expect(doc.pages).toEqual([{ id: 'p1', name: 'Home' }]);
    expect(doc.tokenSets).toEqual([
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
    ]);
    expect(doc.themeGroups).toEqual([
      {
        id: 'mode',
        name: 'Mode',
        activeThemeId: 'light',
        themes: [{ id: 'light', name: 'Light', sets: { core: 'enabled' } }],
      },
    ]);
    expect(childrenOf(doc, 'page:p1')).toEqual(['hero', 'r']);
    expect(childrenOf(doc, 'node:hero')).toEqual(['hero.title', 'hero.cta']);
    const hero = doc.nodes.get('hero')!;
    expect(hero).toMatchObject({
      type: 'frame',
      pageId: 'p1',
      parentId: null,
      attrs: {
        name: 'Hero',
        fill: '#0b1020',
        layout: 'column',
        gap: 24,
        padding: 48,
      },
    });
    expect(doc.nodes.get('hero.cta')).toMatchObject({
      type: 'frame',
      attrs: { of: 'Button/Primary', ofSet: 'Button' },
    });
    expect(doc.nodes.get('hero.title')?.text).toEqual({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          attrs: { textAlign: 'left', paragraphSpacing: 0, paragraphIndent: 0 },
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
    });
  });

  it('reports unknown tags, unknown attrs, invalid attrs and duplicate ids with positions', () => {
    const text = `<Crystal version="1"><Page id="p" name="P">
  <Blob id="b" name="B" x={0} y={0} w={1} h={1} />
  <Rect id="r" name="R" x={0} y={0} w={1} h={1} bogus={1} opacity="high" />
  <Rect id="r" name="R2" x={0} y={0} w={1} h={1} />
</Page></Crystal>`;
    const { diagnostics, ok } = parse(text, { mode: 'strict' });
    expect(ok).toBe(false);
    expect(diagnostics.map((d) => [d.code, d.line])).toEqual([
      ['unknown-tag', 2],
      ['unknown-attr', 3],
      ['invalid-attr', 3],
      ['duplicate-id', 4],
    ]);
    expect(diagnostics[2]).toMatchObject({ nodeId: 'r', attr: 'opacity' });
  });

  it('keeps interactive variant presentation metadata through printed source', () => {
    const source = FULL.replace(
      'ofSet="Button" />',
      'ofSet="Button" interactiveVariants={true} />',
    );
    const parsed = parse(source, { mode: 'strict' });
    expect(parsed.diagnostics).toEqual([]);
    const printed = print(parsed.doc);
    expect(printed).toContain('interactiveVariants={true}');
    const reparsed = parse(printed, { mode: 'strict' });
    expect(reparsed.diagnostics).toEqual([]);
    const instance = reparsed.doc.nodes.get('hero.cta')!;
    expect(
      componentsFromAttrs('frame', instance.attrs, null).components.instance,
    ).toEqual({
      componentSetId: 'Button',
      variantId: 'Button/Primary',
      interactiveVariants: true,
    });
  });

  it('reports token line errors with the line number', () => {
    const text = `<Crystal version="1"><Tokens id="c" name="C">\n  color.x = "#fff"\n</Tokens></Crystal>`;
    const { diagnostics } = parse(text, { mode: 'strict' });
    expect(diagnostics).toEqual([
      expect.objectContaining({ code: 'token', line: 2 }),
    ]);
  });
});

describe('legacy layer names', () => {
  it.each([
    { mode: 'lenient' },
    { mode: 'strict', dialect: 'agent' },
    { mode: 'lenient', dialect: 'agent' },
  ] as const)(
    'preserves a name over the compact write limit (%j)',
    (options) => {
      const name = 'n'.repeat(MAX_NODE_NAME_LENGTH + 1);
      const result = parse(`<Rect id="r" name="${name}" />`, {
        ...options,
        fragment: { pageId: 'p', parentId: null },
      });
      expect(result.diagnostics).toEqual([]);
      expect(result.doc.nodes.get('r')?.attrs.name).toBe(name);
    },
  );
});

describe('JSON paints', () => {
  it.each([
    { mode: 'strict' },
    { mode: 'lenient' },
    { mode: 'strict', dialect: 'agent' },
    { mode: 'lenient', dialect: 'agent' },
  ] as const)(
    'preserves extra fields on a solid fill and image stroke (%j)',
    (options) => {
      const fill = [
        {
          paint: {
            type: 'solid',
            color: { r: 0, g: 0, b: 0, a: 1 },
            stops: null,
          },
          opacity: 1,
          visible: true,
        },
      ];
      const stroke = [
        {
          paint: {
            type: 'image',
            imageHash: 'image',
            scaleMode: 'fit',
            stops: null,
          },
          opacity: 1,
          visible: true,
          weight: { kind: 'uniform', value: 1 },
          position: 'center',
        },
      ];
      const text = `<Rect id="r" fill={${JSON.stringify(fill)}} stroke={${JSON.stringify(stroke)}} />`;
      const result = parse(text, {
        ...options,
        fragment: { pageId: 'p', parentId: null },
      });

      expect(result.ok).toBe(true);
      expect(result.diagnostics).toEqual([]);
      expect(result.doc.nodes.get('r')?.attrs).toMatchObject({ fill, stroke });
    },
  );
});

describe('implied layout spacing', () => {
  // The workspace read states gap and padding on every layout frame; a text that leaves them
  // out means their defaults, so the parsed model must carry them too or a diff against the
  // read would see an edit nobody wrote.
  it.each(['strict', 'lenient'] as const)(
    'gives a layout frame without gap or padding their defaults (%s)',
    (mode) => {
      const { doc, ok } = parse(
        '<Frame id="a" x={0} y={0} w={10} h={10} layout="row" gap={4} />\n<Frame id="b" x={0} y={0} w={10} h={10} />',
        { mode, fragment: { pageId: 'p1', parentId: null } },
      );
      expect(ok).toBe(true);
      expect(doc.nodes.get('a')?.attrs).toMatchObject({ gap: 4, padding: 10 });
      expect(doc.nodes.get('b')?.attrs).not.toHaveProperty('gap');
      expect(doc.nodes.get('b')?.attrs).not.toHaveProperty('padding');
    },
  );
});

describe('parse (lenient)', () => {
  it('parses a fragment against an anchor', () => {
    const { doc, ok } = parse(
      '<Rect id="a" x={1} y={2} w={3} h={4} />\n<Rect id="b" x={1} y={2} w={3} h={4} />',
      {
        mode: 'lenient',
        fragment: { pageId: 'p1', parentId: 'hero' },
      },
    );
    expect(ok).toBe(true);
    expect(childrenOf(doc, 'node:hero')).toEqual(['a', 'b']);
    expect(doc.nodes.get('a')).toMatchObject({
      pageId: 'p1',
      parentId: 'hero',
      attrs: { name: 'Rectangle' },
    });
  });

  it('keeps everything before a truncated tail and reports it', () => {
    const { doc, diagnostics, ok } = parse(
      '<Rect id="a" x={1} y={2} w={3} h={4} />\n<Text id="t" x={4',
      {
        mode: 'lenient',
        fragment: { pageId: 'p', parentId: null },
      },
    );
    expect(ok).toBe(true);
    expect([...doc.nodes.keys()]).toEqual(['a']);
    expect(diagnostics.map((d) => d.code)).toContain('truncated');
  });

  it('lenient parse drops a program fill without programId with a diagnostic', () => {
    const { doc, diagnostics } = parse(
      '<Rect id="a" x={1} y={2} w={3} h={4} fill={[{"paint":{"type":"program","inputs":{}},"opacity":1,"visible":true}]} />',
      { mode: 'lenient', fragment: { pageId: 'p', parentId: null } },
    );
    expect(doc.nodes.get('a')?.attrs).not.toHaveProperty('fill');
    expect(diagnostics.map((d) => [d.code, d.attr])).toEqual([
      ['invalid-attr', 'fill'],
    ]);
  });

  it('generates missing ids, renames duplicates and drops invalid attributes', () => {
    const { doc, diagnostics } = parse(
      '<Rect x=1 y=2 w=3 h=4 opacity="high" /><Rect id="x" x={0} y={0} w={1} h={1} /><Rect id="x" x={0} y={0} w={1} h={1} />',
      {
        mode: 'lenient',
        fragment: { pageId: 'p', parentId: null },
      },
    );
    expect(doc.nodes.size).toBe(3);
    expect(new Set(doc.nodes.keys()).size).toBe(3);
    const first = [...doc.nodes.values()][0]!;
    expect(first.attrs).toEqual({ name: 'Rectangle', x: 1, y: 2, w: 3, h: 4 });
    expect(diagnostics.map((d) => d.code).sort()).toEqual([
      'duplicate-id',
      'invalid-attr',
      'missing-id',
    ]);
  });

  it('never throws on garbage', () => {
    expect(() =>
      parse('<<<>>> {/* unterminated <Rect', {
        mode: 'lenient',
        fragment: { pageId: 'p', parentId: null },
      }),
    ).not.toThrow();
  });
});

describe('parse (structure diagnostics)', () => {
  it('matches a closing tag by tag name, not just frame kind, and reports every frame it force-closes along the way', () => {
    const text = `<Crystal version="1"><Page id="p"><Frame id="f"><Rect id="r"></Frame><Rect id="s"/></Page></Crystal>`;
    const { doc, diagnostics, ok } = parse(text, { mode: 'strict' });
    expect(ok).toBe(false);
    // </Frame> must close the <Frame>, not the innermost open <Rect> it happens to sit
    // nearest to, so "s" lands as a page root, not a child of "f".
    expect(childrenOf(doc, 'page:p')).toEqual(['f', 's']);
    expect(diagnostics).toEqual([
      expect.objectContaining({
        code: 'structure',
        message: 'unclosed <Rect>',
        nodeId: 'r',
      }),
    ]);
  });

  it('never pops a fragment anchor: a stray closing tag inside a fragment is reported and ignored', () => {
    const { doc, diagnostics, ok } = parse(
      '</Frame><Rect id="a" x={1} y={2} w={3} h={4} />',
      {
        mode: 'lenient',
        fragment: { pageId: 'p1', parentId: 'hero' },
      },
    );
    expect(ok).toBe(true);
    expect(childrenOf(doc, 'node:hero')).toEqual(['a']);
    expect(diagnostics).toEqual([
      expect.objectContaining({
        code: 'structure',
        message: 'unexpected </Frame>',
      }),
    ]);
  });

  it("does not leak a rejected node's subtree into the document under a placeholder id", () => {
    const text = `<Crystal version="1"><Page id="p"><Frame id="a"></Frame><Frame id="a"><Rect id="c" x={0} y={0} w={1} h={1} /></Frame></Page></Crystal>`;
    const { doc, diagnostics, ok } = parse(text, { mode: 'strict' });
    expect(ok).toBe(false);
    expect(doc.nodes.has('c')).toBe(false);
    expect(
      [...doc.childOrder.keys()].some((key) =>
        key.startsWith('node:__rejected'),
      ),
    ).toBe(false);
    expect(diagnostics).toEqual([
      expect.objectContaining({ code: 'duplicate-id', nodeId: 'a' }),
      expect.objectContaining({
        code: 'structure',
        message: expect.stringContaining('<Rect>'),
      }),
    ]);
  });

  it('reports a misnested <Page> (not directly under <Crystal>) instead of silently accepting it', () => {
    const text = `<Frame id="f"><Page id="q"><Rect id="r"/></Page></Frame>`;
    const { diagnostics, ok } = parse(text, { mode: 'strict' });
    expect(ok).toBe(false);
    expect(
      diagnostics.some(
        (d) => d.code === 'structure' && d.message.includes('<Page>'),
      ),
    ).toBe(true);
  });

  it('an open node tag with no <Page> and no fragment never throws, and is reported rather than silently dropped', () => {
    const result = () =>
      parse('<Rect id="x" x={0} y={0} w={1} h={1}>', { mode: 'lenient' });
    expect(result).not.toThrow();
    const { doc, diagnostics, ok } = result();
    expect(doc.nodes.size).toBe(0);
    expect(ok).toBe(false);
    expect(diagnostics.some((d) => d.code === 'structure')).toBe(true);
  });
});

describe('lenient repair re-validates after dropping', () => {
  const wrap = (body: string) =>
    `<Crystal version="1" baseFontSize={16}>\n  <Page id="p1" name="Home">\n${body}\n  </Page>\n</Crystal>\n`;

  it('drops a bad companion or companions orphaned by an invalid primary', () => {
    const { doc, diagnostics } = parse(
      wrap(
        [
          '    <Frame id="f" x={0} y={0} w={100} h={100} layout="column" gap="big">',
          '      <Rect id="c" x={0} y={0} w={10} h={10} />',
          '    </Frame>',
          '    <Frame id="orphaned" x={0} y={0} w={100} h={100} layout="diagonal" gap={4} padding={8} />',
        ].join('\n'),
      ),
      { mode: 'lenient' },
    );
    expect(
      diagnostics.filter((d) => d.nodeId === 'f').map((d) => [d.code, d.attr]),
    ).toEqual([['invalid-attr', 'gap']]);
    expect(doc.nodes.get('f')?.attrs).toMatchObject({ layout: 'column' });
    // The dropped gap falls back to the layout default, which a layout frame states.
    expect(doc.nodes.get('f')?.attrs).toMatchObject({ gap: 10 });
    expect(childrenOf(doc, 'node:f')).toEqual(['c']);
    expect(
      diagnostics
        .filter((d) => d.nodeId === 'orphaned')
        .map((d) => d.attr)
        .sort(),
    ).toEqual(['gap', 'layout', 'padding']);
    expect(diagnostics).toHaveLength(4);
    const attrs = doc.nodes.get('orphaned')!.attrs;
    expect(attrs).not.toHaveProperty('layout');
    expect(attrs).not.toHaveProperty('gap');
    expect(attrs).not.toHaveProperty('padding');
  });

  const big = 'x'.repeat(200_000);
  const behaviorNode = (id: string, behavior: unknown) =>
    `    <Rect id="${id}" x={0} y={0} w={10} h={10} behavior={${JSON.stringify(behavior)}} />`;
  const line = (behavior: unknown) => wrap(behaviorNode('r', behavior));

  it('reports the location and cause of lost behavior entries on both surviving nodes', () => {
    const good = { id: 'ok', kind: 'hover', title: 'Lift', enabled: true };
    const source = wrap(
      [
        behaviorNode('r', [
          good,
          { id: 'boom', kind: 'explode', title: '', enabled: true },
          { id: 'huge', kind: 'load', title: '', enabled: true, js: big },
        ]),
        behaviorNode('all-bad', [
          {
            id: 'a',
            kind: 'hover',
            title: 'x',
            enabled: true,
            trigger: 'hover',
          },
          { id: 'b', kind: 'hover', title: 'y' },
        ]),
      ].join('\n'),
    );
    const { doc, diagnostics } = parse(source, { mode: 'lenient' });
    expect(doc.nodes.get('r')?.attrs.behavior).toEqual([good]);
    expect(doc.nodes.has('all-bad')).toBe(true);
    expect(doc.nodes.get('all-bad')!.attrs).not.toHaveProperty('behavior');
    expect(
      diagnostics.map((d) => [d.code, d.nodeId, d.attr, d.detail]),
    ).toEqual([
      ['invalid-attr', 'r', 'behavior', 'entry 1 "boom"'],
      ['invalid-attr', 'r', 'behavior', 'entry 2 "huge"'],
      ['invalid-attr', 'all-bad', 'behavior', 'entry 0 "a"'],
      ['invalid-attr', 'all-bad', 'behavior', 'entry 1 "b"'],
    ]);
    expect(
      diagnostics.slice(2).map((d) => [d.message, d.loss, d.partId]),
    ).toEqual([
      [expect.stringContaining('unknown key "trigger"'), 'part', 'a'],
      [expect.stringContaining('enabled must be true or false'), 'part', 'b'],
    ]);
  });
  it.each(['strict', 'lenient'] as const)(
    'normalizes behavior={[]} to no attribute (%s), matching fromWorkspace',
    (mode) => {
      const { doc, diagnostics } = parse(line([]), { mode });
      expect(diagnostics).toEqual([]);
      const r = doc.nodes.get('r')!;
      expect(r.attrs).not.toHaveProperty('behavior');
      expect(
        componentsFromAttrs(r.type, r.attrs, null).components.behavior,
      ).toBeUndefined();
      const again = parse(print(doc), { mode: 'strict' });
      expect(again.diagnostics).toEqual([]);
      expect(documentEquals(again.doc, doc)).toBe(true);
    },
  );
  it('generates a missing entry id', () => {
    const { doc, diagnostics } = parse(
      line([{ kind: 'press', title: 'Tap', enabled: true }]),
      { mode: 'lenient' },
    );
    const [entry] = doc.nodes.get('r')!.attrs.behavior as { id: string }[];
    expect(entry!.id).not.toBe('');
    expect(diagnostics.map((d) => d.detail)).toEqual(['entry 0']);
  });
  it('reports a non-array behavior as a lost value and keeps the node', () => {
    const { doc, diagnostics } = parse(line({ id: 'x' }), { mode: 'lenient' });
    expect(doc.nodes.get('r')?.attrs).not.toHaveProperty('behavior');
    expect(diagnostics.map((d) => [d.attr, d.detail, d.loss])).toEqual([
      ['behavior', undefined, 'value'],
    ]);
  });
  it('regenerates a duplicate entry id', () => {
    const e = { id: 'd', kind: 'hover', title: '', enabled: true };
    const ids = (
      parse(line([e, e]), { mode: 'lenient' }).doc.nodes.get('r')!.attrs
        .behavior as { id: string }[]
    ).map((x) => x.id);
    expect(ids[0]).toBe('d');
    expect(ids[1]).not.toBe('d');
  });
  it('still rejects a bad entry in strict mode', () => {
    expect(
      parse(line([{ id: 'boom', kind: 'explode', title: '', enabled: true }]), {
        mode: 'strict',
      }).ok,
    ).toBe(false);
  });
  it('keeps at most 32 behavior entries, reporting each dropped one', () => {
    const entries = Array.from({ length: 34 }, (_, i) => ({
      id: `e${i}`,
      kind: 'hover',
      title: '',
      enabled: true,
    }));
    const { doc, diagnostics } = parse(line(entries), { mode: 'lenient' });
    expect((doc.nodes.get('r')!.attrs.behavior as unknown[]).length).toBe(32);
    expect(diagnostics.map((d) => d.detail)).toEqual([
      'entry 32 "e32"',
      'entry 33 "e33"',
    ]);
  });
  const lift = {
    key: 'lift',
    label: 'Lift',
    type: 'number',
    value: 2,
    unit: 'px',
    min: 0,
    max: 16,
  };
  const easing = {
    key: 'easing',
    label: 'Easing',
    type: 'select',
    value: 'ease-out',
    options: ['ease-out', 'linear'],
  };
  const described = {
    id: 'p',
    kind: 'hover',
    title: 'Lift',
    enabled: true,
    description: 'Card lifts on hover',
    params: [lift, easing],
  };
  it('preserves description, params and declared node references in strict round trips', () => {
    const withRefs = {
      ...described,
      nodeRefs: { owner: 'scene', control0: 'next', variant0: 'initial' },
    };
    const source = wrap(
      [behaviorNode('r', [described]), behaviorNode('refs', [withRefs])].join(
        '\n',
      ),
    );
    const { doc, diagnostics } = parse(source, { mode: 'strict' });
    expect(diagnostics).toEqual([]);
    expect(doc.nodes.get('r')!.attrs.behavior).toEqual([described]);
    expect(doc.nodes.get('refs')!.attrs.behavior).toEqual([withRefs]);
    const printed = print(doc);
    expect(printed).toContain('"description":"Card lifts on hover"');
    const again = parse(printed, { mode: 'strict' });
    expect(again.diagnostics).toEqual([]);
    expect(documentEquals(again.doc, doc)).toBe(true);
    expect(print(again.doc)).toBe(printed);
  });

  it('drops each invalid param and an invalid description on its own in lenient mode, keeping the entry', () => {
    const entry = {
      ...described,
      description: '   ',
      params: [
        lift,
        { ...lift, key: 'Bad' },
        { ...easing, value: 'nope' },
        { ...lift, key: 'big', value: 99 },
      ],
    };
    const { doc, diagnostics } = parse(line([entry]), { mode: 'lenient' });
    const [kept] = doc.nodes.get('r')!.attrs.behavior as unknown as {
      description?: string;
      params: unknown[];
    }[];
    expect(kept!.description).toBeUndefined();
    expect(kept!.params).toEqual([lift, { ...lift, key: 'big', value: 16 }]);
    expect(diagnostics.map((d) => [d.attr, d.detail])).toEqual([
      ['behavior', 'entry 0 "p"'],
      ['behavior', 'entry 0 "p"'],
      ['behavior', 'entry 0 "p"'],
      ['behavior', 'entry 0 "p"'],
    ]);
    expect(diagnostics.map((d) => d.message).join('\n')).toMatch(
      /param 1 "Bad" dropped[^]*param 2 "easing" dropped[^]*clamped/,
    );
  });
  it('rejects a param the validator would repair in strict mode', () => {
    expect(
      parse(line([{ ...described, params: [{ ...lift, value: 99 }] }]), {
        mode: 'strict',
      }).ok,
    ).toBe(false);
    expect(
      parse(line([{ ...described, params: [{ ...lift, key: 'Bad' }] }]), {
        mode: 'strict',
      }).ok,
    ).toBe(false);
  });
  it('removes an all-invalid behavior list with one diagnostic per entry', () => {
    const { doc, diagnostics } = parse(
      line([{ id: 'a', kind: 'explode', title: '', enabled: true }]),
      { mode: 'lenient' },
    );
    expect(doc.nodes.get('r')?.attrs).not.toHaveProperty('behavior');
    expect(diagnostics.map((d) => [d.attr, d.detail])).toEqual([
      ['behavior', 'entry 0 "a"'],
    ]);
  });
});

describe('parse scales linearly', () => {
  it('parses a flat 10 000-node page well under the quadratic cost (measured ~50 ms here; ~2.6 s before)', () => {
    let body = '';
    for (let i = 0; i < 10_000; i += 1)
      body += `    <Rect id="r${i}" x={${i}} y={0} w={10} h={10} />\n`;
    const text = `<Crystal version="1" baseFontSize={16}>\n  <Page id="p" name="P">\n${body}  </Page>\n</Crystal>\n`;
    let best = Number.POSITIVE_INFINITY;
    for (let run = 0; run < 3; run += 1) {
      const started = performance.now();
      const { doc, diagnostics } = parse(text, { mode: 'strict' });
      best = Math.min(best, performance.now() - started);
      expect(diagnostics).toEqual([]);
      expect(childrenOf(doc, 'page:p')).toHaveLength(10_000);
    }
    expect(best).toBeLessThan(500);
  });
});
