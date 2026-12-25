import { describe, expect, it } from 'vitest';
import { LiteralIndex } from '../src/anchor';
import { scanLiterals } from '../src/literals';
import type { LiteralRef } from '../src/derive';

const before = `// theme\nconst theme = { surface: '#ffffff', accent: '#5b3df5', radius: 14 };\n`;

function refOf(raw: string): LiteralRef {
  const l = scanLiterals('theme.ts', before).find((x) => x.raw === raw)!;
  return {
    ...l,
    ordinal: new LiteralIndex(new Map([['theme.ts', before]])).ordinal(l),
  };
}

describe('LiteralIndex.relocate', () => {
  it('finds a literal after a neighbour on its line changed value', () => {
    const after = before.replace('#5b3df5', '#e8590c');
    expect(
      new LiteralIndex(new Map([['theme.ts', after]])).relocate(refOf('14'))
        ?.raw,
    ).toBe('14');
    expect(
      new LiteralIndex(new Map([['theme.ts', after]])).relocate(
        refOf('#ffffff'),
      )?.raw,
    ).toBe('#ffffff');
  });

  it('follows a literal whose own value changed, and lines inserted above it', () => {
    const after =
      `import x from './x';\n\n` + before.replace('radius: 14', 'radius: 18');
    const found = new LiteralIndex(new Map([['theme.ts', after]])).relocate(
      refOf('14'),
    );
    expect(found).toMatchObject({ raw: '18', line: 4 });
  });

  it('answers null once the line is gone', () => {
    expect(
      new LiteralIndex(new Map([['theme.ts', '// nothing here\n']])).relocate(
        refOf('14'),
      ),
    ).toBeNull();
  });
});

/** The literal written as `raw` in `source`, looked for in what the source became. */
function followed(
  file: string,
  source: string,
  after: string,
  raw: string,
  nth = 0,
) {
  const l = scanLiterals(file, source).filter((x) => x.raw === raw)[nth]!;
  const ordinal = new LiteralIndex(new Map([[file, source]])).ordinal(l);
  return (agreed: boolean) =>
    new LiteralIndex(
      new Map([[file, after]]),
      agreed ? { [file]: source } : undefined,
    ).relocate({ ...l, ordinal });
}

describe('telling a line from its twins', () => {
  const plans = `const plans = [
  { name: 'Starter', color: '#111111' },
  { name: 'Studio', color: '#222222' },
  { name: 'Scale', color: '#333333' },
];
`;
  const css = `.btn {
  padding: 12px;
}
.card {
  padding: 16px;
}
`;
  const studio = `  { name: 'Studio', color: '#222222' },\n`;

  it.each([
    [
      'lines are inserted above a list',
      'plans.ts',
      plans,
      `import a from 'a';\nimport b from 'b';\n${plans}`,
      '#222222',
      { raw: '#222222', line: 5 },
    ],
    [
      'lines are inserted above a CSS rule',
      'a.css',
      css,
      `:root {\n  color: red;\n}\n${css}`,
      '12',
      { raw: '12', line: 5 },
    ],
    [
      'a rule is added before one like it',
      'a.css',
      css,
      `.link {\n  padding: 4px;\n}\n${css}`,
      '16',
      { raw: '16', line: 8 },
    ],
    [
      'its value changed and the list moved',
      'plans.ts',
      plans,
      `import a from 'a';\n${plans.replace('#222222', '#abcdef')}`,
      '#222222',
      { raw: '#abcdef', line: 4 },
    ],
    [
      'the records changed places',
      'plans.ts',
      plans,
      plans
        .replace(studio, '')
        .replace(`const plans = [\n`, `const plans = [\n${studio}`),
      '#111111',
      { raw: '#111111', line: 3 },
    ],
  ])('finds it when %s', (_, file, source, after, raw, found) => {
    expect(followed(file, source, after, raw)(true)).toMatchObject(found);
  });

  it.each([
    [
      'its record is gone',
      'plans.ts',
      plans,
      plans.replace(studio, ''),
      '#222222',
    ],
    [
      'its record is gone and another came',
      'plans.ts',
      plans,
      plans
        .replace(studio, '')
        .replace('];', `  { name: 'Team', color: '#444444' },\n];`),
      '#222222',
    ],
    ['its rule is gone', 'a.css', css, css.replace(/\.btn[^}]*\}\n/, ''), '12'],
    [
      'one of two equal lines is gone',
      'a.ts',
      `f(4);\ng();\nf(4);\n`,
      `f(4);\n`,
      '4',
    ],
  ])('finds nothing when %s', (_, file, source, after, raw) => {
    expect(followed(file, source, after, raw)(true)).toBeNull();
    // without the agreed text it may be found where it reads the same, never elsewhere
    const guess = followed(file, source, after, raw)(false);
    expect(guess?.raw ?? raw).toBe(raw);
  });

  it('does not trust a reference that was not taken from the agreed text', () => {
    const [l] = scanLiterals('plans.ts', plans);
    const index = new LiteralIndex(new Map([['plans.ts', plans]]), {
      'plans.ts': `\n${plans}`,
    });
    expect(index.relocate({ ...l!, ordinal: 0 })).toBeNull();
  });

  it('stays quick on a long list of records alike', () => {
    const rows = (from: number) =>
      Array.from(
        { length: 1500 },
        (_, i) => `  { id: ${i}, size: ${(i + from) % 7} },`,
      ).join('\n');
    const at = followed(
      'rows.ts',
      `const rows = [\n${rows(0)}\n];`,
      `import a from 'a';\nconst rows = [\n${rows(1)}\n];`,
      '700',
    )(true);
    expect([null, '700']).toContain(at?.raw ?? null);
  });
});
