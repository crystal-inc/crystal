import { describe, expect, it } from 'vitest';
import { LiteralIndex } from '../src/anchor';
import { scanLiterals } from '../src/literals';
import { agreedOn, refTo } from './_linked';

const before = `// theme\nconst theme = { surface: '#ffffff', accent: '#5b3df5', radius: 14 };\n`;

function followedIn(after: string, raw: string) {
  return followed('theme.ts', before, after, raw);
}

describe('LiteralIndex.relocate', () => {
  it('finds a literal after a neighbour on its line changed value', () => {
    const after = before.replace('#5b3df5', '#e8590c');
    expect(followedIn(after, '14')?.raw).toBe('14');
    expect(followedIn(after, '#ffffff')?.raw).toBe('#ffffff');
  });

  it('follows a literal whose own value changed, and lines inserted above it', () => {
    const after =
      `import x from './x';\n\n` + before.replace('radius: 14', 'radius: 18');
    expect(followedIn(after, '14')).toMatchObject({ raw: '18', line: 4 });
  });

  it('answers null once the line is gone', () => {
    expect(followedIn('// nothing here\n', '14')).toBeNull();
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
  const sources = new Map([[file, source]]);
  const index = new LiteralIndex(sources);
  const refs = scanLiterals(file, source)
    .filter((l) => l.kind !== 'symbol')
    .map((l) => refTo(sources, l, index));
  const ref = refs.filter((r) => r.raw === raw)[nth]!;
  return new LiteralIndex(
    new Map([[file, after]]),
    agreedOn(sources, refs),
  ).relocate(ref);
}

/** Records of one colour, a field on each line. */
const blocks = (...names: string[]) =>
  `const tags = [\n${names
    .map((name) => `  {\n    label: '${name}',\n    color: '#e8e4ff',\n  },\n`)
    .join('')}];\n`;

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
    expect(followed(file, source, after, raw)).toMatchObject(found);
  });

  const card = `export function Card({ name }: Props) {
  return (
    <div className="card" style={{ paddingTop: 16, borderRadius: 16 }}>
      <h3 style={{ fontSize: 20 }}>{name}</h3>
      <p style={{ fontSize: 28 }}>Choose plan</p>
    </div>
  );
}
`;
  /** the sizes and the text of the component, in the order they are written */
  const constants = (source: string) =>
    scanLiterals('x.tsx', source).filter(
      (l) => l.kind === 'number' || l.raw === 'Choose plan',
    );
  it.each([
    ['its component gets a prop', card.replace('{ name }', '{ name, note }')],
    ['its component is renamed', card.replace('Card(', 'PlanCard(')],
    [
      'the element around it gets a handler',
      card.replace('"card"', '"card" onClick={open}'),
    ],
    ['a class of its line is renamed', card.replace('"card"', '"card-lg"')],
    [
      'a block is put around it',
      card
        .replace('    <div', '    <article>\n    <div')
        .replace('    </div>\n', '    </div>\n    </article>\n')
        .replace(/ {4}<div[\s\S]*<\/div>/, (m) => m.replace(/^/gm, '  ')),
    ],
  ])('finds every constant of a component when %s', (_, after) => {
    const sources = new Map([['x.tsx', card]]);
    const index = new LiteralIndex(sources);
    const refs = constants(card).map((l) => refTo(sources, l, index));
    const now = new LiteralIndex(
      new Map([['x.tsx', after]]),
      agreedOn(sources, refs),
    );
    expect(refs.map((r) => now.relocate(r)?.start)).toEqual(
      constants(after).map((l) => l.start),
    );
  });

  it.each([
    [
      'a layer is put around the rules',
      `@layer base {\n${css.replace(/^(?=.)/gm, '  ')}}\n`,
      '16',
      6,
    ],
    [
      'its rule gets a selector',
      css.replace('.card {', '.card,\n.tile {'),
      '16',
      6,
    ],
    ['its rule is renamed', css.replace('.card', '.plan'), '16', 5],
  ])('finds a declaration when %s', (_, after, raw, line) => {
    expect(followed('a.css', css, after, raw)).toMatchObject({ raw, line });
  });

  it('finds every field when all the records get one more', () => {
    const after = plans.replaceAll(' },', ', popular: true },');
    for (const raw of ['Starter', '#111111', 'Studio', '#222222', 'Scale'])
      expect(followed('plans.ts', plans, after, raw)?.raw).toBe(raw);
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
    [
      'the first of its records, all of one colour, is gone and one was added last',
      'plans.ts',
      blocks('Free', 'Pro', 'Team'),
      blocks('Pro', 'Team', 'Max'),
      '#e8e4ff',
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
    expect(followed(file, source, after, raw)).toBeNull();
  });

  // records of one list; `more` is a field written after the others
  const record = (name: string, price: string, radius: number, more = '') =>
    `  { name: '${name}', price: '${price}', radius: ${radius}${more} },\n`;
  const list = (...records: string[]) =>
    `const plans = [\n${records.join('')}];\n`;
  const flag = ', popular: true';
  const turned = (name: string, price: string, radius: number) =>
    `  { price: '${price}', name: '${name}', radius: ${radius} },\n`;
  const broken = (name: string, price: string, radius: number) =>
    `  {\n    name: '${name}',\n    price: '${price}',\n    radius: ${radius},\n    popular: true,\n  },\n`;
  const offers = list(
    record('Starter', '$0', 8),
    record('Studio', '$24', 12),
    record('Scale', '$96', 16),
  );
  /** The line Studio's price is said to be on, and what stands there. */
  const studioIn = (after: string, source = offers) => {
    const found = followed('plans.ts', source, after, '$24');
    return found && after.split('\n')[found.line - 1]!.trim();
  };

  it.each([
    [
      'all the records got a field',
      list(
        record('Starter', '$0', 8, flag),
        record('Studio', '$24', 20),
        record('Studio', '$24', 12, flag),
        record('Scale', '$96', 16, flag),
      ),
      record('Studio', '$24', 12, flag),
    ],
    [
      'the fields of all the records changed places',
      list(
        turned('Starter', '$0', 8),
        record('Studio', '$24', 20),
        turned('Studio', '$24', 12),
        turned('Scale', '$96', 16),
      ),
      turned('Studio', '$24', 12),
    ],
    [
      'only that record got a field',
      list(
        record('Starter', '$0', 8),
        record('Studio', '$24', 20),
        record('Studio', '$24', 12, flag),
        record('Scale', '$96', 16),
      ),
      record('Studio', '$24', 12, flag),
    ],
  ])(
    'knows a record from a new one of its name when %s',
    (_, after, studio) => {
      expect(studioIn(after)).toBe(studio.trim());
    },
  );

  it.each([
    [
      'it was broken into lines beside a new one with its values',
      list(
        record('Starter', '$0', 8),
        broken('Studio', '$24', 12),
        record('Team', '$24', 12),
        record('Scale', '$96', 16),
      ),
      offers,
    ],
    [
      'the flag it had is on another record',
      list(
        record('Starter', '$24', 8, flag),
        record('Studio', '$24', 12),
        record('Scale', '$96', 16),
      ),
      list(
        record('Starter', '$24', 8),
        record('Studio', '$24', 12, flag),
        record('Scale', '$96', 16),
      ),
    ],
    [
      'it was renamed and a new one got its name and nothing else of it',
      list(
        record('Starter', '$0', 8),
        record('Solo', '$24', 12),
        record('Studio', '$30', 20),
        record('Scale', '$96', 16),
      ),
      offers,
    ],
    [
      'it was renamed and got a field beside a new one with its values',
      list(
        record('Starter', '$0', 8),
        record('Solo', '$24', 12, flag),
        record('Team', '$24', 12),
        record('Scale', '$96', 16),
      ),
      offers,
    ],
  ])('takes no other record for one when %s', (_, after, source) => {
    // where nothing says which one it is, none is an answer too
    const nth = source === offers ? 0 : 1;
    const found = followed('plans.ts', source, after, '$24', nth);
    const line = found && after.split('\n')[found.line - 1]!;
    expect([null, 'Studio', 'Solo']).toContain(
      line && (/name: '(\w+)'/.exec(line)?.[1] ?? null),
    );
    expect(line ?? '').not.toContain('$30');
  });

  it.each([
    [
      'alone',
      list(
        record('Starter', '$0', 8),
        record('Solo', '$24', 12, flag),
        record('Scale', '$96', 16),
      ),
    ],
    [
      'with all the others, beside a new one',
      list(
        record('Starter', '$0', 8, flag),
        record('Solo', '$24', 12, flag),
        record('Team', '$48', 20),
        record('Scale', '$96', 16, flag),
      ),
    ],
  ])('finds a record that was renamed and got a field %s', (_, after) => {
    expect(studioIn(after)).toBe(record('Solo', '$24', 12, flag).trim());
  });

  it('keeps nothing of the text it remembers', () => {
    const secret = `const key = 'sk-live-1234';\n`;
    const { lines } = agreedOn(new Map([['plans.ts', secret + plans]]), []);
    expect(JSON.stringify(lines)).not.toMatch(/sk-live|Studio|222222/);
  });

  it('finds nothing without the lines it was seen among, unless the file is the same', () => {
    const sources = new Map([['plans.ts', plans]]);
    const ref = refTo(sources, scanLiterals('plans.ts', plans)[1]!);
    expect(new LiteralIndex(sources).relocate(ref)?.raw).toBe('#111111');
    const moved = new Map([['plans.ts', `\n${plans}`]]);
    expect(new LiteralIndex(moved).relocate(ref)).toBeNull();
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
    );
    expect([null, '700']).toContain(at?.raw ?? null);
  });
});
