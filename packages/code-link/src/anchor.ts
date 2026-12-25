// Re-finding a literal after the code moved.
//
// A binding names a literal by where it was when the contract was agreed.
// Code changes around it: lines are inserted, the value itself is edited,
// another value on the same line is edited. Its line alone does not say which
// literal it is, because the next record of a list or the next CSS rule has a
// line just like it. So the contract keeps the text it was agreed on, and
// today's text is matched to it line by line: a line is the same line when it
// has the same shape (every literal masked out) inside the same enclosing
// lines, and the lines around it say it is this one and not its twin. Where
// they do not say, the answer is "not found": nothing is written to a guess.

import { scanLiterals, type Literal } from './literals';
import type { LiteralRef } from './derive';

/** File → its text when the contract was agreed. */
export type AgreedSources = Readonly<Record<string, string>>;

const MASK = '␠';

/** A line of code with every literal in it masked, and one spelling of quotes. */
function lineShape(file: string, line: string): string {
  let out = line;
  for (const l of scanLiterals(file, line)
    .filter((l) => l.kind !== 'symbol') // part of a string that is masked whole
    .sort((a, b) => b.start - a.start))
    out = out.slice(0, l.start) + MASK + out.slice(l.end + l.unit.length);
  return out.replace(/["`]/g, "'");
}

interface Line {
  /** number in the file, 1 = the first */
  no: number;
  /** same id: the same text (`exact`) or masked text (`shape`) inside the same enclosing lines */
  exact: number;
  shape: number;
  /** same id: also the same lines beside it, so nothing tells two such lines apart */
  place: number;
}

type Intern = (key: string) => number;

function readLines(file: string, text: string, intern: Intern): Line[] {
  const lines: Array<Line & { indent: number; parent: number }> = [];
  const open: number[] = [];
  text.split('\n').forEach((full, i) => {
    const line = full.trim();
    if (!line) return;
    const indent = full.length - full.trimStart().length;
    while (open.length && lines[open.at(-1)!]!.indent >= indent) open.pop();
    const parent = open.at(-1) ?? -1;
    const inside = parent < 0 ? '' : lines[parent]!.shape;
    open.push(lines.length);
    lines.push({
      no: i + 1,
      exact: intern(`=${inside} ${line}`),
      shape: intern(`~${inside} ${lineShape(file, line)}`),
      place: 0,
      indent,
      parent,
    });
  });
  const beside = new Map<number, number[]>();
  for (const l of lines)
    beside.set(l.parent, [...(beside.get(l.parent) ?? []), l.exact]);
  const places = new Map(
    [...beside].map(([parent, all]) => [
      parent,
      intern(`@${lines[parent]?.exact ?? ''} ${all.join()}`),
    ]),
  );
  for (const l of lines) l.place = places.get(l.parent)!;
  return lines;
}

/** Twins past this many pairs to compare are not told apart. */
const MOST_PAIRS = 40_000;

/** Which line of `after` each line of `before` is; a line that cannot be told is absent. */
function matchLines(
  file: string,
  before: string,
  after: string,
): Map<number, number> {
  if (before === after)
    return new Map(before.split('\n').map((_, i) => [i + 1, i + 1]));
  const ids = new Map<string, number>();
  const intern: Intern = (key) => {
    const id = ids.get(key) ?? ids.size;
    ids.set(key, id);
    return id;
  };
  const olds = readLines(file, before, intern);
  const news = readLines(file, after, intern);
  const pairs = new Map<number, number>();
  const taken = new Set<number>();
  const pair = (i: number, j: number) => {
    pairs.set(i, j);
    taken.add(j);
  };

  /** Lines next to each other in both texts, up to two each way. */
  const around = (i: number, j: number, step: 1 | -1): number => {
    let same = 0;
    while (same < 2) {
      const a = i + step * (same + 1);
      const b = j + step * (same + 1);
      if (!olds[a] || !news[b]) break;
      // a line already told says so; one not told yet has to read the same
      const beside = pairs.has(a)
        ? pairs.get(a) === b
        : !taken.has(b) && olds[a].exact === news[b].exact;
      if (!beside) break;
      same++;
    }
    return same;
  };
  // its own text weighs more than one side of its surroundings
  const evidence = (i: number, j: number) =>
    (olds[i]!.exact === news[j]!.exact ? 3 : 0) +
    around(i, j, -1) +
    around(i, j, 1);

  const byShape = (lines: Line[]) => {
    const groups = new Map<number, number[]>();
    lines.forEach((l, i) =>
      groups.set(l.shape, [...(groups.get(l.shape) ?? []), i]),
    );
    return groups;
  };
  /** The lines that have a copy nothing tells them apart from. */
  const copies = (lines: Line[], at: number[]) => {
    const seen = new Map<string, number>();
    const key = (i: number) => `${lines[i]!.exact} ${lines[i]!.place}`;
    for (const i of at) seen.set(key(i), (seen.get(key(i)) ?? 0) + 1);
    return new Set(at.filter((i) => seen.get(key(i))! > 1));
  };
  const newGroups = byShape(news);
  interface Twins {
    from: number[];
    to: number[];
    /** lines that may be weighed, but are never the answer */
    vague: { from: ReadonlySet<number>; to: ReadonlySet<number> };
  }
  const twins: Twins[] = [];
  for (const [shape, from] of byShape(olds)) {
    const to = newGroups.get(shape) ?? [];
    // one such line then and one now
    if (from.length === 1 && to.length === 1) pair(from[0]!, to[0]!);
    // when one of several copies came or went, nothing says which
    else {
      const counted = from.length === to.length;
      twins.push({
        from,
        to,
        vague: {
          from: counted ? new Set() : copies(olds, from),
          to: counted ? new Set() : copies(news, to),
        },
      });
    }
  }

  // twins: a line is the one that it, and that it alone, has most in common
  // with; every line told apart is evidence for the lines beside it
  for (let found = true; found;) {
    found = false;
    for (const group of twins) {
      const { from, to } = group;
      if (!from.length || !to.length || from.length * to.length > MOST_PAIRS)
        continue;
      const best = (scores: number[]) => {
        const top = scores.reduce((a, b) => Math.max(a, b), 0);
        const at = scores.indexOf(top);
        return top > 0 && at === scores.lastIndexOf(top) ? at : -1;
      };
      const table = from.map((i) => to.map((j) => evidence(i, j)));
      const bestOld = to.map((_, b) => best(table.map((row) => row[b]!)));
      const told = table.flatMap((row, a) => {
        const b = best(row);
        if (b < 0 || bestOld[b] !== a) return [];
        const [i, j] = [from[a]!, to[b]!];
        return group.vague.from.has(i) || group.vague.to.has(j) ? [] : [[i, j]];
      });
      if (!told.length) continue;
      found = true;
      for (const [i, j] of told) pair(i!, j!);
      group.from = from.filter((i) => !pairs.has(i));
      group.to = to.filter((j) => !taken.has(j));
    }
  }
  return new Map([...pairs].map(([i, j]) => [olds[i]!.no, news[j]!.no]));
}

/** Most text a contract carries: it is one source file of the project itself. */
const MOST_AGREED_TEXT = 256 * 1024;

/** The texts of `files` a contract keeps, small files first while they fit. */
export function agreedSources(
  files: Iterable<string>,
  texts: ReadonlyMap<string, string>,
): AgreedSources {
  const known = [...new Set(files)]
    .flatMap((file) => {
      const text = texts.get(file);
      return text === undefined ? [] : [[file, text] as const];
    })
    .sort((a, b) => a[1].length - b[1].length);
  let size = 0;
  return Object.fromEntries(
    known.filter(([, text]) => (size += text.length) <= MOST_AGREED_TEXT),
  );
}

/** Literals of a set of source texts, scanned once per text. */
export class LiteralIndex {
  private readonly scanned = new Map<string, Literal[]>();
  private readonly matched = new Map<string, Map<number, number>>();
  private readonly texts: ReadonlyMap<string, string>;
  private readonly agreed: AgreedSources;

  /** `agreed`: the texts the references of a contract were taken from. */
  constructor(texts: ReadonlyMap<string, string>, agreed: AgreedSources = {}) {
    this.texts = texts;
    this.agreed = agreed;
  }

  literalsOf(file: string): Literal[] {
    let lits = this.scanned.get(file);
    if (!lits) {
      const text = this.texts.get(file);
      lits = text === undefined ? [] : scanLiterals(file, text);
      this.scanned.set(file, lits);
    }
    return lits;
  }

  /** Which literal of its line `l` is (0 = the first), in these texts. */
  ordinal(l: Pick<Literal, 'file' | 'line' | 'start'>): number {
    return this.literalsOf(l.file)
      .filter((x) => x.line === l.line)
      .sort((a, b) => a.start - b.start)
      .findIndex((x) => x.start === l.start);
  }

  /**
   * The literal a reference names in THESE texts; null when it is gone, or
   * when more than one literal could be it.
   */
  relocate(ref: LiteralRef): Literal | null {
    if (ref.lost) return null;
    const before = this.agreed[ref.file];
    const after = this.texts.get(ref.file);
    if (after === undefined) return null;
    if (before === undefined || ref.ordinal === undefined)
      return this.relocateByLine(ref);
    // a contract merged from two versions can hold a reference and a text that
    // were never agreed together
    const line = before.split('\n')[ref.line - 1] ?? '';
    if (line.trim().slice(0, 160) !== ref.context) return null;
    let lines = this.matched.get(ref.file);
    if (!lines) {
      lines = matchLines(ref.file, before, after);
      this.matched.set(ref.file, lines);
    }
    const now = lines.get(ref.line);
    return (
      this.literalsOf(ref.file).find(
        (l) =>
          l.line === now &&
          l.kind === ref.kind &&
          this.ordinal(l) === ref.ordinal,
      ) ?? null
    );
  }

  /**
   * With no agreed text there is only the line itself to go by. It is the same
   * line when it reads the same, or when it is the only line of its shape and
   * other values on it vouch for the one that changed.
   */
  private relocateByLine(ref: LiteralRef): Literal | null {
    const shape = lineShape(ref.file, ref.context);
    const own = (l: Pick<Literal, 'context' | 'raw'>) =>
      l.context.replace(l.raw, MASK);
    const alike = this.literalsOf(ref.file).filter(
      (l) =>
        l.kind === ref.kind &&
        (ref.ordinal === undefined
          ? own(l) === own(ref)
          : this.ordinal(l) === ref.ordinal &&
            lineShape(l.file, l.context) === shape),
    );
    const same = alike.filter((l) => l.context === ref.context);
    if (same.length) return same.length === 1 ? same[0]! : null;
    const [only] = alike;
    if (!only || alike.length > 1) return null;
    const others = scanLiterals(ref.file, ref.context).filter(
      (l) => l.kind !== 'symbol',
    );
    const vouched = others.length > 1 && own(only) === own(ref);
    return only.raw === ref.raw || vouched ? only : null;
  }
}
