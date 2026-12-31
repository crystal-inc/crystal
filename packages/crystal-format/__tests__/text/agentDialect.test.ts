import { describe, expect, it } from 'vitest';
import { emptyDocument, withNode } from '../../src/model/document';
import type { CrystalDocument } from '../../src/model/types';
import { reconcileWithSource } from '../../src/text/agentDialect/reconcile';
import { parse } from '../../src/text/parse';
import { print } from '../../src/text/print';

const fragment = { pageId: 'p', parentId: null };

function read(text: string, mode: 'strict' | 'lenient' = 'strict') {
  return parse(text, { mode, dialect: 'agent', fragment });
}

function sample(): CrystalDocument {
  let doc: CrystalDocument = {
    ...emptyDocument(),
    pages: [{ id: 'p', name: "Kim's page" }],
  };
  doc = withNode(doc, {
    id: 'card',
    type: 'frame',
    pageId: 'p',
    parentId: null,
    attrs: { name: 'Frame', x: 0, y: 0, w: 320, h: 180, fill: [] },
    text: null,
  });
  doc = withNode(doc, {
    id: 'mark',
    type: 'path',
    pageId: 'p',
    parentId: 'card',
    attrs: { name: "Kim's mark", x: 8, y: 8, w: 24, h: 24, stroke: [] },
    text: null,
  });
  return doc;
}

describe('agent dialect: reading', () => {
  it("reads '…' values verbatim on nodes and text spans", () => {
    const result = read(
      `<Frame id='card' name='Café "A\\B"' x={0} y={0} w={10} h={10} />` +
        `<Text id='t' x={0} y={0} w={10} h={10}><span family='Inter'>Hi</span></Text>`,
    );
    expect(result.diagnostics).toEqual([]);
    expect(result.doc.nodes.get('card')?.attrs.name).toBe('Café "A\\B"');
    expect(JSON.stringify(result.doc.nodes.get('t')?.text)).toContain('Inter');
  });

  it("leaves '…' to v1 as it was: a bare literal, quotes included", () => {
    const text = `<Frame id="card" name='Card' x={0} y={0} w={10} h={10} />`;
    expect(
      parse(text, { mode: 'lenient', fragment }).doc.nodes.get('card')?.attrs
        .name,
    ).toBe("'Card'");
    expect(read(text).doc.nodes.get('card')?.attrs.name).toBe('Card');
  });

  it('reads fill="none" and stroke="none" as the empty paint list', () => {
    const result = read(
      `<Path id="mark" name="Mark" x={0} y={0} w={24} h={24} fill="none" stroke='none' />`,
    );
    expect(result.diagnostics).toEqual([]);
    expect(result.doc.nodes.get('mark')?.attrs).toMatchObject({
      fill: [],
      stroke: [],
    });
    const v1 = parse(
      `<Path id="mark" x={0} y={0} w={24} h={24} fill="none" />`,
      { mode: 'strict', fragment },
    );
    expect(v1.diagnostics.map((d) => d.attr)).toEqual(['fill']);
  });

  it('names an unnamed node after its type, as v1 does', () => {
    const text = `<Frame id="a" x={0} y={0} w={1} h={1} /><Instance id="i" x={0} y={0} w={1} h={1} of="v" ofSet="s" />`;
    const v1 = parse(text, { mode: 'strict', fragment });
    const agent = read(text);
    for (const id of ['a', 'i'])
      expect(agent.doc.nodes.get(id)?.attrs.name).toBe(
        v1.doc.nodes.get(id)?.attrs.name,
      );
  });

  it('says what a refused value expected and got', () => {
    const fill = read(
      `<Rect id="r" x={0} y={0} w={1} h={1} fill="nope" />`,
      'lenient',
    ).diagnostics.find((d) => d.attr === 'fill');
    expect(fill).toMatchObject({
      expected: expect.stringContaining('<color> | linear-gradient()'),
      got: 'nope',
      detail: 'layer 1',
    });
    const list = read(
      `<Rect id="r" x={0} y={0} w={1} h={1} fill={{}} />`,
      'lenient',
    ).diagnostics.find((d) => d.attr === 'fill');
    expect(list).toMatchObject({
      expected: '"#rrggbb", "#rrggbbaa" or [fill, …] or "none"',
    });
    const v1Stroke = parse(
      `<Rect id="r" x={0} y={0} w={1} h={1} stroke="nope" />`,
      { mode: 'lenient', fragment },
    ).diagnostics.find((d) => d.attr === 'stroke');
    expect(v1Stroke).toMatchObject({
      message: 'stroke: not a hex color: nope',
      expected: '"#rrggbb", "#rrggbbaa" or [stroke, …]',
      got: 'nope',
    });
    const quote = read(`<Rect id="r" x={0} y={0} w={1} h={1} name='Open`);
    expect(quote.diagnostics[0]).toMatchObject({
      attr: 'name',
      expected: "a closing '",
      got: "'Open",
    });
    expect(
      read(`<Rect id="r" x=oops y={0} w={1} h={1} />`).diagnostics[0],
    ).toMatchObject({ attr: 'x', expected: `"…", '…' or {…}`, got: 'oops' });
  });
});

describe('agent dialect: printing', () => {
  it('spells values in the dialect and leaves defaults out', () => {
    expect(print(sample(), { agentSyntax: 'css' })).toBe(
      [
        '<Crystal version="1" baseFontSize={16}>',
        `  <Page id='p' name="Kim's page">`,
        `    <Frame id='card' x={0} y={0} w={320} h={180} fill='none'>`,
        `      <Path id='mark' name="Kim's mark" x={8} y={8} w={24} h={24} stroke='none' />`,
        '    </Frame>',
        '  </Page>',
        '</Crystal>',
        '',
      ].join('\n'),
    );
  });

  it('leaves the canonical print untouched', () => {
    expect(print(sample())).toBe(
      [
        '<Crystal version="1" baseFontSize={16}>',
        `  <Page id="p" name="Kim's page">`,
        `    <Frame id="card" name="Frame" x={0} y={0} w={320} h={180} fill={[]}>`,
        `      <Path id="mark" name="Kim's mark" x={8} y={8} w={24} h={24} stroke={[]} />`,
        '    </Frame>',
        '  </Page>',
        '</Crystal>',
        '',
      ].join('\n'),
    );
  });
});

describe('reconcileWithSource', () => {
  // A stand-in for the representation-only differences later spellings lose.
  const sameRadius = {
    attr: 'radius',
    reconcile: (written: unknown, source: unknown) =>
      Array.isArray(written) &&
      typeof source === 'number' &&
      written.every((corner) => corner === source)
        ? source
        : undefined,
  };

  it('keeps the source value only for an unchanged echo of the same node type', () => {
    const source = { type: 'rect' as const, attrs: { radius: 8 } };
    expect(
      reconcileWithSource('rect', { radius: [8, 8, 8, 8] }, source, [
        sameRadius,
      ]),
    ).toEqual({ radius: 8 });
    expect(
      reconcileWithSource('rect', { radius: [8, 8, 0, 0] }, source, [
        sameRadius,
      ]),
    ).toEqual({ radius: [8, 8, 0, 0] });
    expect(
      reconcileWithSource('ellipse', { radius: [8, 8, 8, 8] }, source, [
        sameRadius,
      ]),
    ).toEqual({ radius: [8, 8, 8, 8] });
    expect(
      reconcileWithSource('rect', { radius: [8, 8, 8, 8] }, undefined, [
        sameRadius,
      ]),
    ).toEqual({ radius: [8, 8, 8, 8] });
  });
});

describe('agent dialect: attribute names of other tools on a Star', () => {
  const messages = (tag: string) =>
    read(`<${tag} x={0} y={0} w={8} h={8} />`, 'lenient').diagnostics.map(
      (d) => d.message,
    );

  it.each([
    ['pointCount={4}', 'sides'],
    ['points={4}', 'sides'],
    ['innerRadius={0.4}', 'innerRatio'],
    ['innerRadiusRatio={0.4}', 'innerRatio'],
  ])('names the attribute to write instead of %s', (written, wanted) => {
    expect(messages(`Star id="s" ${written}`)).toEqual([
      expect.stringContaining(`Use "${wanted}" on <Star>`),
    ]);
  });

  it('suggests nothing on another element', () => {
    expect(messages('Rect id="r" pointCount={4}').join()).not.toContain('Use ');
  });
});
