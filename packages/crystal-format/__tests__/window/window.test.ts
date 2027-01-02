import { describe, expect, it } from 'vitest';
import { emptyDocument, withNode } from '../../src/model/document';
import type { CrystalDocument, CrystalNode } from '../../src/model/types';
import { parse } from '../../src/text/parse';
import { readWindow } from '../../src/window/window';

const node = (
  id: string,
  pageId: string,
  parentId: string | null,
  x: number,
  y: number,
  extra: Record<string, unknown> = {},
): CrystalNode => ({
  id,
  type:
    id.startsWith('f') || id.startsWith('set') || id.startsWith('v')
      ? 'frame'
      : 'rect',
  pageId,
  parentId,
  attrs: { name: id, x, y, w: 10, h: 10, ...extra },
  text: null,
});

function build(): CrystalDocument {
  let doc: CrystalDocument = {
    ...emptyDocument(),
    pages: [
      { id: 'p1', name: 'Home' },
      { id: 'lib', name: 'Library' },
    ],
    tokenSets: [
      {
        id: 'core',
        name: 'Core',
        status: 'enabled',
        tokens: [
          {
            path: 'c',
            type: 'color',
            value: { type: 'color', source: '#000' },
          },
        ],
      },
    ],
  };
  doc = withNode(doc, node('f1', 'p1', null, 0, 0));
  doc = withNode(doc, node('near', 'p1', 'f1', 12, 0));
  doc = withNode(doc, node('mid', 'p1', 'f1', 100, 0));
  doc = withNode(doc, node('far', 'p1', 'f1', 1000, 0));
  doc = withNode(doc, node('focus', 'p1', 'f1', 0, 0));
  doc = withNode(
    doc,
    node('inst', 'p1', 'focus', 0, 0, { of: 'v1', ofSet: 'set1' }),
  );
  doc = withNode(doc, node('f2', 'p1', null, 5000, 5000));
  doc = withNode(doc, node('f2child', 'p1', 'f2', 0, 0));
  doc = withNode(
    doc,
    node('set1', 'lib', null, 0, 0, { axes: [], defaultVariant: 'v1' }),
  );
  doc = withNode(doc, node('v1', 'lib', 'set1', 0, 0, { variant: {} }));
  doc = withNode(doc, node('other', 'lib', null, 0, 0));
  return doc;
}

describe('readWindow', () => {
  it.each([50, 900])(
    'stops reading an optional subtree once its expansion cannot fit %i characters',
    (maxChars) => {
      let doc: CrystalDocument = {
        ...emptyDocument(),
        pages: [{ id: 'p', name: 'Page' }],
      };
      doc = withNode(
        doc,
        node('focus', 'p', null, 0, 0, { name: 'x'.repeat(500) }),
      );
      doc = withNode(doc, node('frame', 'p', null, 100, 0));
      doc = withNode(
        doc,
        node('large', 'p', 'frame', 0, 0, { name: 'y'.repeat(1000) }),
      );
      let bodyReads = 0;
      doc = withNode(doc, {
        ...node('hidden', 'p', 'frame', 0, 0),
        type: 'text',
        get text() {
          bodyReads++;
          return null;
        },
      });
      const result = readWindow(doc, {
        pageId: 'p',
        focusIds: ['focus'],
        maxChars,
      });
      expect(result.includedIds).toEqual(new Set(['focus']));
      expect(result.collapsedIds).toEqual(new Set(['frame']));
      expect(bodyReads).toBe(0);
    },
  );

  it('prints the focus page first, expanding dependencies that fit its budget', () => {
    // Measured: with only focus + its ancestor 'f1' + the referenced set expanded (everything
    // else on both pages collapsed to one line), `window`'s own baseline render, the `used`
    // total the growth loop starts from, is 967 chars. 'near', 'mid' and 'far' are plain rects
    // with no children, so their TRUE marginal cost is 0 (a childless node prints identically
    // whether or not it's "expanded": `print`/`printSubtree` only consult `collapse` for a node
    // that HAS children), and all three are admitted as soon as the budget covers the baseline
    // (967) at all. 'f2' (the only sibling with a child, 'f2child') has a real, non-zero
    // marginal cost of 63 and needs 1030 to be admitted. 1000 sits in between: it clears the
    // baseline so 'near'/'mid'/'far' are admitted, but stays below 1030 so 'f2', and therefore
    // 'f2child', never appears.
    const doc = {
      ...build(),
      pages: [
        { id: 'lib', name: 'Library' },
        { id: 'p1', name: 'Home' },
      ],
    };
    const { text, includedIds, collapsedIds } = readWindow(doc, {
      pageId: 'p1',
      focusIds: ['focus'],
      maxChars: 1000,
    });
    const p1Index = text.indexOf('<Page id="p1"');
    const libIndex = text.indexOf('<Page id="lib"');
    expect(p1Index).toBeGreaterThanOrEqual(0);
    expect(libIndex).toBeGreaterThanOrEqual(0);
    expect(p1Index).toBeLessThan(libIndex);
    expect(text).toContain('<Tokens id="core"');
    expect(includedIds.has('focus')).toBe(true);
    expect(includedIds.has('inst')).toBe(true);
    expect(includedIds.has('near')).toBe(true);
    expect(collapsedIds.has('f2')).toBe(true);
    expect(text).not.toContain('f2child');
    expect(text).toContain('<Page id="lib"');
    expect(includedIds.has('set1')).toBe(true);
    expect(collapsedIds.has('other')).toBe(true);
    const parsed = parse(text, { mode: 'lenient' });
    expect(parsed.ok).toBe(true);
    expect(parsed.doc.nodes.has('v1')).toBe(true);
  });

  it('a tighter budget drops the farthest siblings first and never the focus', () => {
    // Measured: with a 100_000 char budget every candidate fits, including 'f2' (a root-level
    // sibling of the focus's ancestor 'f1', at distance ~7057) along with its child 'f2child',
    // so the fully-expanded text.length is 1030.
    const doc = build();
    const wide = readWindow(doc, {
      pageId: 'p1',
      focusIds: ['focus'],
      maxChars: 100_000,
    });
    expect(wide.includedIds.has('far')).toBe(true);
    // Measured: at a 700 char budget the mandatory part alone (focus + ancestors + the
    // referenced set) already renders to 967 chars, the baseline `used` total, so no
    // candidate is ever evaluated as affordable: not 'far', and not even a zero-cost leaf
    // like 'near' or 'mid' (their marginal cost is 0, but `used(967) + 0 <= 700` is still
    // false). Only the mandatory nodes are included.
    const tight = readWindow(doc, {
      pageId: 'p1',
      focusIds: ['focus'],
      maxChars: 700,
    });
    expect(tight.includedIds.has('focus')).toBe(true);
    expect(tight.includedIds.has('far')).toBe(false);
    expect(tight.text.length).toBeLessThanOrEqual(wide.text.length);
  });

  it('with no focus, prints the page as a map of collapsed roots', () => {
    const { includedIds, collapsedIds } = readWindow(build(), {
      pageId: 'p1',
      focusIds: [],
      maxChars: 10_000,
    });
    expect(includedIds.size).toBe(0);
    expect(collapsedIds).toEqual(new Set(['f1', 'f2']));
  });

  it('rejects a candidate wholesale when the component set it references is too costly, orphaning nothing', () => {
    // Regression for the reviewed Critical bug: reverting a rejected candidate used to leave
    // ids pulled in by `expandReferencedSets()` in `includedIds` while they were absent from
    // `text` (42 orphaned component-set ids were observed at maxChars: 500 against the
    // original fixture). The redesigned growth loop computes a candidate's full marginal cost
    // (its own subtree PLUS any newly referenced component set(s) and page overhead) before
    // ever touching `expanded`, so a rejected candidate never mutates state in the first place;
    // there is nothing to revert and nothing can be orphaned.
    let doc: CrystalDocument = {
      ...emptyDocument(),
      pages: [
        { id: 'home', name: 'Home' },
        { id: 'components', name: 'Components' },
      ],
    };
    const frame = (
      id: string,
      pageId: string,
      parentId: string | null,
      x: number,
      y: number,
      extra: Record<string, unknown> = {},
    ): CrystalNode => ({
      id,
      type: 'frame',
      pageId,
      parentId,
      attrs: { name: id, x, y, w: 10, h: 10, ...extra },
      text: null,
    });
    doc = withNode(doc, frame('root', 'home', null, 0, 0));
    doc = withNode(doc, node('focus', 'home', 'root', 0, 0));
    doc = withNode(doc, frame('big', 'home', 'root', 20, 0));
    doc = withNode(
      doc,
      frame('inst2', 'home', 'big', 0, 0, { of: 'variantX', ofSet: 'bigSet' }),
    );
    doc = withNode(
      doc,
      frame('bigSet', 'components', null, 0, 0, {
        axes: [],
        defaultVariant: 'variantX',
      }),
    );
    doc = withNode(
      doc,
      frame('variantX', 'components', 'bigSet', 0, 0, { variant: {} }),
    );
    // "several descendants" under the set: several hundred chars once fully expanded.
    doc = withNode(doc, node('p1', 'components', 'variantX', 0, 0));
    doc = withNode(doc, node('p2', 'components', 'variantX', 10, 0));
    doc = withNode(doc, node('p3', 'components', 'variantX', 20, 0));
    doc = withNode(doc, node('p4', 'components', 'variantX', 30, 0));

    // Measured: the mandatory baseline (focus + 'root', 'home' page only) is 311 chars. 'big'
    // alone (its own frame plus the childless instance marker 'inst2') costs 95 more (a
    // budget of 500 would happily afford that) but 'big' also newly references 'bigSet' on
    // the 'components' page, whose full subtree costs 476 more, plus the page-wrapper
    // allowance for bringing 'components' in for the first time. The true combined marginal
    // cost (~619) is evaluated as ONE number before anything is admitted, so at maxChars: 500,
    // the exact budget from the review's probe, 'big' is rejected in full.
    const result = readWindow(doc, {
      pageId: 'home',
      focusIds: ['focus'],
      maxChars: 500,
    });

    for (const id of result.includedIds) {
      expect(result.text).toContain(`id="${id}"`);
    }
    expect(result.includedIds.has('big')).toBe(false);
    expect(result.includedIds.has('inst2')).toBe(false);
    expect(result.includedIds.has('bigSet')).toBe(false);
    expect(result.includedIds.has('variantX')).toBe(false);
    expect(result.includedIds.has('p1')).toBe(false);
    expect(result.text).not.toContain('<Page id="components"');
  });

  it('a zero-cost leaf is always included once the budget covers the baseline; a large near sibling that does not fit is skipped in favor of a small farther one', () => {
    let doc: CrystalDocument = {
      ...emptyDocument(),
      pages: [{ id: 'p1', name: 'Home' }],
    };
    const frame = (
      id: string,
      pageId: string,
      parentId: string | null,
      x: number,
      y: number,
    ): CrystalNode => ({
      id,
      type: 'frame',
      pageId,
      parentId,
      attrs: { name: id, x, y, w: 10, h: 10 },
      text: null,
    });
    doc = withNode(doc, frame('root', 'p1', null, 0, 0));
    doc = withNode(doc, node('focus', 'p1', 'root', 0, 0));
    doc = withNode(doc, node('leafA', 'p1', 'root', 12, 0)); // childless: zero marginal cost
    doc = withNode(doc, node('leafB', 'p1', 'root', 24, 0)); // childless: zero marginal cost
    doc = withNode(doc, frame('bigNear', 'p1', 'root', 40, 0)); // nearest candidate after the leaves, but large
    for (const id of ['bn1', 'bn2', 'bn3', 'bn4', 'bn5'])
      doc = withNode(doc, node(id, 'p1', 'bigNear', 0, 0));
    doc = withNode(doc, frame('smallFar', 'p1', 'root', 5000, 0)); // farthest candidate, but small
    doc = withNode(doc, node('sf1', 'p1', 'smallFar', 0, 0));

    // Measured: 'focus' is typed 'frame' by the shared `node()` helper (its id starts with
    // 'f'), so the baseline (focus + ancestor 'root', everything else collapsed) is 543
    // chars; already counting 'leafA'/'leafB' at their (identical, collapsed-or-not) length,
    // since a childless node's marginal cost is 0. At exactly maxChars: 543, both leaves are
    // admitted (0 marginal cost never needs headroom) while 'bigNear' (marginal 310) and
    // 'smallFar' (marginal 58) are both still unaffordable.
    const atBaseline = readWindow(doc, {
      pageId: 'p1',
      focusIds: ['focus'],
      maxChars: 543,
    });
    expect(atBaseline.includedIds.has('leafA')).toBe(true);
    expect(atBaseline.includedIds.has('leafB')).toBe(true);
    expect(atBaseline.includedIds.has('bigNear')).toBe(false);
    expect(atBaseline.includedIds.has('smallFar')).toBe(false);

    // Measured: at maxChars: 601 (543 + 58 (smallFar's marginal cost), exactly) 'bigNear' is
    // tried first (nearest) and rejected (543 + 310 = 853 > 601), and the OLD `break`-on-first-
    // miss loop would have stopped right there. The fixed loop `continue`s past it and reaches
    // 'smallFar' next, admitting it because 543 + 58 = 601 fits.
    const tighter = readWindow(doc, {
      pageId: 'p1',
      focusIds: ['focus'],
      maxChars: 601,
    });
    expect(tighter.includedIds.has('leafA')).toBe(true);
    expect(tighter.includedIds.has('leafB')).toBe(true);
    expect(tighter.includedIds.has('bigNear')).toBe(false);
    expect(tighter.includedIds.has('smallFar')).toBe(true);
  });

  describe('a component set nested inside a collapsed Section', () => {
    const section = (
      id: string,
      pageId: string,
      parentId: string | null,
    ): CrystalNode => ({
      id,
      type: 'section',
      pageId,
      parentId,
      attrs: { name: id, x: 0, y: 0, w: 500, h: 500 },
      text: null,
    });
    const frame = (
      id: string,
      pageId: string,
      parentId: string | null,
      extra: Record<string, unknown> = {},
    ): CrystalNode => ({
      id,
      type: 'frame',
      pageId,
      parentId,
      attrs: { name: id, x: 0, y: 0, w: 10, h: 10, ...extra },
      text: null,
    });
    function nested(focusIsInstance: boolean): CrystalDocument {
      let doc: CrystalDocument = {
        ...emptyDocument(),
        pages: [
          { id: 'home', name: 'Home' },
          { id: 'lib', name: 'Library' },
        ],
      };
      doc = withNode(doc, frame('root', 'home', null));
      doc = withNode(
        doc,
        focusIsInstance
          ? frame('focus', 'home', 'root', { of: 'btnV', ofSet: 'btnSet' })
          : frame('focus', 'home', 'root'),
      );
      doc = withNode(doc, frame('sib', 'home', 'root'));
      doc = withNode(
        doc,
        frame('sibInst', 'home', 'sib', { of: 'btnV', ofSet: 'btnSet' }),
      );
      doc = withNode(doc, section('buttons', 'lib', null));
      doc = withNode(
        doc,
        frame('btnSet', 'lib', 'buttons', { axes: [], defaultVariant: 'btnV' }),
      );
      doc = withNode(doc, frame('btnV', 'lib', 'btnSet', { variant: {} }));
      doc = withNode(doc, frame('unrelated', 'lib', 'buttons'));
      doc = withNode(doc, frame('unrelatedChild', 'lib', 'unrelated'));
      return doc;
    }

    it('prints the set (and the Section holding it) when the focus references it', () => {
      const result = readWindow(nested(true), {
        pageId: 'home',
        focusIds: ['focus'],
        maxChars: 10,
      });
      for (const id of result.includedIds)
        expect(result.text).toContain(`id="${id}"`);
      expect(result.includedIds.has('btnSet')).toBe(true);
      expect(result.includedIds.has('buttons')).toBe(true);
      expect(result.text).toContain('<ComponentSet id="btnSet"');
      expect(result.text).toContain('<Variant id="btnV"');
      expect(result.collapsedIds.has('unrelated')).toBe(true);
      expect(result.text).not.toContain('unrelatedChild');
    });

    it('charges a candidate for the set AND its ancestors, admitting it only when that fits', () => {
      const doc = nested(false);
      const wide = readWindow(doc, {
        pageId: 'home',
        focusIds: ['focus'],
        maxChars: 100_000,
      });
      expect(wide.includedIds.has('sib')).toBe(true);
      expect(wide.includedIds.has('btnSet')).toBe(true);
      for (const id of wide.includedIds)
        expect(wide.text).toContain(`id="${id}"`);
      // The admission arithmetic is exact: the text it predicts is the text it prints.
      expect(wide.text.length).toBeLessThanOrEqual(100_000);
      const exact = readWindow(doc, {
        pageId: 'home',
        focusIds: ['focus'],
        maxChars: wide.text.length,
      });
      expect(exact.includedIds.has('btnSet')).toBe(true);
      const short = readWindow(doc, {
        pageId: 'home',
        focusIds: ['focus'],
        maxChars: wide.text.length - 1,
      });
      expect(short.includedIds.has('sib')).toBe(false);
      expect(short.includedIds.has('btnSet')).toBe(false);
      for (const id of short.includedIds)
        expect(short.text).toContain(`id="${id}"`);
    });
  });

  describe('programs used by collapsed lines', () => {
    const big = {
      id: 'big',
      name: 'Big',
      role: 'fill' as const,
      source: `half4 main(float2 p) { ${'p.x += 1.0; '.repeat(400)}return half4(1); }`,
      inputs: [],
    };
    const programFill = [
      {
        paint: { type: 'program', programId: 'big', inputs: {} },
        opacity: 1,
        visible: true,
      },
    ];
    const frame = (
      id: string,
      pageId: string,
      parentId: string | null,
      extra: Record<string, unknown> = {},
    ): CrystalNode => ({
      id,
      type: 'frame',
      pageId,
      parentId,
      attrs: { name: id, x: 0, y: 0, w: 10, h: 10, ...extra },
      text: null,
    });
    function doc(withDefinition: boolean): CrystalDocument {
      let d: CrystalDocument = {
        ...emptyDocument(),
        pages: [
          { id: 'home', name: 'Home' },
          { id: 'lib', name: 'Library' },
        ],
        programs: new Map(withDefinition ? [['big', big]] : []),
      };
      d = withNode(d, frame('root', 'home', null));
      d = withNode(d, frame('focus', 'home', 'root'));
      d = withNode(d, frame('sib', 'home', 'root'));
      d = withNode(
        d,
        frame('sibInst', 'home', 'sib', { of: 'btnV', ofSet: 'btnSet' }),
      );
      d = withNode(d, {
        id: 'buttons',
        type: 'section',
        pageId: 'lib',
        parentId: null,
        attrs: { name: 'buttons', x: 0, y: 0, w: 500, h: 500 },
        text: null,
      });
      d = withNode(
        d,
        frame('btnSet', 'lib', 'buttons', { axes: [], defaultVariant: 'btnV' }),
      );
      d = withNode(d, frame('btnV', 'lib', 'btnSet', { variant: {} }));
      // A collapsed line the set's ancestor expansion prints, using a large program.
      d = withNode(
        d,
        frame('unrelated', 'lib', 'buttons', { fill: programFill }),
      );
      d = withNode(d, frame('unrelatedChild', 'lib', 'unrelated'));
      return d;
    }

    it('charges the programs of collapsed lines an admission prints', () => {
      const withoutDefinition = readWindow(doc(false), {
        pageId: 'home',
        focusIds: ['focus'],
        maxChars: 100_000,
      });
      expect(withoutDefinition.includedIds.has('sib')).toBe(true);
      const budget = withoutDefinition.text.length;
      const result = readWindow(doc(true), {
        pageId: 'home',
        focusIds: ['focus'],
        maxChars: budget,
      });
      expect(result.text.length).toBeLessThanOrEqual(budget);
      expect(result.includedIds.has('sib')).toBe(false);
      const wide = readWindow(doc(true), {
        pageId: 'home',
        focusIds: ['focus'],
        maxChars: 100_000,
      });
      expect(wide.includedIds.has('sib')).toBe(true);
      expect(wide.text).toContain('<Program id="big"');
      // Exact admission arithmetic: the predicted text is the printed text.
      expect(
        readWindow(doc(true), {
          pageId: 'home',
          focusIds: ['focus'],
          maxChars: wide.text.length,
        }).includedIds.has('sib'),
      ).toBe(true);
    });
  });

  describe('behavior on collapsed lines', () => {
    const code = {
      id: 'e',
      kind: 'load',
      title: 'Fade',
      enabled: true,
      js: '(el)=>{el.animate([{opacity:0},{opacity:1}],300)}',
      description: 'Fades the card in',
      params: [
        {
          key: 'duration',
          label: 'Duration',
          type: 'number',
          value: 300,
          unit: 'ms',
        },
      ],
    };

    it('summarizes behavior on collapsed nodes and never prints their code', () => {
      let doc = build();
      doc = withNode(
        doc,
        node('f2', 'p1', null, 5000, 5000, {
          behavior: [code, { ...code, id: 'e2' }],
        }),
      );
      doc = withNode(
        doc,
        node('far', 'p1', 'f1', 1000, 0, { behavior: [code] }),
      );
      const { text, collapsedIds } = readWindow(doc, {
        pageId: 'p1',
        focusIds: ['focus'],
        maxChars: 1000,
      });
      expect(collapsedIds.has('f2')).toBe(true);
      const f2Line = text.split('\n').find((l) => l.includes('id="f2"'))!;
      expect(f2Line).toContain('behaviors="2"');
      expect(text).not.toContain('el.animate');
      expect(f2Line).not.toContain('Fades the card in');
      expect(f2Line).not.toContain('duration');
      const parsed = parse(text, { mode: 'strict' });
      expect(parsed.diagnostics).toEqual([]);
      expect(parsed.doc.nodes.get('f2')?.attrs).not.toHaveProperty('behaviors');
      expect(parsed.doc.nodes.get('f2')?.attrs).not.toHaveProperty('behavior');
    });

    it('prints the full behavior array on included nodes', () => {
      const doc = withNode(
        build(),
        node('focus', 'p1', 'f1', 0, 0, { behavior: [code] }),
      );
      expect(
        readWindow(doc, {
          pageId: 'p1',
          focusIds: ['focus'],
          maxChars: 100_000,
        }).text,
      ).toContain('el.animate');
    });

    it('accepts behaviors in lenient parse without a diagnostic', () => {
      const { diagnostics } = parse(
        '<Crystal version="1" baseFontSize={16}>\n  <Page id="p" name="P">\n    <Rect id="r" x={0} y={0} w={1} h={1} behaviors="3" />\n  </Page>\n</Crystal>\n',
        { mode: 'lenient' },
      );
      expect(diagnostics).toEqual([]);
    });
  });

  describe('inline data', () => {
    // 3 MB of base64, the size of the photo that once made one read 3.9 MB of text.
    const PHOTO = `data:image/png;base64,${'A'.repeat(3_000_000)}`;
    const withPhoto = (): CrystalDocument => {
      let doc = build();
      doc = withNode(doc, {
        ...node('photo', 'p1', 'focus', 0, 0),
        type: 'image',
        attrs: { name: 'photo', x: 0, y: 0, w: 10, h: 10, src: PHOTO },
      });
      doc = withNode(doc, {
        ...node('nearPhoto', 'p1', 'f1', 20, 0),
        type: 'image',
        attrs: { name: 'nearPhoto', x: 20, y: 0, w: 10, h: 10, src: PHOTO },
      });
      return doc;
    };

    it('keeps the original data URL by default and budgets on the short handle when elided', () => {
      const doc = withPhoto();
      const full = readWindow(doc, {
        pageId: 'p1',
        focusIds: ['focus'],
        maxChars: 100_000,
      });
      expect(full.text).toContain(PHOTO);
      const result = readWindow(doc, {
        pageId: 'p1',
        focusIds: ['focus'],
        maxChars: 100_000,
        inlineData: 'elide',
      });
      expect(result.text).not.toContain('data:');
      expect(result.text).toMatch(
        /src="asset:image\/png;sha256=[0-9a-f]{24};bytes=2250000"/,
      );
      expect(result.text.length).toBeLessThan(5_000);
      // The sibling photo is admitted because it is charged as its handle, not its bytes.
      expect(result.includedIds.has('nearPhoto')).toBe(true);
      // The document itself still holds the real value.
      expect(doc.nodes.get('photo')!.attrs.src).toBe(PHOTO);
    });
  });

  describe('agent syntax', () => {
    const withIcon = (): CrystalDocument => {
      let doc = build();
      doc = withNode(doc, {
        ...node('icon', 'p1', 'focus', 0, 0),
        type: 'path',
        attrs: {
          name: 'icon',
          x: 0,
          y: 0,
          w: 10,
          h: 10,
          fill: '#121212',
          stroke: [],
          subPaths: [
            {
              closed: true,
              vertices: [
                {
                  x: 0,
                  y: 0,
                  handleIn: null,
                  handleOut: null,
                  vertexType: 'straight',
                },
                {
                  x: 10,
                  y: 0,
                  handleIn: null,
                  handleOut: null,
                  vertexType: 'straight',
                },
                {
                  x: 10,
                  y: 10,
                  handleIn: null,
                  handleOut: null,
                  vertexType: 'straight',
                },
              ],
            },
          ],
        },
      });
      return doc;
    };

    it('prints the window in the dialect and budgets on that text', () => {
      const doc = withIcon();
      const v1 = readWindow(doc, {
        pageId: 'p1',
        focusIds: ['focus'],
        maxChars: 100_000,
      });
      const agent = readWindow(doc, {
        pageId: 'p1',
        focusIds: ['focus'],
        maxChars: 100_000,
        agentSyntax: 'css',
      });
      expect(v1.text).toContain('subPaths={');
      expect(agent.text).not.toContain('subPaths=');
      expect(agent.text).toContain("d='M0 0L10 0L10 10Z'");
      expect(agent.text.length).toBeLessThan(v1.text.length);
      expect(agent.includedIds).toEqual(v1.includedIds);
      // Read back through the dialect, the window holds what the document holds.
      const parsed = parse(agent.text, {
        mode: 'strict',
        dialect: 'agent',
        sourceDocuments: [doc],
      });
      expect(parsed.ok).toBe(true);
      expect(parsed.doc.nodes.get('icon')!.attrs.subPaths).toEqual(
        doc.nodes.get('icon')!.attrs.subPaths,
      );
    });

    it('admits a sibling the dialect fits where v1 would not', () => {
      const doc = withIcon();
      const agent = readWindow(doc, {
        pageId: 'p1',
        focusIds: ['near'],
        maxChars: 100_000,
        agentSyntax: 'css',
      });
      const tight = agent.text.length;
      const v1 = readWindow(doc, {
        pageId: 'p1',
        focusIds: ['near'],
        maxChars: tight,
      });
      const fitted = readWindow(doc, {
        pageId: 'p1',
        focusIds: ['near'],
        maxChars: tight,
        agentSyntax: 'css',
      });
      expect(fitted.text.length).toBeLessThanOrEqual(tight);
      expect(fitted.includedIds.has('icon')).toBe(true);
      expect(v1.includedIds.has('icon')).toBe(false);
    });
  });
});

it('prices windows independently of prior budgets, syntax and focus', () => {
  const doc = build();
  for (const id of ['near', 'far', 'focus', 'f2', 'near']) {
    for (const maxChars of [300, 600, 1500, 800, 4000, 300]) {
      for (const syntax of [{}, { agentSyntax: 'css' as const }]) {
        const options = { pageId: 'p1', focusIds: [id], maxChars, ...syntax };
        expect(readWindow(doc, options)).toEqual(
          readWindow({ ...doc }, options),
        );
      }
    }
  }
});

it('invalidates window prices with their source and separates inline media and overlapping components', () => {
  const photo = 'data:image/png;base64,' + 'A'.repeat(10000);
  const doc = withNode(build(), {
    ...node('photo', 'p1', 'f2', 42, 17),
    type: 'image',
    attrs: { src: photo, w: 20, h: 20 },
  });
  for (const inlineData of ['elide', 'keep', 'elide'] as const) {
    for (const focusIds of [
      ['near', 'focus'],
      ['focus', 'inst'],
      ['f2'],
      ['focus'],
      ['f1', 'f2'],
    ]) {
      for (const maxChars of [1200, 40000, 700, 4000]) {
        const options = {
          pageId: 'p1',
          agentSyntax: 'css' as const,
          inlineData,
          focusIds,
          maxChars,
        };
        expect(readWindow(doc, options)).toEqual(
          readWindow({ ...doc }, options),
        );
        const next = { ...doc, nodes: new Map(doc.nodes) };
        next.nodes.set('photo', {
          ...doc.nodes.get('photo')!,
          attrs: { src: 'new', w: 10, h: 20 },
        });
        expect(readWindow(next, options)).toEqual(
          readWindow({ ...next }, options),
        );
      }
    }
  }
});
