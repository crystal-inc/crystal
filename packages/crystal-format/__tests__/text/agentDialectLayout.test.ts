import { describe, expect, it } from 'vitest';
import { documentEquals } from '../../src/model/document';
import type { CrystalDocument } from '../../src/model/types';
import { parse } from '../../src/text/parse';
import { print } from '../../src/text/print';

const fragment = { pageId: 'p', parentId: null };

function read(
  text: string,
  options: {
    mode?: 'strict' | 'lenient';
    sources?: readonly CrystalDocument[];
    parentId?: string | null;
  } = {},
) {
  return parse(text, {
    mode: options.mode ?? 'strict',
    dialect: 'agent',
    fragment: { pageId: 'p', parentId: options.parentId ?? null },
    ...(options.sources ? { sourceDocuments: options.sources } : {}),
  });
}

function v1(text: string): CrystalDocument {
  const result = parse(text, { mode: 'strict' });
  expect(result.diagnostics).toEqual([]);
  return result.doc;
}

const label = (layer: string, text: string) =>
  `{"layerPath":["${layer}"],"property":{"kind":"text-field","field":"content"},"value":{"kind":"value","value":"${text}"}}`;

const LIBRARY = `
  <Page id="lib" name="Components" role="library">
    <ComponentSet id="tag" name="Tag" x={0} y={0} w={80} h={30} defaultVariant="tag-v" axes={[]} propDefs={[{"id":"pShow","name":"showIcon","type":"boolean","defaultValue":true},{"id":"pTone","name":"tone","type":"text","defaultValue":"plain"}]}>
      <Variant id="tag-v" name="Tag" x={0} y={0} w={80} h={30} variant={{}}>
        <Text id="tag-label" name="Label" layer="label" x={0} y={0} w={60} h={30}>Tag</Text>
        <Text id="tag-hint" name="Hint" layer="hint" x={60} y={0} w={20} h={30}>?</Text>
      </Variant>
    </ComponentSet>
  </Page>`;

/** A row with every layout spelling the dialect adds, and a component the page uses. */
function card(): CrystalDocument {
  return v1(`<Crystal version="1" baseFontSize={16}>
  <Page id="p" name="Page">
    <Frame id="row" name="Row" x={40} y={40} w={400} h={60} layout="row" padding={[10,16,10,16]} gap={8} wrap={true} wrapGap={24} distribute="between">
      <Rect id="swatch" name="Swatch" x={16} y={10} w={120} h={40} sizeW="fill" />
      <Text id="caption" name="Caption" x={144} y={10} w={120} h={20} sizeW="fill" autoResize="auto-height">Hi</Text>
      <Frame id="inner" name="Inner" x={270} y={10} w={50} h={40} layout="column" sizeW="hug" sizeH="hug" />
      <Frame id="panel" name="Panel" x={330} y={10} w={60} h={40} layout="column" sizeW="fill" />
      <Frame id="fixed" name="Fixed" x={330} y={10} w={60} h={40} layout="column" wSizing="fixed" sizeW="fill" />
      <Rect id="badge" name="Badge" x={300} y={0} w={10} h={10} absolute={true} />
    </Frame>
    <Instance id="chip" x={500} y={0} w={80} h={30} of="tag-v" ofSet="tag" props={{"pShow":false}} overrides={[${label('label', 'macOS')}]} />
  </Page>${LIBRARY}
</Crystal>`);
}

describe('agent dialect: layout values', () => {
  it('reads CSS padding with 1 to 4 lengths, px optional', () => {
    const padding = (value: string) =>
      read(
        `<Frame id="f" x={0} y={0} w={1} h={1} layout="row" padding="${value}" />`,
      ).doc.nodes.get('f')?.attrs.padding;
    expect(padding('12')).toBe(12);
    expect(padding('8px')).toBe(8);
    expect(padding('10 16')).toEqual([10, 16, 10, 16]);
    expect(padding('1 2 3')).toEqual([1, 2, 3, 2]);
    expect(padding('1px 2 3 4')).toEqual([1, 2, 3, 4]);
    expect(padding('5 5 5 5')).toBe(5);
  });

  it('says what a refused CSS value expected and got', () => {
    const result = read(
      `<Frame id="f" x={0} y={0} w={1} h={1} layout="row" padding="10%" align="stretch" />`,
      { mode: 'lenient' },
    );
    expect(result.diagnostics).toEqual([
      expect.objectContaining({
        code: 'invalid-attr',
        attr: 'padding',
        expected: '1 to 4 lengths in px, as in CSS, e.g. "8 16"',
        got: '10%',
      }),
      expect.objectContaining({
        attr: 'align',
        got: 'stretch',
        message: expect.stringContaining(
          'set w="fill" or h="fill" on the children',
        ),
      }),
    ]);
    // Dropped, as v1 drops an invalid attribute: the layout keeps its default.
    expect(result.doc.nodes.get('f')?.attrs).toMatchObject({ padding: 10 });
  });

  it('reads gap as CSS row-gap column-gap, by direction', () => {
    const attrs = (layout: string, gap: string) =>
      read(
        `<Frame id="f" x={0} y={0} w={1} h={1} layout="${layout}" wrap={true} gap="${gap}" />`,
      ).doc.nodes.get('f')?.attrs;
    expect(attrs('row', '24 16')).toMatchObject({ gap: 16, wrapGap: 24 });
    expect(attrs('column', '24 16')).toMatchObject({ gap: 24, wrapGap: 16 });
    expect(attrs('row', '16px')).toMatchObject({ gap: 16 });
    expect(attrs('row', '16px')?.wrapGap).toBeUndefined();
    expect(
      read(`<Frame id="f" x={0} y={0} w={1} h={1} gap="8 8" />`, {
        mode: 'lenient',
      }).diagnostics[0],
    ).toMatchObject({ attr: 'gap', got: '8 8' });
  });

  it('reads justify-content words and flex aliases', () => {
    const attrs = (extra: string) =>
      read(
        `<Frame id="f" x={0} y={0} w={1} h={1} layout="row" ${extra} />`,
      ).doc.nodes.get('f')?.attrs;
    const between = attrs('justify="space-between"');
    expect(between).toMatchObject({ distribute: 'between' });
    expect(between?.justify).toBeUndefined();
    expect(attrs('justify="space-evenly"')).toMatchObject({
      distribute: 'evenly',
    });
    expect(attrs('justify="flex-end" align="flex-start"')).toMatchObject({
      justify: 'end',
      align: 'start',
    });
  });

  it('keeps v1 meaning: v1 refuses every CSS spelling the dialect adds', () => {
    const result = parse(
      `<Frame id="f" x={0} y={0} w="fill" h={1} layout="row" padding="10 16" justify="space-between" />`,
      { mode: 'lenient', fragment },
    );
    expect(result.diagnostics.map((d) => d.attr).sort()).toEqual([
      'justify',
      'padding',
      'w',
    ]);
  });
});

describe('agent dialect: sizes', () => {
  const row = (children: string) =>
    read(
      `<Frame id="row" x={0} y={0} w={400} h={60} layout="row">${children}</Frame>`,
    );

  it('lowers w="fill" to the item sizing only, as the inspector stores it, and wraps a text', () => {
    const doc = row(
      `<Rect id="r" w="fill" h={10} /><Frame id="f" w="fill" h={10} layout="column" /><Text id="t" w="fill" h={10}>Hi</Text>`,
    ).doc;
    expect(doc.nodes.get('r')?.attrs).toMatchObject({ sizeW: 'fill' });
    expect(doc.nodes.get('r')?.attrs.w).toBeUndefined();
    // The frame's own sizing stays as written: the inspector's Fill leaves it hugging.
    expect(doc.nodes.get('f')?.attrs).toMatchObject({ sizeW: 'fill' });
    expect(doc.nodes.get('f')?.attrs.wSizing).toBeUndefined();
    expect(doc.nodes.get('t')?.attrs).toMatchObject({
      sizeW: 'fill',
      autoResize: 'auto-height',
    });
  });

  it('lowers w="hug" to the item sizing in a layout and the container default on a frame', () => {
    const child = row(
      `<Frame id="f" w="hug" h="hug" layout="column" />`,
    ).doc.nodes.get('f')?.attrs;
    expect(child).toMatchObject({ sizeW: 'hug', sizeH: 'hug' });
    expect(child?.wSizing).toBeUndefined();
    const root = read(
      `<Frame id="f" x={0} y={0} w="hug" h={20} layout="row" />`,
    ).doc.nodes.get('f')?.attrs;
    expect(root?.sizeW).toBeUndefined();
    expect(root?.wSizing).toBeUndefined();
    expect(root?.w).toBeUndefined();
  });

  it('refuses another word and a keyword the sizing attributes contradict', () => {
    const result = read(
      `<Frame id="f" x={0} y={0} w="auto" h="hug" layout="row" hSizing="fixed" />`,
      { mode: 'lenient' },
    );
    expect(result.diagnostics).toEqual([
      expect.objectContaining({
        attr: 'w',
        expected: 'a number, "fill" or "hug"',
        got: 'auto',
      }),
      expect.objectContaining({
        attr: 'h',
        message: expect.stringContaining('hSizing="fixed" says otherwise'),
      }),
    ]);
  });

  it("takes a flow child's position and a hug or fill size from the node the writer read", () => {
    const source = card();
    const result = read(
      `<Rect id="swatch" name="Swatch" w="fill" h={40} /><Rect id="badge" name="Badge" w={10} h={10} absolute={true} />`,
      { sources: [source], parentId: 'row' },
    );
    expect(result.diagnostics).toEqual([]);
    expect(result.doc.nodes.get('swatch')?.attrs).toMatchObject({
      x: 16,
      y: 10,
      w: 120,
      sizeW: 'fill',
    });
    // An absolute child states its own position: left out, it means what v1 means.
    expect(result.doc.nodes.get('badge')?.attrs.x).toBeUndefined();
  });
  it('refuses a keyword the inspector does not offer there, saying why', () => {
    const refused = (text: string, parentId: string | null = 'row') =>
      read(text, { sources: [card()], parentId, mode: 'lenient' }).diagnostics;
    // Fill needs a place in a layout's flow; Hug needs content to hug.
    expect(
      refused(
        `<Rect id="badge" x={300} y={0} w="fill" h={10} absolute={true} />`,
      ),
    ).toEqual([
      expect.objectContaining({
        attr: 'w',
        got: 'fill',
        message: expect.stringContaining('absolute child'),
      }),
    ]);
    expect(
      refused(`<Rect id="r" x={0} y={0} w="fill" h={10} />`, null),
    ).toEqual([
      expect.objectContaining({
        attr: 'w',
        message: expect.stringContaining('fill needs a parent with a layout'),
      }),
    ]);
    // A wrapped row's lines size its items' height, as the inspector says.
    expect(refused(`<Rect id="swatch" w={120} h="fill" />`)).toEqual([
      expect.objectContaining({
        attr: 'h',
        message: expect.stringContaining('fill only along the wrap'),
      }),
    ]);
    expect(refused(`<Rect id="swatch" w="hug" h={40} />`)).toEqual([
      expect.objectContaining({
        attr: 'w',
        message: expect.stringContaining(
          'only a frame with a layout or a Text',
        ),
      }),
    ]);
  });

  it('sizes a Text through its auto-resize, as the inspector does', () => {
    const resize = (text: string) => {
      // `inner`: a column that does not wrap, so both axes can fill.
      const result = read(text, { parentId: 'inner', sources: [card()] });
      expect(result.diagnostics).toEqual([]);
      return result.doc.nodes.get('t')?.attrs.autoResize;
    };
    // The default `auto-both`, with Fill axes no longer hugging.
    expect(resize(`<Text id="t" w="fill">Hi</Text>`)).toBe('auto-height');
    expect(resize(`<Text id="t" h="fill">Hi</Text>`)).toBe('auto-width');
    expect(resize(`<Text id="t" w="fill" h="fill">Hi</Text>`)).toBe('fixed');
    expect(resize(`<Text id="t" w="hug" h="hug">Hi</Text>`)).toBeUndefined();
    expect(
      resize(`<Text id="t" w="hug" autoResize="auto-width">Hi</Text>`),
    ).toBe('auto-width');
    // A stated mode the keywords contradict is refused, not rewritten.
    const contradicted = read(
      `<Text id="t" w="fill" autoResize="auto-width">Hi</Text>`,
      { parentId: 'inner', sources: [card()], mode: 'lenient' },
    );
    expect(contradicted.diagnostics).toEqual([
      expect.objectContaining({
        attr: 'w',
        message: expect.stringContaining('autoResize="auto-width"'),
      }),
    ]);
  });

  it('keeps a former flow child where it was when its parent stops laying it out', () => {
    const sources = [card()];
    const off = read(
      `<Frame id="row" x={40} y={40} w={400} h={60}><Rect id="swatch" w={120} h={40} /><Rect id="badge" w={10} h={10} /></Frame>`,
      { sources },
    );
    expect(off.diagnostics).toEqual([]);
    // The flow child keeps its position; the absolute one states its own, so v1's 0, 0 stands.
    expect(off.doc.nodes.get('swatch')?.attrs).toMatchObject({ x: 16, y: 10 });
    expect(off.doc.nodes.get('badge')?.attrs.x).toBeUndefined();
    const absolute = read(
      `<Rect id="swatch" w={120} h={40} absolute={true} />`,
      {
        sources,
        parentId: 'row',
      },
    );
    expect(absolute.doc.nodes.get('swatch')?.attrs).toMatchObject({
      x: 16,
      y: 10,
    });
  });

  it('leaves a Token reference on gap and padding to v1', () => {
    const result = read(
      `<Frame id="f" x={0} y={0} w={1} h={1} layout="row" gap="{space.md}" padding="{space.md}" />`,
    );
    expect(result.diagnostics).toEqual([]);
    expect(result.doc.nodes.get('f')?.attrs.bind).toMatchObject({
      'layout:gap': { source: '{space.md}' },
      'layout:paddingTop': { source: '{space.md}' },
    });
  });

  it('takes a Token reference on w and h, beside the size keywords', () => {
    const { tokenSets } = v1(
      `<Crystal version="1"><Tokens id="base" name="Base">size.row: sizing = "56"</Tokens></Crystal>`,
    );
    const result = read(`<Rect id="r" w="fill" h="{size.row}" />`, {
      sources: [{ ...card(), tokenSets }],
      parentId: 'inner',
    });
    expect(result.diagnostics).toEqual([]);
    expect(result.doc.nodes.get('r')?.attrs).toMatchObject({
      sizeW: 'fill',
      h: 56,
      bind: { 'transform:height': { source: '{size.row}' } },
    });
    // Not a reference: still refused, with what w and h take.
    expect(
      read(`<Rect id="r" x={0} y={0} w={1} h="{size.row" />`, {
        mode: 'lenient',
      }).diagnostics,
    ).toEqual([expect.objectContaining({ attr: 'h', got: '{size.row' })]);
  });

  it('reads a bound size and position back with the binding and the value it had', () => {
    const doc = v1(`<Crystal version="1" baseFontSize={16}>
  <Page id="p" name="Page">
    <Frame id="row" name="Row" x={0} y={0} w={300} h={100} layout="row" gap={8} padding={8}>
      <Rect id="bar" name="Bar" x={8} y={12} w={40} h={56} bind={{"transform:height":{"source":"{size.row}"},"transform:y":{"source":"{space.top}"}}} />
    </Frame>
  </Page>
</Crystal>`);
    const shown = print(doc, { agentSyntax: 'css', inlineReferences: true });
    const line = /<Rect [^\n]*/.exec(shown)![0];
    // The layout decides x; y is the Token's, and left out it would lose its binding.
    expect(line).toBe(
      "<Rect id='bar' name='Bar' y='{space.top}' w={40} h='{size.row}' />",
    );
    const back = read(line, { sources: [doc], parentId: 'row' });
    expect(back.diagnostics).toEqual([]);
    expect(back.doc.nodes.get('bar')).toEqual(doc.nodes.get('bar'));
  });
});

describe('agent dialect: components', () => {
  it('reads tags as their markers, a lone variant as the default', () => {
    const doc = parse(
      `<Crystal version="1"><Page id="lib" name="C" role="library"><ComponentSet id="s" x={0} y={0} w={1} h={1}><Variant id="v" x={0} y={0} w={1} h={1} /></ComponentSet></Page></Crystal>`,
      { mode: 'strict', dialect: 'agent' },
    ).doc;
    expect(doc.nodes.get('s')?.attrs).toMatchObject({
      axes: [],
      defaultVariant: 'v',
    });
    expect(doc.nodes.get('v')?.attrs).toMatchObject({ variant: {} });
  });

  it('reads of= a set as its default variant and derives ofSet', () => {
    const sources = [card()];
    const set = read(`<Instance id="a" x={0} y={0} w={80} h={30} of="tag" />`, {
      sources,
    });
    expect(set.diagnostics).toEqual([]);
    expect(set.doc.nodes.get('a')?.attrs).toMatchObject({
      of: 'tag-v',
      ofSet: 'tag',
    });
    const variant = read(
      `<Instance id="a" x={0} y={0} w={80} h={30} of="tag-v" />`,
      { sources },
    );
    expect(variant.doc.nodes.get('a')?.attrs).toMatchObject({
      of: 'tag-v',
      ofSet: 'tag',
    });
  });

  it('reads properties and text layers as instance attributes', () => {
    const result = read(
      `<Instance id="a" x={0} y={0} w={80} h={30} of="tag" showIcon={false} pTone="loud" label="macOS" />`,
      { sources: [card()] },
    );
    expect(result.diagnostics).toEqual([]);
    expect(result.doc.nodes.get('a')?.attrs).toMatchObject({
      props: { pShow: false, pTone: 'loud' },
      overrides: [JSON.parse(label('label', 'macOS'))],
    });
  });

  it('replaces a written layer in place, as set merges it into the overrides it has', () => {
    const result = read(
      `<Instance id="a" x={0} y={0} w={80} h={30} of="tag-v" overrides={[${label('label', 'Old')},${label('hint', '!')}]} label="New" />`,
      { sources: [card()] },
    );
    expect(result.doc.nodes.get('a')?.attrs.overrides).toEqual([
      JSON.parse(label('label', 'New')),
      JSON.parse(label('hint', '!')),
    ]);
  });

  it('names what an instance accepts when an attribute resolves to nothing', () => {
    const result = read(
      `<Instance id="a" x={0} y={0} w={80} h={30} of="tag" title="x" showIcon="yes" />`,
      { sources: [card()], mode: 'lenient' },
    );
    expect(result.diagnostics).toEqual([
      expect.objectContaining({
        code: 'unknown-attr',
        attr: 'title',
        expected: 'showIcon | tone | label | hint',
      }),
      expect.objectContaining({
        code: 'invalid-attr',
        attr: 'showIcon',
        expected: '{true} or {false}',
      }),
    ]);
    expect(result.doc.nodes.get('a')?.attrs.props).toBeUndefined();
  });
});

describe('agent dialect: printing layout and components', () => {
  it('prints CSS values, size keywords and component attributes, and reads them back as the document', () => {
    const doc = card();
    const text = print(doc, { agentSyntax: 'css' });
    expect(text).toBe(
      [
        '<Crystal version="1" baseFontSize={16}>',
        "  <Page id='p' name='Page'>",
        "    <Frame id='row' name='Row' x={40} y={40} w='hug' h='hug' layout='row' justify='space-between' padding='10 16' gap='24 8' wrap={true}>",
        "      <Rect id='swatch' name='Swatch' w='fill' h={40} />",
        "      <Text id='caption' name='Caption' w='fill' h={20}>Hi</Text>",
        "      <Frame id='inner' name='Inner' w='hug' h='hug' layout='column' padding={10} gap={10} />",
        "      <Frame id='panel' name='Panel' w='fill' h={40} layout='column' padding={10} gap={10} />",
        "      <Frame id='fixed' name='Fixed' w='fill' h={40} layout='column' padding={10} gap={10} wSizing='fixed' />",
        "      <Rect id='badge' name='Badge' x={300} y={0} w={10} h={10} absolute={true} />",
        '    </Frame>',
        "    <Instance id='chip' x={500} y={0} w={80} h={30} of='tag-v' showIcon={false} label='macOS' />",
        '  </Page>',
        "  <Page id='lib' name='Components' role='library'>",
        `    <ComponentSet id='tag' name='Tag' x={0} y={0} w={80} h={30} propDefs={[{"defaultValue":true,"id":"pShow","name":"showIcon","type":"boolean"},{"defaultValue":"plain","id":"pTone","name":"tone","type":"text"}]}>`,
        "      <Variant id='tag-v' name='Tag' x={0} y={0} w={80} h={30}>",
        "        <Text id='tag-label' name='Label' x={0} y={0} w={60} h={30} layer='label'>Tag</Text>",
        "        <Text id='tag-hint' name='Hint' x={60} y={0} w={20} h={30} layer='hint'>?</Text>",
        '      </Variant>',
        '    </ComponentSet>',
        '  </Page>',
        '</Crystal>',
        '',
      ].join('\n'),
    );
    const back = parse(text, {
      mode: 'strict',
      dialect: 'agent',
      sourceDocuments: [doc],
    });
    expect(back.diagnostics).toEqual([]);
    expect(documentEquals(back.doc, doc)).toBe(true);
  });

  it('prints gap and padding on every layout frame, at their default 10 too', () => {
    const doc = v1(
      `<Crystal version="1"><Page id="p" name="P"><Frame id="f" x={0} y={0} w={10} h={10} layout="row" /></Page></Crystal>`,
    );
    expect(print(doc, { agentSyntax: 'css' })).toContain(
      'padding={10} gap={10}',
    );
  });

  it('keeps numbers where no layout recomputes them', () => {
    const doc = v1(
      `<Crystal version="1"><Page id="p" name="P"><Frame id="f" x={0} y={0} w={10} h={10}><Rect id="r" x={1} y={2} w={3} h={4} sizeW="fill" /></Frame></Page></Crystal>`,
    );
    expect(print(doc, { agentSyntax: 'css' })).toContain(
      "<Rect id='r' x={1} y={2} w={3} h={4} sizeW='fill' />",
    );
  });

  it('keeps an override in JSON where a label would not read back to the same array', () => {
    const doc = v1(`<Crystal version="1" baseFontSize={16}>
  <Page id="p" name="Page">
    <Instance id="chip" x={0} y={0} w={80} h={30} of="tag-v" ofSet="tag" overrides={[${label('label', 'A')},${label('hint', 'B')},${label('label', 'C')}]} />
  </Page>${LIBRARY}
</Crystal>`);
    const text = print(doc, { agentSyntax: 'css' });
    // Parsing replaces the first `label` entry with a written label= in place.
    expect(text).not.toMatch(/ (label|hint)='/);
    const back = parse(text, {
      mode: 'strict',
      dialect: 'agent',
    });
    expect(back.diagnostics).toEqual([]);
    expect(documentEquals(back.doc, doc)).toBe(true);
  });
});
