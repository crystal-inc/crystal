// Finding a literal again after the code changed.
//
// A binding names a literal by where it was when the contract was agreed. Code
// changes around it: lines are inserted, a block is wrapped or moved, a record
// gains a field, the value itself is edited. Its line alone does not say which
// literal it is, because the next record of a list or the next CSS rule has a
// line just like it. So the contract remembers every line of the files it
// points into (as hashes, never as text) and today's text is matched to them as
// a tree of lines: a block is known by the names in it, a line by its block and
// by the lines beside it. Where two answers are as good, there is none.

import { ContractFormatError } from './contractFormat';
import { scanLiterals, type Literal } from './literals';
import type { LiteralRef } from './derive';

/**
 * What a contract remembers of a text: one entry per line, `''` for a blank
 * one, otherwise its indent, whether it names something, and the hashes of its
 * shape (every value masked) and of all of it. No entries: the file was too
 * long to remember, and only the unchanged file is known again.
 */
type LineMemory = readonly string[];

/** File → version of its text (`textVersion`) → its lines. */
export type AgreedLines = Readonly<
  Record<string, Readonly<Record<string, LineMemory>>>
>;

/** What `LiteralIndex` reads of a contract. */
export interface Agreed {
  readonly lines: AgreedLines;
  readonly bindings: ReadonlyArray<{ readonly literal: LiteralRef }>;
  readonly tokens: ReadonlyArray<{ readonly literal: LiteralRef }>;
}

/** A short hash (53 bits), the same on every platform. */
function hash(text: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x9e3779b1);
    b = Math.imul(b ^ c, 0x5f356495);
  }
  a =
    Math.imul(a ^ (a >>> 16), 0x85ebca6b) ^
    Math.imul(b ^ (b >>> 13), 0xc2b2ae35);
  b =
    Math.imul(b ^ (b >>> 16), 0x85ebca6b) ^
    Math.imul(a ^ (a >>> 13), 0xc2b2ae35);
  return (0x100000000 * (b & 0x1fffff) + (a >>> 0)).toString(36);
}

/** The same for two texts when they are the same but for their line ends. */
export const textVersion = (text: string): string =>
  hash(text.replaceAll('\r\n', '\n'));

// ---- one line

/** Words that say nothing of which line it is. */
const GENERIC = new Set(
  (
    'return const let var function export default import from async await new this null undefined ' +
    'true false else for while switch case break type interface extends public private static final val fun func struct class override some View body ' +
    'style className key children props div span section main article header footer nav button input form label img svg path ' +
    'width height color background padding margin border display position flex grid gap'
  ).split(' '),
);
const DECLARATION = /^\s*[\w-]+\??\s*:\s*[^{]*$/;

/**
 * Whether a line names something, so that finding it again says which block this
 * is: a text, a selector, a call. A line of sizes and colours, or `return (`,
 * does not: the next block has the same.
 */
function names(masked: string, literals: readonly Literal[]): boolean {
  if (literals.some((l) => l.kind === 'string' && /\p{L}{2}/u.test(l.raw)))
    return true;
  if (literals.length > 0 || DECLARATION.test(masked)) return false;
  return (masked.match(/[.#]?[A-Za-z_$][\w$-]{2,}/g) ?? []).some(
    (word) => !GENERIC.has(word),
  );
}

const MASK = '␠';
/** One spelling for what a formatter changes: quotes, spaces, the end of a line. */
const plain = (line: string) =>
  line
    .replace(/["`]/g, "'")
    .replace(/\s+/g, ' ')
    .replace(/[,;\s]+$/, '')
    .trim();

/** Literals of a text by line, the names of a class list left out: the list is masked whole. */
function valuesByLine(literals: readonly Literal[]): Map<number, Literal[]> {
  const byLine = new Map<number, Literal[]>();
  for (const l of [...literals].sort((a, b) => a.start - b.start))
    if (l.kind !== 'symbol') {
      const line = byLine.get(l.line);
      if (line) line.push(l);
      else byLine.set(l.line, [l]);
    }
  return byLine;
}

function rememberLines(
  text: string,
  values: ReadonlyMap<number, Literal[]>,
): string[] {
  return text.split('\n').map((full, i) => {
    if (!full.trim()) return '';
    const here = values.get(i + 1) ?? [];
    let masked = '';
    let at = 0;
    for (const l of here) {
      const start = l.col - 1;
      masked += full.slice(at, start) + MASK;
      at = start + (l.end - l.start) + l.unit.length;
    }
    masked += full.slice(at);
    const indent = full.length - full.trimStart().length;
    return `${indent}${names(masked, here) ? '!' : ' '}${hash(plain(masked))} ${hash(plain(full))}`;
  });
}

/**
 * The name a value is written under on its line, and which value under that name
 * it is (`padding: 48px 32px` holds `padding/0` and `padding/1`). It outlives a
 * field added beside it. Null when the line has that name twice.
 */
function slots(line: readonly Literal[], text: string): Array<string | null> {
  let name = '';
  let nth = 0;
  let from = (line[0]?.start ?? 0) - (line[0]?.col ?? 1) + 1;
  const all = line.map((l) => {
    const before = text.slice(from, l.start);
    from = l.end + l.unit.length;
    const own =
      l.quote === ''
        ? '>'
        : (/([A-Za-z_$][\w$-]*)["']?\s*[:=(]\s*[^\w]*$/.exec(before)?.[1] ??
          /([A-Za-z_$][\w$-]*)[^\w$]*$/.exec(before)?.[1]);
    if (own) {
      name = own;
      nth = 0;
    } else nth++;
    return `${name}/${nth}`;
  });
  return all.map((s) => (all.indexOf(s) === all.lastIndexOf(s) ? s : null));
}

// ---- a text as a tree of lines

interface Line {
  /** number in the file, 1 = the first; 0 for the file itself */
  no: number;
  parent: Line | null;
  /** place among its parent's lines */
  at: number;
  children: Line[];
  shape: string;
  exact: string;
  named: boolean;
  /** the line and everything in it */
  whole: string;
  /** the line it is in the other text */
  pair: Line | null;
}

function readTree(lines: LineMemory): Line {
  const line = (no: number, parent: Line | null): Line => ({
    no,
    parent,
    at: parent?.children.length ?? 0,
    children: [],
    shape: '',
    exact: '',
    named: false,
    whole: '',
    pair: null,
  });
  const file = line(0, null);
  const open: Array<{ line: Line; indent: number }> = [
    { line: file, indent: -1 },
  ];
  lines.forEach((entry, i) => {
    const m = /^(\d+)([! ])(\w+) (\w+)$/.exec(entry);
    if (!m) return;
    const indent = Number(m[1]);
    while (open.at(-1)!.indent >= indent) open.pop();
    const parent = open.at(-1)!.line;
    const l = line(i + 1, parent);
    l.named = m[2] === '!';
    l.shape = m[3]!;
    l.exact = m[4]!;
    parent.children.push(l);
    open.push({ line: l, indent });
  });
  const sum = (l: Line): string =>
    (l.whole = l.children.length
      ? hash([l.exact, ...l.children.map(sum)].join())
      : l.exact);
  sum(file);
  return file;
}

function* below(l: Line): Generator<Line> {
  for (const c of l.children) {
    yield c;
    yield* below(c);
  }
}

const group = <T>(items: Iterable<T>, keyOf: (item: T) => string) => {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    const known = groups.get(key);
    if (known) known.push(item);
    else groups.set(key, [item]);
  }
  return groups;
};

/** Most pairs of lines compared by content in one place; a longer list alike all through is not told apart. */
const MOST_COMPARED = 40_000;

/** Values of an agreed line that a contract points at. */
type Known = ReadonlyArray<{ slot?: string; raw: string; kind: string }>;

/**
 * Which line of `after` each line of `before` is; a line that cannot be told is
 * absent. `known`: the values the contract holds on a line of `before`; `now`:
 * the values on a line of `after`.
 */
function matchLines(
  before: LineMemory,
  after: LineMemory,
  known: (line: number) => Known,
  now: (line: number) => Known,
): Map<number, number> {
  const old = readTree(before);
  const fresh = readTree(after);
  const pair = (o: Line, n: Line) => {
    o.pair = n;
    n.pair = o;
  };
  /** Blocks that read the same all through. */
  const pairWhole = (o: Line, n: Line) => {
    if (o.pair || n.pair) return;
    pair(o, n);
    o.children.forEach((c, i) => pairWhole(c, n.children[i]!));
  };
  const free = (lines: readonly Line[]) => lines.filter((l) => !l.pair);
  pair(old, fresh);

  // a block found once in both texts is the same block, wherever it moved
  const blocks = (file: Line) =>
    group(
      [...below(file)].filter((l) => l.children.length > 0),
      (l) => l.whole,
    );
  const freshBlocks = blocks(fresh);
  for (const [whole, [o, ...more]] of blocks(old)) {
    const [n, ...others] = freshBlocks.get(whole) ?? [];
    if (!o || !n || more.length || others.length) continue;
    if (o.named || [...below(o)].some((l) => l.named)) pairWhole(o, n);
  }

  /** The line pairs of a list whose lines (`keyOf`) are there once in both. */
  const pairOnce = (
    from: readonly Line[],
    to: readonly Line[],
    keyOf: (l: Line) => string,
    sure: (o: Line, n: Line) => boolean = () => true,
  ) => {
    const theirs = group(to, keyOf);
    for (const [key, [o, ...more]] of group(from, keyOf)) {
      const [n, ...others] = theirs.get(key) ?? [];
      if (!o || !n || more.length || others.length || o.pair || n.pair)
        continue;
      if (sure(o, n)) pair(o, n);
    }
  };

  /** Pairs by what only the two of them have in common; one that points two ways has no pair. */
  const pairByEvidence = (
    from: readonly Line[],
    to: readonly Line[],
    evidence: (l: Line, side: 'old' | 'new') => Iterable<string>,
  ) => {
    const holders = (lines: readonly Line[], side: 'old' | 'new') => {
      const by = new Map<string, Set<Line>>();
      for (const l of lines)
        for (const e of evidence(l, side))
          by.set(e, (by.get(e) ?? new Set()).add(l));
      return by;
    };
    const theirs = holders(to, 'new');
    const votes = new Map<Line, Set<Line>>();
    const vote = (l: Line, m: Line) =>
      votes.set(l, (votes.get(l) ?? new Set()).add(m));
    for (const [e, ours] of holders(from, 'old')) {
      const others = theirs.get(e);
      if (ours.size !== 1 || others?.size !== 1) continue;
      const [[o], [n]] = [[...ours], [...others]];
      vote(o!, n!);
      vote(n!, o!);
    }
    for (const o of from) {
      const [n, ...more] = votes.get(o) ?? [];
      if (!n || more.length || votes.get(n)!.size > 1 || o.pair || n.pair)
        continue;
      if (o.children.length > 0 !== n.children.length > 0) continue;
      // a record may have got another name, and a new one the name it had
      if (belong(o, n, [from, to])) pair(o, n);
    }
  };
  const namesIn = function* (l: Line) {
    if (l.named) yield l.exact;
    for (const c of below(l)) if (c.named) yield c.exact;
  };
  const valuesIn = (l: Line, side: 'old' | 'new') =>
    [l, ...below(l)].flatMap((x) => (side === 'old' ? known : now)(x.no));
  const textsIn = (l: Line, side: 'old' | 'new') =>
    valuesIn(l, side)
      .filter((v) => v.kind === 'string' && /\p{L}{2}/u.test(v.raw))
      .map((v) => v.raw);

  /** What lines are compared by: the names in one, and its parts, each as often as it is there. */
  const marks = (names: Iterable<string>, parts: readonly string[]) => ({
    names: new Set(names),
    parts: group(parts, (part) => part),
    size: parts.length,
  });
  const once = (read: (l: Line) => ReturnType<typeof marks>) => {
    const seen = new Map<Line, ReturnType<typeof marks>>();
    return (l: Line) => {
      const found = seen.get(l) ?? read(l);
      seen.set(l, found);
      return found;
    };
  };
  const blockMarks = once((l) =>
    marks(
      namesIn(l),
      [...below(l)].map((x) => x.exact),
    ),
  );
  /** The values of a line under their names; one without a name is like no other. */
  const valueMarks = (side: 'old' | 'new') =>
    once((l) =>
      marks(
        textsIn(l, side),
        valuesIn(l, side).map((v) => `${v.slot ?? side} ${v.raw}`),
      ),
    );
  const oldValues = valueMarks('old');
  const newValues = valueMarks('new');
  /** What of `o` is in `n`: a block by its lines, a line by the values the contract holds on it. */
  const inCommon = (o: Line, n: Line) => {
    const block = o.children.length > 0;
    const ours = block ? blockMarks(o) : oldValues(o);
    const theirs = block ? blockMarks(n) : newValues(n);
    let parts = 0;
    for (const [part, all] of ours.parts)
      parts += Math.min(all.length, theirs.parts.get(part)?.length ?? 0);
    return {
      parts,
      names: [...ours.names].filter((name) => theirs.names.has(name)),
      // half of the lines of two blocks, or most of the values of a line
      alike:
        block === n.children.length > 0 &&
        (block
          ? parts * 2 >= Math.max(ours.size, theirs.size)
          : parts * 2 > ours.size),
    };
  };
  /**
   * Whether two lines of a list are each other's match and nobody else's: no
   * line still free has a name of `o` that `n` lacks, or more of the rest, and
   * none of those beside them (`beside`) has as much. A record that got a field
   * reads otherwise than before, and a new one next to it just as the old one did.
   */
  const belong = (
    o: Line,
    n: Line,
    [from, to]: readonly [readonly Line[], readonly Line[]],
    beside: readonly Line[] = [],
  ) => {
    const compare = (a: Line, b: Line) => {
      const { parts, names } = inCommon(a, b);
      // one that reads the same is nearer than one that has all of it and more
      const same = Number(a.exact === b.exact) + Number(a.whole === b.whole);
      return { kept: parts + same, names };
    };
    const own = compare(o, n);
    const nearer = (x: Line, { kept, names }: typeof own) =>
      kept > own.kept ||
      names.some((name) => !own.names.includes(name)) ||
      (kept > 0 &&
        kept === own.kept &&
        names.length === own.names.length &&
        beside.includes(x));
    return (
      !to.some((x) => !x.pair && x !== n && nearer(x, compare(o, x))) &&
      !from.some((x) => !x.pair && x !== o && nearer(x, compare(x, n)))
    );
  };

  const kindOf = (l: Line) => `${l.children.length > 0} ${l.shape}`;
  const pairChildren = (o: Line, n: Line) => {
    const from = o.children;
    const to = n.children;
    // copies that nothing tells apart keep their order while none came or went
    const theirs = group(free(to), (l) => l.whole);
    for (const [whole, ours] of group(free(from), (l) => l.whole)) {
      const same = theirs.get(whole) ?? [];
      if (same.length === ours.length)
        ours.forEach((l, i) => pairWhole(l, same[i]!));
    }
    pairOnce(from, to, (l) => l.exact);
    // the one record with a flag may be another one than before
    pairOnce(from, to, kindOf, (o, n) => belong(o, n, [from, to]));
    const inner = (lines: readonly Line[]) =>
      lines.filter((l) => l.children.length > 0);
    pairByEvidence(inner(from), inner(to), namesIn);
    const single = (lines: readonly Line[]) =>
      lines.filter((l) => l.children.length === 0);
    // a record that a formatter broke into lines has its text too
    const broken = free(inner(to));
    pairByEvidence(single(from), [...single(to), ...broken], textsIn);

    // a line between the same neighbours in both texts
    const gaps = (lines: readonly Line[], idOf: (l: Line) => string) => {
      const keys = new Map<Line, string>();
      let last = '';
      let waiting: Line[] = [];
      const close = (next: string) => {
        for (const l of waiting) keys.set(l, `${last}|${next}`);
        waiting = [];
        last = next;
      };
      for (const l of lines) {
        if (l.pair) close(idOf(l));
        else waiting.push(l);
      }
      close('');
      return keys;
    };
    const ourGaps = gaps(from, (l) => String(l.no));
    const theirGaps = gaps(to, (l) => String(l.pair!.no));
    const gapOf = (l: Line) => ourGaps.get(l) ?? theirGaps.get(l)!;
    const theirsIn = group(free(to), gapOf);
    for (const [gap, ours] of group(free(from), gapOf)) {
      const others = theirsIn.get(gap);
      if (!others) continue;
      pairInGap(
        ours,
        others,
        ours.length === from.length && others.length === to.length,
        [from, to],
      );
    }
  };
  const pairInGap = (
    ours: Line[],
    others: Line[],
    allOfThem: boolean,
    lists: readonly [readonly Line[], readonly Line[]],
  ) => {
    const theirs = group(others, kindOf);
    for (const [kind, [o, ...more]] of group(ours, kindOf)) {
      const [n, ...rest] = theirs.get(kind) ?? [];
      if (!o || !n || more.length || rest.length) continue;
      if (belong(o, n, lists, [...ours, ...others])) pair(o, n);
    }
    // every record of a list changed the same way
    if (
      allOfThem &&
      ours.length === others.length &&
      new Set(ours.map(kindOf)).size === 1 &&
      new Set(others.map(kindOf)).size === 1
    )
      ours.forEach((l, i) => {
        const n = others[i]!;
        if (!l.pair && !n.pair && belong(l, n, lists)) pair(l, n);
      });
    const left = free(ours);
    const right = free(others);
    if (left.length * right.length > MOST_COMPARED) return;
    for (const o of left) {
      const n = right.find(
        (x) =>
          !x.pair &&
          inCommon(o, x).alike &&
          belong(o, x, lists, [...ours, ...others]),
      );
      if (n) pair(o, n);
    }
  };

  /** A block whose content was found elsewhere is the block around that content. */
  const pairAround = (o: Line) => {
    const homes = new Set<Line>();
    for (const c of o.children)
      if (c.pair && (c.named || c.children.length)) homes.add(c.pair.parent!);
    if (homes.size !== 1) return;
    let [home] = homes;
    // with another block put around the content, it is the one that reads the same
    for (let l = home!.parent; l; l = l.parent)
      if (l.exact === o.exact && !l.pair) home = l;
    if (home && !home.pair) pair(o, home);
  };

  const olds = [...below(old)];
  const freshes = [...below(fresh)];
  const visited = new Map<Line, number>();
  for (let changed = true; changed;) {
    changed = false;
    for (const o of [old, ...olds]) {
      if (!o.pair || !o.children.length || !o.pair.children.length) continue;
      // again only when something in it was found meanwhile
      const left = free(o.children).length;
      if (left === 0 || visited.get(o) === left) continue;
      pairChildren(o, o.pair);
      visited.set(o, free(o.children).length);
      changed = true;
    }
    if (changed) continue;
    const count = olds.filter((l) => l.pair).length;
    // blocks that were wrapped or moved: by their own line, then by their content
    pairOnce(
      olds.filter((l) => l.named && l.children.length > 0),
      freshes.filter((l) => l.named && l.children.length > 0),
      (l) => l.exact,
    );
    for (const o of olds) if (!o.pair && o.children.length) pairAround(o);
    changed = olds.filter((l) => l.pair).length > count;
  }
  return new Map(
    olds.flatMap((l) => (l.pair ? [[l.no, l.pair.no] as const] : [])),
  );
}

// ---- the texts of a contract

/** Most lines a contract remembers: it is one JSON file of the project itself. */
const MOST_LINES = 12_000;

/** Most versions of one file: each is kept for the references last seen in it. */
const MOST_VERSIONS = 4;

/**
 * What `refs` need remembered: the lines of every version one of them was last
 * seen in, today's (`texts`) and those `known` before. A reference whose text is
 * gone for now is found again when it comes back.
 */
export function linesFor(
  refs: ReadonlyArray<Pick<LiteralRef, 'file' | 'seen'>>,
  known: AgreedLines,
  texts: ReadonlyMap<string, string>,
): AgreedLines {
  const today = agreedLines(new Set(refs.map((r) => r.file)), texts);
  const out: Record<string, Record<string, LineMemory>> = {};
  for (const [file, own] of group(refs, (r) => r.file)) {
    const seen = new Set(own.map((r) => r.seen));
    out[file] = Object.fromEntries(
      Object.entries({ ...known[file], ...today[file] })
        .filter(([version]) => seen.has(version))
        .slice(-MOST_VERSIONS),
    );
  }
  return out;
}

/** What a contract remembers of `files`, short files first while they fit. */
export function agreedLines(
  files: Iterable<string>,
  texts: ReadonlyMap<string, string>,
): AgreedLines {
  let size = 0;
  return Object.fromEntries(
    [...new Set(files)]
      .flatMap((file) => {
        const text = texts.get(file);
        return text === undefined ? [] : [{ file, text }];
      })
      .sort((a, b) => a.text.length - b.text.length)
      .map(({ file, text }) => {
        const lines = rememberLines(
          text,
          valuesByLine(scanLiterals(file, text)),
        );
        size += lines.length;
        return [file, { [textVersion(text)]: size <= MOST_LINES ? lines : [] }];
      }),
  );
}

interface Scanned {
  byLine: Map<number, Literal[]>;
  lines: LineMemory;
  version: string;
  text: string;
  /** the lines as a tree, by number, once asked for */
  tree?: Map<number, Line>;
}

const shapeOf = (entry: string | undefined) => entry?.split(/[! ]/)[1];

/** The literals of a set of source texts, and where those of a contract are among them. */
export class LiteralIndex {
  private readonly scanned = new Map<string, Scanned | null>();
  private readonly matched = new Map<string, Map<number, number> | null>();
  private readonly texts: ReadonlyMap<string, string>;
  private readonly agreed: Agreed;

  constructor(
    texts: ReadonlyMap<string, string>,
    agreed: Agreed = { lines: {}, bindings: [], tokens: [] },
  ) {
    if (!agreed.lines)
      throw new ContractFormatError(
        'The link between this design and its code does not say where its constants were',
      );
    this.texts = texts;
    this.agreed = agreed;
  }

  private scan(file: string): Scanned | null {
    let scanned = this.scanned.get(file);
    if (scanned === undefined) {
      const text = this.texts.get(file);
      if (text === undefined) scanned = null;
      else {
        const byLine = valuesByLine(scanLiterals(file, text));
        const lines = rememberLines(text, byLine);
        scanned = { byLine, lines, version: textVersion(text), text };
      }
      this.scanned.set(file, scanned);
    }
    return scanned;
  }

  /** What says where a literal of these texts is, for a reference to it. */
  placeOf(
    l: Pick<Literal, 'file' | 'line' | 'start'>,
  ): Pick<LiteralRef, 'seen' | 'ordinal' | 'slot'> | null {
    const scanned = this.scan(l.file);
    const line = scanned?.byLine.get(l.line);
    const ordinal = line?.findIndex((x) => x.start === l.start) ?? -1;
    if (!scanned || !line || ordinal < 0) return null;
    const slot = slots(line, scanned.text)[ordinal];
    return { seen: scanned.version, ordinal, ...(slot ? { slot } : {}) };
  }

  /**
   * The lines of the record a literal is in: the nearest block, or line, that
   * has one like it beside it (another entry of a list, an element written
   * again), or else the literal's own line.
   */
  recordOf(l: Pick<Literal, 'file' | 'line'>): [number, number] {
    const scanned = this.scan(l.file);
    if (!scanned) return [l.line, l.line];
    if (!scanned.tree) {
      scanned.tree = new Map();
      for (const line of below(readTree(scanned.lines)))
        scanned.tree.set(line.no, line);
    }
    for (let at = scanned.tree.get(l.line); at?.parent; at = at.parent) {
      const { shape, children, no } = at;
      const alike = at.parent.children.some(
        (x) =>
          x.no !== no &&
          x.shape === shape &&
          x.children.length > 0 === children.length > 0,
      );
      if (alike) return [no, Math.max(no, ...[...below(at)].map((x) => x.no))];
    }
    return [l.line, l.line];
  }

  private lineNow(
    ref: LiteralRef,
    scanned: Scanned,
  ): Map<number, number> | null {
    const key = `${ref.seen} ${ref.file}`;
    let lines = this.matched.get(key);
    if (lines === undefined) {
      const before = this.agreed.lines[ref.file]?.[ref.seen];
      const known = group(
        [...this.agreed.bindings, ...this.agreed.tokens]
          .map((b) => b.literal)
          .filter((r) => r.file === ref.file && r.seen === ref.seen),
        (r) => String(r.line),
      );
      lines = before?.length
        ? matchLines(
            before,
            scanned.lines,
            (no) => known.get(String(no)) ?? [],
            (no) => {
              const line = scanned.byLine.get(no) ?? [];
              const names = slots(line, scanned.text);
              return line.map((l, i) => ({
                raw: l.raw,
                kind: l.kind,
                ...(names[i] ? { slot: names[i] } : {}),
              }));
            },
          )
        : null;
      this.matched.set(key, lines);
    }
    return lines;
  }

  /**
   * The literal a reference names in THESE texts; null when it is gone, when
   * more than one could be it, or when nothing remembers where it was.
   */
  relocate(ref: LiteralRef): Literal | null {
    const scanned = this.scan(ref.file);
    if (!scanned) return null;
    const on = (no: number) => scanned.byLine.get(no) ?? [];
    const ofKind = (l: Literal | undefined) =>
      l && l.kind === ref.kind ? l : null;
    if (scanned.version === ref.seen) return ofKind(on(ref.line)[ref.ordinal]);
    const no = this.lineNow(ref, scanned)?.get(ref.line);
    if (no === undefined) return null;
    const line = on(no);
    const before = this.agreed.lines[ref.file]?.[ref.seen]?.[ref.line - 1];
    // the same line but for its values; otherwise by the name it is written under
    if (shapeOf(before) === shapeOf(scanned.lines[no - 1]))
      return ofKind(line[ref.ordinal]);
    if (!ref.slot) return null;
    return ofKind(line[slots(line, scanned.text).indexOf(ref.slot)]);
  }
}
