import { afterEach, describe, expect, it } from 'vitest';
import {
  CHANNEL_TIERS,
  channelSafe,
  instrument,
  jsChannelSafe,
} from '../src/channel';
import { pageScript } from '../src/web';
import { scanLiterals } from '../src/literals';

const js = `const theme = { radius: 14, accent: '#5b3df5', pad: '12px 22px' };
export const value = () => [theme.radius, theme.accent, theme.pad];`;

/** Evaluate an instrumented module body and return what `value()` gives. */
const evaluate = (code: string) =>
  new Function(
    `${code.replace('export const', 'const')}; return value();`,
  )() as unknown[];

const g = globalThis as { __crystalLit?: Record<string, unknown> };

const widest = CHANNEL_TIERS[0]!;

afterEach(() => {
  delete g.__crystalLit;
});

describe('override channel', () => {
  it('is the same program when nothing is overridden', () => {
    const lits = scanLiterals('theme.ts', js);
    const inst = instrument(new Map([['theme.ts', js]]), lits);
    expect(evaluate(inst.files.get('theme.ts')!)).toEqual(evaluate(js));
  });

  it('gives each literal another value without rewriting the source again', () => {
    const lits = scanLiterals('theme.ts', js);
    const inst = instrument(new Map([['theme.ts', js]]), lits);
    const id = (raw: string) =>
      inst.channel.get(lits.find((l) => l.raw === raw)!.id)!;
    g.__crystalLit = {
      [id('14')]: 18,
      [id('#5b3df5')]: '#e8590c',
      [id('12')]: 16,
    };
    expect(evaluate(inst.files.get('theme.ts')!)).toEqual([
      18,
      '#e8590c',
      '16px 22px',
    ]);
  });

  it('spells a CSS lookup as var() with the original value as fallback', () => {
    const css = `.card { border-radius: 14px; color: #16141f; }`;
    const inst = instrument(
      new Map([['a.css', css]]),
      scanLiterals('a.css', css),
    );
    expect(inst.files.get('a.css')).toBe(
      '.card { border-radius: var(--crystal-L0, 14px); color: var(--crystal-L1, #16141f); }',
    );
    const script = pageScript(inst.meta, new Map([['L0', '18']]));
    expect(script).toContain('--crystal-L0: 18px;');
  });

  it('only calls a CSS literal safe where var() is valid', () => {
    const css = `@media (min-width: 768px) { a { gap: 2px; } }\n50% { opacity: 1 }\n.b { padding: 4px; background: url(x-2.png) }`;
    const safe = scanLiterals('a.css', css)
      .filter((l) => channelSafe(l, css))
      .map((l) => l.raw);
    // the declaration inside a keyframe is a value; the keyframe selector (50%) is not
    expect(safe).toEqual(['1', '4']);
  });

  it('leaves what Sass computes with as it is written', () => {
    const scss = `$accent: #112233;\n.a { color: darken($accent, 10%); width: math.div(100px, 3); }\n.b { padding: calc(8px + 2vw); background: linear-gradient(#fff, #000); }`;
    const safe = scanLiterals('a.scss', scss)
      .filter((l) => channelSafe(l, scss))
      .map((l) => l.raw);
    expect(safe).toEqual(['8', '2', '#fff', '#000']);
  });

  it.each([
    ['a type', 'a.ts', `type Size = 'sm' | 12; const a: 1 | 2 = 2;`, ['2']],
    ['a member of an enum', 'a.ts', `enum Tone { Loud = 'loud' }`, []],
    [
      'a key',
      'a.ts',
      `const w = { 400: 'Regular', 'x-y': 3 };`,
      ['Regular', '3'],
    ],
    ['a module name', 'a.ts', `export * from './a'; import('./b');`, []],
    ['JSON', 'package.json', `{ "name": "pricing", "size": 12 }`, []],
    ['a document', 'index.html', `<p title="Plan">Pricing</p>`, []],
    [
      'an attribute and copy, which are values',
      'a.tsx',
      `const a = <img alt='Logo' width="24" />, b = <p>Don't go</p>;`,
      ['Logo', '24', `Don't go`],
    ],
  ])('tells values from %s', (_, file, text, values) => {
    const lits = scanLiterals(file, text).filter((l) => widest.admits(l, text));
    const inst = instrument(new Map([[file, text]]), lits);
    expect(lits.map((l) => l.raw)).toEqual(values);
    const written = inst.files.get(file) ?? text;
    expect(written.includes(text)).toBe(values.length === 0);
  });

  it('keeps syntax that only looks like a value off the channel in code', () => {
    const code = `'use client';\nimport { a } from './theme';\nconst m = { 'aria-label': 'Close', title: 'Pricing' };\nconst n = 24;`;
    const admitted = scanLiterals('App.tsx', code)
      .filter((l) => jsChannelSafe(l, code))
      .map((l) => l.raw);
    expect(admitted).toEqual(['Close', 'Pricing', '24']);
  });
});
