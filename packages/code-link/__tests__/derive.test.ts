import { describe, expect, it } from 'vitest';
import { check } from '../src/check';
import { buildContract } from '../src/contract';
import { derive } from '../src/derive';
import type { Frame, PaintValue } from '../src/frame';
import { nudgedSources, probe } from '../src/probe';
import { applyEdits, planDesignToCode } from '../src/sync';

const FILE = 'src/theme.ts';
type View = (theme: Record<string, any>) => Array<{
  w?: number;
  text?: string;
  stated?: Record<string, string>;
  [paint: string]: unknown;
}>;

/** The boxes `view` draws from the theme the source exports, one under another. */
async function program(source: string, view: View) {
  const sources = new Map([[FILE, source]]);
  const render = (texts: ReadonlyMap<string, string>): Frame => {
    const theme = new Function(
      texts.get(FILE)!.replace('export const theme =', 'return'),
    )() as Record<string, unknown>;
    return {
      boundary: 'test',
      viewport: { w: 800, h: 600 },
      nodes: [
        {
          key: 'main',
          parent: null,
          role: 'main',
          box: { x: 0, y: 0, w: 800, h: 600 },
          paint: {},
        },
        ...view(theme).map(({ w = 300, text, stated, ...paint }, i) => ({
          key: `main/${i}`,
          parent: 'main',
          role: 'div',
          box: { x: 7, y: 3 + i * 50 + i * i, w, h: 40 },
          paint: paint as Record<string, PaintValue>,
          ...(text === undefined ? {} : { text }),
          ...(stated ? { stated } : {}),
        })),
      ],
    };
  };
  const map = await probe(sources, {
    baseline: async () => render(sources),
    run: async (set) =>
      render(new Map([...sources, ...nudgedSources(sources, set)])),
  });
  const derived = derive(map, sources);
  const contract = buildContract(derived, 'test', { w: 800, h: 600 });
  return {
    derived,
    bindings: derived.bindings.map((b) => `${b.attr} ← ${b.literal.raw}`),
    /**
     * The plan and the new source when the design gives box `i` other values: of
     * its own, or by changing the token the box is bound to (`token`).
     */
    plan(
      i: number,
      design: Record<string, string | number>,
      token?: Record<string, string>,
    ) {
      const [id] = Object.entries(contract.nodes).find(
        ([, n]) => n.frameKey === `main/${i}`,
      )!;
      const values = new Map(
        Object.entries(contract.assertions).map(([node, a]) => [
          node,
          node === id ? { ...a, ...design } : a,
        ]),
      );
      const report = check(
        contract,
        {
          values,
          tokens: new Map(
            contract.tokens.map((t) => [t.path, token?.[t.path] ?? t.value]),
          ),
        },
        render(sources),
        sources,
      );
      const plan = planDesignToCode(contract, report, sources);
      return { ...plan, after: applyEdits(sources, plan.edits).get(FILE) };
    },
  };
}

describe('what else a constant decides', () => {
  const also = async (view: View) =>
    (
      await program(`export const theme = { unit: 16, name: 'Studio' };`, view)
    ).derived.bindings.map((b) => b.literal.alsoDecides);

  it('is a size it gives a box the design does not state', async () => {
    expect(
      await also((t) => [
        { fill: '#eeeeee', radius: t.unit },
        { stated: { 'css.height': `${t.unit}px` } },
      ]),
    ).toEqual([['the height of a box without text (div)']]);
  });

  it('is a box that a radius or a colour would not change', async () => {
    expect(
      await also((t) => [
        { fill: '#eeeeee', radius: t.unit },
        { w: 100 + t.unit * 2 },
      ]),
    ).toEqual([['the width of a box without text (div)']]);
  });

  it('is a link made of a text', async () => {
    expect(
      await also((t) => [
        {
          text: t.name,
          fontSize: 16,
          stated: { '@href': `/buy/${t.name}` },
        },
      ]),
    ).toEqual([['the link of “Studio”']]);
  });

  it('is not the size of the same box, nor its spaces in `em`', async () => {
    expect(
      await also((t) => [
        {
          text: 'Pricing',
          fontSize: t.unit,
          stated: { 'css.margin-top': `${t.unit / 2}px` },
        },
      ]),
    ).toEqual([undefined]);
  });
});

describe('bindings', () => {
  it('leaves a computed width without a constant, and writes none for it', async () => {
    // a button: its text, a padding on both sides, a gap and an icon
    const p = await program(
      `export const theme = { gap: 8, padding: 20, icon: 16 };`,
      (t) => [{ w: 74 + t.icon + t.gap + 2 * t.padding, fill: '#eeeeee' }],
    );
    expect(p.bindings).toEqual([]);
    const { edits, agent } = p.plan(0, { w: 290 });
    expect(edits).toEqual([]);
    expect(agent).toMatchObject([{ attr: 'w', to: 290 }]);
  });

  it('leaves a width that one constant moves only in part without a constant', async () => {
    const p = await program(`export const theme = { gap: 8 };`, (t) => [
      { w: 130 + t.gap, fill: '#eeeeee' },
    ]);
    expect(p.bindings).toEqual([]);
  });

  it('solves a size that is a multiple of its constant', async () => {
    const p = await program(
      `export const theme = { title: 2 }; // rem`,
      (t) => [{ text: 'Pricing', fontSize: t.title * 16 }],
    );
    expect(p.bindings).toEqual(['fontSize ← 2']);
    expect(p.plan(0, { fontSize: 24 }).after).toContain('title: 1.5 }');
    expect(p.plan(0, { fontSize: NaN }).edits).toEqual([]);
  });

  it('binds a colour with its alpha, and not one that differs only in alpha', async () => {
    const p = await program(
      `export const theme = { veil: '#11223380', ink: '#112233' };`,
      (t) => [{ fill: t.veil }, { fill: t.ink }],
    );
    expect(p.bindings).toEqual(['fill ← #11223380', 'fill ← #112233']);
    expect(p.derived.tokens.map((t) => `${t.path} ${t.value}`)).toEqual([
      'color.veil #11223380',
      'color.ink #112233',
    ]);
    const veil = '#44556680';
    expect(p.plan(0, { fill: veil }, { 'color.veil': veil }).after).toContain(
      `{ veil: '#44556680', ink: '#112233' }`,
    );
  });

  it('binds a radius only to a constant that is the radius', async () => {
    const p = await program(
      `export const theme = { avatar: '50%', head: '12px 12px 0 0', card: '12px' };`,
      (t) => [
        // as a page resolves them: a share of the box, corner by corner
        { fill: '#eeeeee', radius: parseFloat(t.avatar) * 0.48 },
        { fill: '#eeeeee', radius: t.head.replaceAll('px', '') },
        { fill: '#eeeeee', radius: parseFloat(t.card) },
      ],
    );
    expect(p.bindings).toEqual(['radius ← 12']);
    expect(p.plan(2, { radius: 20 }, { 'size.card': '20px' }).after).toContain(
      `card: '20px'`,
    );
    for (const [i, radius] of [
      [0, 20],
      [1, '20 20 0 0'],
    ] as const) {
      const { edits, agent } = p.plan(i, { radius });
      expect(edits).toEqual([]);
      expect(agent).toMatchObject([{ attr: 'radius', to: radius }]);
    }
  });

  it('names every constant after itself, also when two hold the same value', async () => {
    const p = await program(
      `export const theme = { card: 14, chip: 14, inner: { chip: 9 } };`,
      (t) => [
        { fill: '#eeeeee', radius: t.card },
        { fill: '#eeeeee', radius: t.chip },
        { fill: '#eeeeee', radius: t.inner.chip },
      ],
    );
    expect(p.derived.tokens.map((t) => `${t.path} ${t.value}`)).toEqual([
      'size.card 14px',
      'size.chip 14px',
      'size.chip-2 9px',
    ]);
    expect(p.plan(1, { radius: 20 }, { 'size.chip': '20px' }).after).toContain(
      'card: 14, chip: 20,',
    );
  });

  it('knows what a constant decides beyond its bindings', async () => {
    const p = await program(
      `export const theme = { accent: '#112233', plain: '#445566' };`,
      (t) => [
        { fill: t.accent },
        { fill: `${t.accent}80` },
        { fill: t.plain, stroke: '#000000' },
      ],
    );
    expect(p.derived.bindings.map((b) => b.literal.alsoDecides)).toEqual([
      ['the background of a box without text (div)'],
      undefined,
    ]);
  });
});
