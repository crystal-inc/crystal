import { describe, expect, it } from 'vitest';
import type { CrystalDocument } from '../../src/model/types';
import { parse } from '../../src/text/parse';

const GLYPH = 'M2 2L12 12';
const TOKENS = `<Tokens id="base" name="Base">size.a: sizing = "56"
size.third: sizing = "100 / 3"
size.half: sizing = "50%"
space.a: spacing = "20"
color.bg: color = "#FF0000"</Tokens>
  <Tokens id="big" name="Big" status="disabled">size.a: sizing = "80"</Tokens>
  <Tokens id="kept" name="Kept" status="reference-only">size.kept: sizing = "12"</Tokens>
  <Themes>
    <ThemeGroup id="scale" name="Scale">
      <Theme id="scale-big" name="Big" sets={{"big":"enabled"}} />
    </ThemeGroup>
  </Themes>`;

function document(nodes: string, tokens = TOKENS): CrystalDocument {
  const result = parse(
    `<Crystal version="1" baseFontSize={16}>
  ${tokens}
  <Page id="p" name="Page">${nodes}</Page>
</Crystal>`,
    { mode: 'strict', dialect: 'agent' },
  );
  expect(result.diagnostics).toEqual([]);
  return result.doc;
}

function read(
  text: string,
  source: CrystalDocument,
  options: { mode?: 'strict' | 'lenient'; parentId?: string } = {},
) {
  return parse(text, {
    mode: options.mode ?? 'strict',
    dialect: 'agent',
    fragment: { pageId: 'p', parentId: options.parentId ?? null },
    sourceDocuments: [source],
  });
}

const bind = (source: string) => ({
  'transform:width': { source },
  'transform:height': { source },
});

describe('agent dialect: w and h as a Token reference', () => {
  it('draws path data at the size the Token gives, and keeps the binding', () => {
    const source = document('');
    const path = (size: string) =>
      read(
        `<Path id="m" x={0} y={0} viewBox="0 0 14 14" d="${GLYPH}" fill="none" stroke="#111111" ${size} />`,
        source,
      );
    const bound = path(`w="{size.a}" h="{size.a}"`);
    expect(bound.diagnostics).toEqual([]);
    const plain = path('w={56} h={56}').doc.nodes.get('m')!.attrs;
    expect(plain.subPaths).toBeDefined();
    expect(bound.doc.nodes.get('m')!.attrs).toEqual({
      ...plain,
      bind: bind('{size.a}'),
    });
    // One bound side: the other follows the viewBox's aspect, as beside a number.
    expect(path(`w="{size.a}"`).doc.nodes.get('m')!.attrs).toEqual({
      ...plain,
      bind: { 'transform:width': { source: '{size.a}' } },
    });
  });

  it('refits a bound Path by viewBox at the size it has', () => {
    const glyph = (size: string) =>
      `<Path id="m" x={0} y={0} ${size} d="M0 0L28 28" fill="none" stroke="#111111" />`;
    const source = document(glyph(`w="{size.a}" h="{size.a}"`));
    const refit = (size: string) =>
      read(glyph(size).replace(' d=', ' viewBox="0 0 28 28" d='), source);
    const bound = refit(`w="{size.a}" h="{size.a}"`);
    expect(bound.diagnostics).toEqual([]);
    expect(bound.doc.nodes.get('m')!.attrs.subPaths).toEqual(
      refit('w={56} h={56}').doc.nodes.get('m')!.attrs.subPaths,
    );
    expect(bound.doc.nodes.get('m')!.attrs.bind).toEqual(bind('{size.a}'));
  });

  it('resolves with the themes in force on the node, its own and its parents', () => {
    const source = document(
      `<Frame id="themed" x={0} y={0} w={100} h={100} themes={{"scale":"scale-big"}} />`,
    );
    const width = (text: string, parentId?: string) => {
      const result = read(text, source, parentId ? { parentId } : {});
      expect(result.diagnostics).toEqual([]);
      return result.doc.nodes.get('r')!.attrs.w;
    };
    const rect = `<Rect id="r" x={0} y={0} w="{size.a}" h={1} />`;
    expect(width(rect)).toBe(56);
    expect(width(rect, 'themed')).toBe(80);
    expect(
      width(
        `<Frame id="f" x={0} y={0} w={9} h={9} themes={{"scale":"scale-big"}}>${rect}</Frame>`,
      ),
    ).toBe(80);
    expect(width(rect.replace('/>', 'themes={{"scale":"scale-big"}} />'))).toBe(
      80,
    );
  });

  it('holds a size at the precision the format stores', () => {
    const node = read(
      `<Rect id="r" x={0} y={0} w="{size.third}" h={1} />`,
      document(''),
    ).doc.nodes.get('r')!;
    expect(node.attrs.w).toBe(33.3333);
  });

  it.each([
    ['a missing Token', '{size.none}', "Token 'size.none' does not exist"],
    ['a percentage', '{size.half}', 'percentages have no basis'],
    ['a colour', '{color.bg}', "Token 'color.bg' of type 'color'"],
    ['a reference-only Token', '{size.kept}', "Token 'size.kept' belongs"],
  ])('refuses %s, naming the Token', (_, reference, why) => {
    const text = `<Rect id="r" x={0} y={0} w={10} h="${reference}" />`;
    const result = read(text, document(''), { mode: 'lenient' });
    expect(result.diagnostics).toEqual([
      expect.objectContaining({
        code: 'invalid-attr',
        nodeId: 'r',
        attr: 'h',
        got: reference,
        message: expect.stringContaining(why),
      }),
    ]);
    expect(result.diagnostics[0]!.message).toContain(reference);
    expect(result.doc.nodes.get('r')!.attrs).not.toHaveProperty('bind');
    expect(read(text, document('')).ok).toBe(false);
  });

  it('says a missing Token has to be defined first', () => {
    const result = read(
      `<Rect id="r" x={0} y={0} w="{size.later}" h={1} />`,
      document(''),
      { mode: 'lenient' },
    );
    expect(result.diagnostics.map((d) => d.message)).toEqual([
      `w: expected a Token that gives a size in px; got "{size.later}" (Token 'size.later' does not exist: define it before w uses it)`,
    ]);
  });

  describe.each(['12pt', '', 'abc', 'calc(1px + 2px)'])(
    'beside a Token holding %j, which its type cannot read',
    (value) => {
      const tokens = `<Tokens id="base" name="Base">size.a: sizing = "56"
size.b: sizing = "{size.a} / 2"
size.odd: sizing = ${JSON.stringify(value)}
size.on: sizing = "{size.odd} * 2"</Tokens>
  <Tokens id="big" name="Big">size.b: sizing = ${JSON.stringify(value)}</Tokens>`;
      const source = document('', tokens);
      const width = (reference: string) =>
        read(`<Rect id="r" x={0} y={0} w="${reference}" h={1} />`, source, {
          mode: 'lenient',
        });

      it('resolves every other Token', () => {
        const result = width('{size.a}');
        expect(result.diagnostics).toEqual([]);
        expect(result.doc.nodes.get('r')!.attrs.w).toBe(56);
      });

      it('refuses that Token, and one that follows it, by the name written', () => {
        for (const reference of ['{size.odd}', '{size.on}'])
          expect(width(reference).diagnostics).toEqual([
            expect.objectContaining({
              attr: 'w',
              got: reference,
              message: expect.stringContaining(
                `(Cannot resolve '${reference}' for 'geometry.width': `,
              ),
            }),
          ]);
      });

      it('does not fall back to the value an earlier set gives the same Token', () => {
        expect(width('{size.b}').diagnostics).toEqual([
          expect.objectContaining({ attr: 'w', got: '{size.b}' }),
        ]);
      });
    },
  );

  it('keeps the drawing when the Token gives no size', () => {
    const result = read(
      `<Path id="m" x={0} y={0} w="{size.none}" h="{size.none}" viewBox="0 0 24 24" d="M0 0L24 24" />`,
      document(''),
      { mode: 'lenient' },
    );
    expect(result.diagnostics.map((d) => d.attr)).toEqual(['w', 'h']);
    expect(result.doc.nodes.get('m')!.attrs).toMatchObject({
      w: 24,
      h: 24,
      subPaths: [
        {
          vertices: [
            { x: 0, y: 0 },
            { x: 24, y: 24 },
          ],
        },
      ],
    });
  });

  it('echoes a binding whose Token is gone as no change', () => {
    const text = `<Rect id="r" name="R" x={0} y={0} w={10} h="{size.a}" />`;
    const { nodes } = document(text);
    const source = { ...document(''), nodes, tokenSets: [], themeGroups: [] };
    const echo = read(text, source);
    expect(echo.diagnostics).toEqual([]);
    expect(echo.doc.nodes.get('r')).toEqual(nodes.get('r'));
    expect(nodes.get('r')!.attrs.h).toBe(56);
  });
});
