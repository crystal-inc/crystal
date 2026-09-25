import { describe, expect, it } from 'vitest';
import { childrenOf } from '../../src/model/document';
import { parse } from '../../src/text/parse';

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

describe('parse (strict)', () => {
  it('parses a full document into pages, tokens, themes and ordered nodes', () => {
    const { doc, diagnostics, ok } = parse(FULL, { mode: 'strict' });
    expect(diagnostics).toEqual([]);
    expect(ok).toBe(true);
    expect(doc.baseFontSize).toBe(16);
    expect(doc.pages).toEqual([{ id: 'p1', name: 'Home' }]);
    expect(doc.tokenSets).toEqual([{ id: 'core', name: 'Core', status: 'enabled', tokens: [{ path: 'color.brand', type: 'color', value: { type: 'color', source: '#5b6cff' } }] }]);
    expect(doc.themeGroups).toEqual([{ id: 'mode', name: 'Mode', activeThemeId: 'light', themes: [{ id: 'light', name: 'Light', sets: { core: 'enabled' } }] }]);
    expect(childrenOf(doc, 'page:p1')).toEqual(['hero', 'r']);
    expect(childrenOf(doc, 'node:hero')).toEqual(['hero.title', 'hero.cta']);
    const hero = doc.nodes.get('hero')!;
    expect(hero).toMatchObject({ type: 'frame', pageId: 'p1', parentId: null, attrs: { name: 'Hero', fill: '#0b1020', layout: 'column', gap: 24, padding: 48 } });
    expect(doc.nodes.get('hero.cta')).toMatchObject({ type: 'frame', attrs: { of: 'Button/Primary', ofSet: 'Button' } });
    expect(doc.nodes.get('hero.title')?.text).toEqual({
      type: 'doc',
      content: [{ type: 'paragraph', attrs: { textAlign: 'left', paragraphSpacing: 0, paragraphIndent: 0 }, content: [
        { type: 'text', text: 'Write ' },
        { type: 'text', text: 'together', marks: [{ type: 'fontWeight', attrs: { value: 700, tokenRef: null } }] },
      ] }],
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

  it('reports token line errors with the line number', () => {
    const text = `<Crystal version="1"><Tokens id="c" name="C">\n  color.x = "#fff"\n</Tokens></Crystal>`;
    const { diagnostics } = parse(text, { mode: 'strict' });
    expect(diagnostics).toEqual([expect.objectContaining({ code: 'token', line: 2 })]);
  });
});

describe('parse (lenient)', () => {
  it('parses a fragment against an anchor', () => {
    const { doc, ok } = parse('<Rect id="a" x={1} y={2} w={3} h={4} />\n<Rect id="b" x={1} y={2} w={3} h={4} />', {
      mode: 'lenient',
      fragment: { pageId: 'p1', parentId: 'hero' },
    });
    expect(ok).toBe(true);
    expect(childrenOf(doc, 'node:hero')).toEqual(['a', 'b']);
    expect(doc.nodes.get('a')).toMatchObject({ pageId: 'p1', parentId: 'hero', attrs: { name: 'Rectangle' } });
  });

  it('keeps everything before a truncated tail and reports it', () => {
    const { doc, diagnostics, ok } = parse('<Rect id="a" x={1} y={2} w={3} h={4} />\n<Text id="t" x={4', {
      mode: 'lenient',
      fragment: { pageId: 'p', parentId: null },
    });
    expect(ok).toBe(true);
    expect([...doc.nodes.keys()]).toEqual(['a']);
    expect(diagnostics.map((d) => d.code)).toContain('truncated');
  });

  it('generates missing ids, renames duplicates and drops invalid attributes', () => {
    const { doc, diagnostics } = parse('<Rect x=1 y=2 w=3 h=4 opacity="high" /><Rect id="x" x={0} y={0} w={1} h={1} /><Rect id="x" x={0} y={0} w={1} h={1} />', {
      mode: 'lenient',
      fragment: { pageId: 'p', parentId: null },
    });
    expect(doc.nodes.size).toBe(3);
    expect(new Set(doc.nodes.keys()).size).toBe(3);
    const first = [...doc.nodes.values()][0]!;
    expect(first.attrs).toEqual({ name: 'Rectangle', x: 1, y: 2, w: 3, h: 4 });
    expect(diagnostics.map((d) => d.code).sort()).toEqual(['duplicate-id', 'invalid-attr', 'missing-id']);
  });

  it('never throws on garbage', () => {
    expect(() => parse('<<<>>> {/* unterminated <Rect', { mode: 'lenient', fragment: { pageId: 'p', parentId: null } })).not.toThrow();
  });
});
