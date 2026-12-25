import { describe, expect } from 'vitest';
import { fc, it } from '@fast-check/vitest';
import { LiteralIndex } from '../../src/anchor';
import { scanLiterals } from '../../src/literals';
import { agreedOn, refTo } from '../_linked';

/**
 * A reference finds its own literal in the edited source or nothing. Every
 * record carries a mark that no edit changes and the matcher cannot read (the
 * mark is a comment only the test looks at), so a wrong answer is seen even
 * when the wrong record holds the same value.
 */

interface Row {
  mark: number;
  name: string;
  size: number;
}

const names = ['Starter', 'Studio', 'Scale'];
const row = (mark: number) =>
  fc.record({
    mark: fc.constant(mark),
    name: fc.constantFrom(...names),
    size: fc.integer({ min: 1, max: 4 }),
  });
const rows = (from: number, max: number) =>
  fc
    .integer({ min: 0, max })
    .chain((n) =>
      fc.tuple(...Array.from({ length: n }, (_, i) => row(from + i))),
    );

type Edit =
  | { kind: 'insert'; at: number; rows: Row[] }
  | { kind: 'remove'; at: number }
  | { kind: 'set'; at: number; size: number };

const edit: fc.Arbitrary<(next: number) => fc.Arbitrary<Edit>> = fc.constant(
  (next) =>
    fc.oneof(
      fc.record({
        kind: fc.constant('insert' as const),
        at: fc.nat(8),
        rows: rows(next, 2),
      }),
      fc.record({ kind: fc.constant('remove' as const), at: fc.nat(8) }),
      fc.record({
        kind: fc.constant('set' as const),
        at: fc.nat(8),
        size: fc.integer({ min: 1, max: 4 }),
      }),
    ),
);

const apply = (list: Row[], e: Edit): Row[] => {
  if (e.kind === 'insert')
    return [...list.slice(0, e.at), ...e.rows, ...list.slice(e.at)];
  if (e.kind === 'remove') return list.filter((_, i) => i !== e.at);
  return list.map((r, i) => (i === e.at ? { ...r, size: e.size } : r));
};

const layouts: Array<{
  name: string;
  file: string;
  print: (r: Row) => string[];
}> = [
  {
    name: 'records of a list',
    file: 'rows.ts',
    print: (r) => [`  { name: '${r.name}', size: ${r.size} },`],
  },
  {
    name: 'rules of a stylesheet',
    file: 'rows.css',
    print: (r) => [
      `.${r.name} {`,
      `  gap: 1px;`,
      `  padding: ${r.size}px;`,
      `}`,
    ],
  },
];

const program = (list: Row[], head: string[], print: (r: Row) => string[]) => {
  const lines = [...head, 'const rows = ['];
  const lineOf = new Map<number, number>();
  for (const r of list) {
    const printed = print(r);
    lineOf.set(r.mark, lines.length + (printed.length === 1 ? 1 : 3));
    lines.push(...printed);
  }
  return { text: [...lines, '];', ''].join('\n'), lineOf };
};

const refsIn = (sources: ReadonlyMap<string, string>) =>
  [...sources].flatMap(([file, text]) =>
    scanLiterals(file, text)
      .filter((l) => l.kind !== 'symbol')
      .map((l) => refTo(sources, l)),
  );

describe.each(layouts)('a reference into $name', ({ file, print }) => {
  const sizeAt = (text: string, line: number) =>
    scanLiterals(file, text)
      .filter((l) => l.line === line && l.kind === 'number')
      .at(-1)!;

  it.prop([
    rows(0, 6).filter((r) => r.length > 0),
    fc.array(fc.constantFrom(`import a from 'a';`, `// a note`), {
      maxLength: 3,
    }),
  ])('is found again after lines are inserted above', (list, head) => {
    const before = program(list, [], print);
    const after = program(list, head, print);
    const sources = new Map([[file, before.text]]);
    for (const r of list) {
      const l = sizeAt(before.text, before.lineOf.get(r.mark)!);
      const now = new LiteralIndex(
        new Map([[file, after.text]]),
        agreedOn(sources, refsIn(sources)),
      ).relocate(refTo(sources, l));
      expect(now?.line).toBe(after.lineOf.get(r.mark));
    }
  });

  it.prop([
    rows(0, 6).filter((r) => r.length > 0),
    edit.chain((of) => of(100)),
  ])('names its own record or nothing after one edit', (list, change) => {
    const before = program(list, [], print);
    const edited = apply(list, change);
    const after = program(edited, [], print);
    const sources = new Map([[file, before.text]]);
    const index = new LiteralIndex(
      new Map([[file, after.text]]),
      agreedOn(sources, refsIn(sources)),
    );
    for (const r of list) {
      const l = sizeAt(before.text, before.lineOf.get(r.mark)!);
      const now = index.relocate(refTo(sources, l));
      if (!now) continue;
      const own = after.lineOf.get(r.mark);
      if (now.line === own) continue;
      // another record: only when the text itself cannot tell the two apart
      const other = edited.find((x) => after.lineOf.get(x.mark) === now.line)!;
      expect(`${other.name} ${other.size}`).toBe(`${r.name} ${r.size}`);
    }
  });
});
