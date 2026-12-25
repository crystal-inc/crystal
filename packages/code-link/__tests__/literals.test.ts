import { describe, expect, it } from 'vitest';
import { colorHex, formatHex, scanLiterals } from '../src/literals';

const raws = (file: string, text: string, kind?: string) =>
  scanLiterals(file, text)
    .filter((l) => !kind || l.kind === kind)
    .map((l) => `${l.kind}:${l.raw}${l.unit}`);

describe('scanLiterals', () => {
  it('reads numbers, colours and strings in JS and skips comments', () => {
    expect(
      raws(
        'a.ts',
        `const a = 12; // 99\n/* 7 */ const c = '#5b3df5'; const s = "Hello";`,
      ),
    ).toEqual(['number:12', 'color:#5b3df5', 'string:Hello']);
  });

  it.each([
    [
      'a template with a hole',
      "const a = <div className={`card ${on}`} style={{ gap: 24 }}>;\nconst b = '#112233';",
      ['string:card ', 'number:24', 'color:#112233'],
    ],
    [
      'a hole that holds an object and a template',
      'const a = `a ${f({ b: `x ${c} y` })} 12px`;\nconst d = 14;',
      ['string:a ', 'string:x ', 'number:12px', 'number:14'],
    ],
    [
      'a pattern with a quote in it',
      `const a = s.replace(/['"]/g, '');\nconst b = '#112233';`,
      ['color:#112233'],
    ],
    [
      'an apostrophe in markup',
      `const a = <p>\n  Don't panic,\n  it is fine\n</p>;\nconst b = '#112233';`,
      ['color:#112233'],
    ],
  ])('reads on after %s', (_, text, found) => {
    expect(raws('a.tsx', text)).toEqual(found);
  });

  it('reads CSS values with their units', () => {
    expect(
      raws('a.css', `h1 { margin: 12px 0; color: #16141f; opacity: .5 }`),
    ).toEqual(['number:12px', 'number:0', 'color:#16141f', 'number:.5']);
  });

  it('reads 0xRRGGBB as a colour and writes it back in the same spelling', () => {
    const [lit] = scanLiterals('App.swift', 'Color(hex: 0x5B3DF5)');
    expect(lit).toMatchObject({ kind: 'color', value: 0x5b3df5 });
    expect(formatHex(0xe8590c, '0x5B3DF5')).toBe('0xE8590C');
    expect(formatHex(0xe8590c, '#5b3df5')).toBe('#e8590c');
  });

  it('keeps the alpha a colour spells out, first in the languages of Android and Flutter', () => {
    const color = (file: string, text: string) => {
      const [l] = scanLiterals(file, text);
      return l && [l.kind, colorHex(l), l.alpha];
    };
    expect(color('a.css', 'a{color:#11223380}')).toEqual([
      'color',
      '#11223380',
      0x80,
    ]);
    expect(color('a.css', 'a{color:#1238}')).toEqual([
      'color',
      '#11223388',
      0x88,
    ]);
    expect(color('a.ts', `const a = '#112233FF'`)).toEqual([
      'color',
      '#112233',
      0xff,
    ]);
    expect(color('a.kt', 'Color(0x80112233)')).toEqual([
      'color',
      '#11223380',
      0x80,
    ]);
    // the channels of rgba() and hsl() are numbers, never a colour without alpha
    expect(
      raws('a.css', 'a{color:rgba(1, 2, 3, .5);fill:hsl(10 20% 30% / .5)}'),
    ).toEqual([
      'number:1',
      'number:2',
      'number:3',
      'number:.5',
      'number:10',
      'number:20%',
      'number:30%',
      'number:.5',
    ]);
  });

  it('is not misled by an apostrophe in prose', () => {
    expect(
      raws(
        'a.tsx',
        `<p>\n  Don't (yet)\n</p>\n<p>It's 3 days</p>\n<b title='Pro' size={4} />`,
      ),
    ).toEqual(["string:It's 3 days", 'string:Pro', 'number:4']);
  });

  // a match that tries every split of the digits does not end in a lifetime
  it('reads a long run of digits, and a large generated file, in one pass', () => {
    const digits = '1234567890'.repeat(20);
    expect(raws('a.ts', `const id = '${digits}x-${digits}';`)).toEqual([
      `string:${digits}x-${digits}`,
    ]);
    const entry = `"integrity": "sha512-${digits}==", "size": 12, `;
    const lock = `{${entry.repeat(4000)}"v": 1}`;
    expect(lock.length).toBeGreaterThan(900_000);
    expect(scanLiterals('data.json', lock).length).toBeGreaterThan(12_000);
  });

  it('splits a string of measurements into its numbers', () => {
    expect(raws('a.tsx', `padding: '12px 22px'`)).toEqual([
      'number:12px',
      'number:22px',
    ]);
  });

  it('reads copy written between tags in markup', () => {
    expect(
      raws(
        'C.svelte',
        `<button>Choose plan</button><p>{x > 1 && y}</p>`,
        'string',
      ),
    ).toEqual(['string:Choose plan']);
  });

  it('reads each token of a class list as a symbol', () => {
    expect(
      raws('a.tsx', `<a className='inline-flex gap-3 bg-ink'/>`, 'symbol'),
    ).toEqual(['symbol:inline-flex', 'symbol:gap-3', 'symbol:bg-ink']);
  });

  it('knows which language a position of a mixed file is in', () => {
    const lits = scanLiterals(
      'C.svelte',
      `<script>const a = 1;</script><p>Hi there</p><style>p { gap: 2px }</style>`,
    );
    expect(lits.map((l) => `${l.raw}@${l.region}`)).toEqual([
      '1@js',
      'Hi there@markup',
      '2@css',
    ]);
  });

  it('gives a symbol and the string it is the whole of different ids', () => {
    const lits = scanLiterals('a.ts', `const box = 'border-box';`);
    expect(new Set(lits.map((l) => l.id)).size).toBe(lits.length);
  });
});

describe('Crystal state', () => {
  it('finds no literal in Crystal’s own files next to the code', () => {
    expect(
      scanLiterals('.crystal/contract.json', '{"w": 320, "fill": "#5b3df5"}'),
    ).toEqual([]);
    expect(
      scanLiterals('app/.crystal/design.crystal', '<Rect w="12"/>'),
    ).toEqual([]);
    expect(scanLiterals('src/crystal.ts', 'const w = 320;')).toHaveLength(1);
  });
});
