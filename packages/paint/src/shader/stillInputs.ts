import { resolveProgramInputs } from '../program';
import type { ProgramDefinition, ProgramInputValue } from '../types';
import { parseShader, type Expr, type Stmt } from './glslSyntax';
import { ShaderNames, type ShaderName } from './shaderNames';

/** Sets of inputs, as bits in their order: something holds once all of one set are 0. */
type Sets = readonly number[];
const NEVER: Sets = [];
const ALWAYS: Sets = [0];
const MOST_SETS = 8;

/**
 * Sizes are in decades: how many powers of ten above 1. A clock of 1e7 seconds is still a finite
 * float after factors of 31 decades together.
 */
const CLOCK = 7;
const MOST_DECADES = 31;
/** What comes from outside: an input as `holdsStill` limits it, a size, the point drawn. */
const GIVEN = 6;
const LARGEST = 10 ** GIVEN;
const SMALLEST = Math.fround(10 ** -GIVEN);
const DOUBLE = Math.log10(2);
/** What a built-in function can add to the largest it is given: four times as much, at most. */
const FEW = 0.7;

const FLOATS = /^(?:float[234]?|vec[234])$/;
/** Never above 4, whatever they are given. */
const SMALL =
  /^(?:sin|cos|atan|fract|step|smoothstep|saturate|sign|normalize)$/;
const LIKE_LARGEST =
  /^(?:float\dx\d|mat\d|abs|radians|floor|ceil|min|max|clamp|length|mod)$/;
/**
 * The clock is followed through these: a compiler moves factors past them, or gets back what went
 * in from a sum, as `fract(x) + floor(x)` is x. The other half of such a sum is in `ENDS`.
 */
const PASSES =
  /^(?:float[234]?|vec[234]|radians|abs|min|max|clamp|floor|ceil|dot|length|distance)$/;
const ENDS = /^(?:sin|cos|fract|mod|saturate|step)$/;

const COMPARE: Readonly<Record<string, (a: number, b: number) => boolean>> = {
  '>': (a, b) => a > b,
  '<': (a, b) => a < b,
  '>=': (a, b) => a >= b,
  '<=': (a, b) => a <= b,
  '==': (a, b) => a === b,
  '!=': (a, b) => a !== b,
};

const either = (sets: readonly Sets[]): Sets => {
  const all = [...new Set(sets.flat())];
  return all
    .filter((set) => !all.some((less) => less !== set && (less & set) === less))
    .slice(0, MOST_SETS);
};
const every = (sets: readonly Sets[]): Sets =>
  sets.reduce(
    (a, b) => either(a.map((x) => b.map((y) => x | y))),
    sets.length ? ALWAYS : NEVER,
  );
/** Whether a number is as large as `holdsStill` lets an input be. */
const isPlain = (v: number) =>
  v === 0 || (Math.abs(v) >= SMALLEST && Math.abs(v) <= LARGEST);
const sum = (list: readonly number[]) => list.reduce((a, b) => a + b, 0);
const numberOf = (e?: Expr): number => {
  if (e?.k === 'num') return Number(e.v);
  return e?.k === 'un' && e.op === '-' ? -numberOf(e.e) : NaN;
};

/** Remembers what was made of each expression; one that is made of itself finds `meanwhile`. */
function remembered<T>(meanwhile: T, make: (e: Expr) => T): (e: Expr) => T {
  const made = new Map<Expr, T>();
  return (e) => {
    if (!made.has(e)) {
      made.set(e, meanwhile);
      made.set(e, make(e));
    }
    return made.get(e)!;
  };
}

/**
 * For which inputs at 0 a program never sees the clock, as sets of bits in the order of `inputs`:
 * it draws the same picture at every time once all inputs of one set are 0. Empty when unsure.
 *
 * Every read of `time` has to be multiplied by an input while it is still only multiplied. The
 * product is then the same 0 at every time, so what is made of it does not matter, except that a
 * compiler multiplies in any order it likes: see `growth` and `cancelled`.
 *
 * Whatever this does not know keeps the program live: one that is redrawn for nothing costs a
 * little, one that is held still by mistake is broken.
 */
export function stillInputs(source: string, inputs: readonly string[]): Sets {
  if (!/\btime\b/.test(source)) return ALWAYS;
  // Where such a comment ends, and what a directive leaves, depends on who reads it.
  if (source.includes('**/') || source.includes('#')) return NEVER;
  try {
    return new Reader(new ShaderNames(parseShader(source)), inputs).read();
  } catch {
    return NEVER;
  }
}

/**
 * Whether a use of `def` with these `inputs` holds still, by the `sets` of `stillInputs`. An input
 * farther from 1 than the sets count on keeps it live. render-core's `animates_with` is this test.
 */
export function holdsStill(
  def: ProgramDefinition,
  sets: readonly number[],
  inputs: Readonly<Record<string, ProgramInputValue>>,
): boolean {
  let zeros = 0;
  for (const [at, spec] of def.inputs.entries()) {
    const floats = resolveProgramInputs({ ...def, inputs: [spec] }, inputs);
    const given = floats.map(Math.fround);
    if (!given.every(isPlain)) return false;
    if (given.every((v) => v === 0)) zeros |= 1 << at;
  }
  return sets.some((set) => (set & zeros) === set);
}

class Reader {
  private readonly names: ShaderNames;
  private readonly bits = new Map<ShaderName, number>();

  constructor(names: ShaderNames, inputs: readonly string[]) {
    this.names = names;
    inputs.forEach((n, at) => {
      const name = names.uniforms.get(n);
      if (name?.type === 'float') this.bits.set(name, 1 << at);
    });
  }

  read(): Sets {
    const { uses } = this.names.clock;
    if (!uses.length) return ALWAYS;
    const sets = every(uses.map(this.stopped));
    if (!sets.length || !(this.growth() <= MOST_DECADES)) return NEVER;
    const cancelled = this.cancelled();
    return sets.filter((set) => !(set & cancelled));
  }

  /** The inputs whose 0 stops the clock in `e`, which is `time` times something. */
  private readonly stopped = remembered(NEVER, (e): Sets =>
    either([this.multiplied(e), this.skipped(e)]),
  );

  private multiplied(e: Expr): Sets {
    const { names } = this;
    const p = names.parent.get(e);
    switch (p?.k) {
      case 'let': {
        const name = names.name(p);
        return !name.changes && FLOATS.test(name.type)
          ? every(name.uses.map(this.stopped))
          : NEVER;
      }
      case 'un':
        return p.op === '-' ? this.stopped(p) : NEVER;
      case 'bin': {
        const other = p.a === e ? p.b : p.a;
        if (p.op === '*') return either([this.zero(other), this.stopped(p)]);
        return p.op === '/' && p.a === e && numberOf(other)
          ? this.stopped(p)
          : NEVER;
      }
      case 'call':
        return FLOATS.test(p.f) ? this.stopped(p) : NEVER;
      default:
        return NEVER;
    }
  }

  /**
   * The inputs whose 0 picks the other side, as in `input > 0.5 ? time : 0.`. An input against a
   * number, and a number on that side: anything else may be more or less than it looks, and where
   * one side is not a number a compiler may take the other.
   */
  private skipped(e: Expr): Sets {
    const sets: Sets[] = [];
    let n: Expr | Stmt = e;
    for (let p = this.names.parent.get(n); p; p = this.names.parent.get(n)) {
      if (p.k === 'if' && p.c !== n && p.c.k === 'bin') {
        const { op, a, b } = p.c;
        const bit = a.k === 'id' && this.bits.get(this.names.name(a));
        const sides = [b, p.b === n ? p.a : p.b].map(numberOf);
        const holds = COMPARE[op]?.(0, sides[0]!);
        if (bit && sides.every(isPlain) && holds === (p.b === n))
          sets.push([bit]);
      }
      n = p;
    }
    return either(sets);
  }

  /** The inputs whose 0 makes `e` exactly 0. */
  private readonly zero = remembered(NEVER, (e): Sets => {
    const all = (list: readonly Expr[]) => every(list.map(this.zero));
    if (numberOf(e) === 0) return ALWAYS;
    if (e.k === 'un' && e.op === '-') return this.zero(e.e);
    if (e.k === 'id') {
      const name = this.names.name(e);
      const bit = this.bits.get(name);
      if (bit) return [bit];
      return name.changes || !FLOATS.test(name.type) ? NEVER : all(name.values);
    }
    if (e.k === 'bin') {
      if (e.op === '+' || e.op === '-') return all([e.a, e.b]);
      if (e.op === '/') return numberOf(e.b) ? this.zero(e.a) : NEVER;
      // Infinity times 0 is not 0.
      return e.op === '*' && this.above(e) < Infinity
        ? either([this.zero(e.a), this.zero(e.b)])
        : NEVER;
    }
    if (e.k !== 'call' || this.names.parameters.has(e.f)) return NEVER;
    if (FLOATS.test(e.f) || e.f === 'radians') return all(e.a);
    const [value, low, high = low] = e.a;
    return (e.f === 'max' && numberOf(low) <= 0) ||
      (e.f === 'clamp' && numberOf(low) <= 0 && numberOf(high) >= 0)
      ? this.zero(value!)
      : NEVER;
  });

  /** At most how far above 1 `e` is, in decades. */
  private readonly above = remembered(Infinity, (e) => this.size(e, false));
  /** At most how far below 1 it is, unless it is 0. */
  private readonly below = remembered(Infinity, (e) => this.size(e, true));

  private size(e: Expr, below: boolean): number {
    const of = below ? this.below : this.above;
    const most = (list: readonly Expr[]) => Math.max(0, ...list.map(of));
    switch (e.k) {
      case 'num': {
        const decades = Math.log10(Number(e.v) || 1);
        return Math.max(0, below ? -decades : decades);
      }
      case 'id': {
        const name = this.names.name(e);
        if (name === this.names.clock) return below ? Infinity : CLOCK;
        // The point drawn can be as near to 0 as it likes.
        const isPoint = this.names.parameters.get('main')?.includes(name);
        if (name.given && !name.changes)
          return below && isPoint ? Infinity : GIVEN;
        if (!name.changes) return most(name.values);
        if (name.given || name.handed || below) return Infinity;
        const added = name.values.map((x) => 10 ** of(x) * this.rounds(x));
        const times = name.factors.map((x) => of(x) && of(x) * this.rounds(x));
        return Math.log10(sum(added) || 1) + sum(times);
      }
      case 'bin':
        if (e.op === '*') return of(e.a) + of(e.b);
        if (e.op === '/')
          return of(e.a) + (below ? this.above : this.below)(e.b);
        return /^[-+]$/.test(e.op) && !below
          ? most([e.a, e.b]) + DOUBLE
          : Infinity;
      case 'if':
        return most([e.a, e.b]);
      case 'call':
        if (this.names.parameters.has(e.f))
          return most(this.names.returns.get(e.f) ?? []);
        if (FLOATS.test(e.f)) return most(e.a);
        if (below) return Infinity;
        if (SMALL.test(e.f)) return FEW;
        return LIKE_LARGEST.test(e.f) ? most(e.a) + FEW : Infinity;
      default:
        return of(e.e);
    }
  }

  /**
   * How many decades everything the clock is part of can add to it, before it is 0 and after:
   * `time * speed * 1e38` can be worked out as infinity times 0, which is not 0.
   */
  private growth(): number {
    const parts = new Set<Expr>();
    const open = new Set<Expr>();
    let comesBack = false;
    const follow = (e: Expr): void => {
      if (open.has(e)) comesBack = true;
      if (parts.has(e)) return;
      parts.add(e);
      open.add(e);
      this.onward(e).forEach(follow);
      open.delete(e);
    };
    this.names.clock.uses.forEach(follow);
    const visits = remembered(Infinity, (e): number =>
      this.visits(e, parts, visits),
    );
    return sum(
      [...parts].map((e) => {
        const added = this.added(e);
        return added && comesBack ? added * visits(e) : added;
      }),
    );
  }

  /** What the clock in `e` is multiplied by next, in decades. */
  private added(e: Expr): number {
    const p = this.names.parent.get(e);
    if (p?.k === 'call' && p.f === 'dot')
      return this.above(p.a[0] === e ? p.a[1]! : p.a[0]!) + FEW;
    // The root of what it is multiplied by itself.
    if (p?.k === 'call' && /^(?:length|distance)$/.test(p.f))
      return Math.max(...p.a.map(this.above)) + FEW;
    if (p?.k !== 'bin') return 0;
    const other = p.a === e ? p.b : p.a;
    if (/^\*=?$/.test(p.op)) return this.above(other);
    if (/^\/=?$/.test(p.op)) return this.below(other);
    return /^[-+]/.test(p.op) ? DOUBLE : 0;
  }

  /** What the clock in `e` is part of next, while a factor can still reach it. */
  private onward(e: Expr): readonly Expr[] {
    const { names } = this;
    const seen = new Set<ShaderName>();
    const uses = (name: ShaderName): readonly Expr[] => {
      if (seen.has(name)) return [];
      seen.add(name);
      if (!FLOATS.test(name.type)) throw new Error(`the clock in ${name.type}`);
      return [...name.uses, ...name.back.flatMap(uses)];
    };
    const p = names.parent.get(e);
    switch (p?.k) {
      case 'let':
        return uses(names.name(p));
      case 'return':
        return names.calls.get(names.inside.get(p)!) ?? [];
      case 'if':
        return p.c === e ? [] : [p];
      case 'at':
        return p.i === e ? [] : [p];
      case 'un':
      case 'post':
      case 'dot':
        return [p];
      case 'bin': {
        if (p.op in COMPARE || (p.b === e && p.op[0] === '/')) return [];
        if (!/^[-+*/]?=$/.test(p.op)) return [p];
        if (p.op === '=' && p.a === e) return [];
        return [p, ...uses(names.name(p.a))];
      }
      case 'call': {
        const parameter = names.parameters.get(p.f)?.[p.a.indexOf(e)];
        if (parameter) return uses(parameter);
        // `min(x, x)` is x, but nothing moves past a number.
        if (p.f === 'min' && p.a.some((x) => isPlain(numberOf(x)))) return [];
        if (PASSES.test(p.f)) return [p];
        if (ENDS.test(p.f)) return [];
        throw new Error(`the clock in ${p.f}`);
      }
      default:
        return [];
    }
  }

  /** At most how often the clock can come by `e`: each round, and each call that hands it on. */
  private visits(
    e: Expr,
    parts: ReadonlySet<Expr>,
    of: (e: Expr) => number,
  ): number {
    const { calls, inside, parameters, parent, returns } = this.names;
    let s: Expr | Stmt = e;
    while (!inside.has(s)) {
      const around = parent.get(s);
      if (!around) throw new Error('the clock outside a function');
      s = around;
    }
    const f = inside.get(s)!;
    const handsOn =
      returns.get(f)?.some((x) => parts.has(x)) ||
      parameters.get(f)?.some(({ back }) => back.length);
    const each = handsOn && f !== 'main' ? (calls.get(f) ?? []).map(of) : [1];
    return this.rounds(e) * sum(each);
  }

  /** At most how often the loops around `e` run it for one call. */
  private rounds(e: Expr): number {
    let rounds = 1;
    for (let p = this.names.parent.get(e); p; p = this.names.parent.get(p)) {
      if (p.k !== 'for') continue;
      const { v, c, s } = p;
      const span = c.k === 'bin' ? numberOf(c.b) - numberOf(v.e) : NaN;
      const added = s.k === 'bin' && /^[-+]=$/.test(s.op) ? numberOf(s.b) : NaN;
      const step = s.k === 'un' || s.k === 'post' ? 1 : added;
      rounds *= Math.ceil(Math.abs(span / step)) + 1 || Infinity;
    }
    return rounds;
  }

  /**
   * The inputs whose 0 can make a divisor 0. They stop nothing: `time * speed / speed` is the
   * clock to a compiler.
   */
  private cancelled(): number {
    const { calls, divisors } = this.names;
    const all = [...divisors];
    for (const { a } of calls.get('mod') ?? []) all.push(a[1]!);
    for (const { a } of calls.get('smoothstep') ?? [])
      all.push({ k: 'bin', op: '-', a: a[1]!, b: a[0]! });
    for (const { a } of calls.get('pow') ?? [])
      if (!(numberOf(a[1]) >= 0)) all.push(a[0]!);
    // What a loop makes of itself takes several rounds to settle.
    let known = new Map<Expr, number>();
    for (;;) {
      const before = known;
      known = new Map();
      const vanishes = (e: Expr): number => {
        if (!known.has(e)) {
          known.set(e, before.get(e) ?? 0);
          known.set(e, this.vanishes(e, vanishes));
        }
        return known.get(e)!;
      };
      const found = all.reduce((bits, e) => bits | vanishes(e), 0);
      if ([...known].every(([e, bits]) => before.get(e) === bits)) return found;
    }
  }

  /** The inputs whose 0 can make `e` 0. */
  private vanishes(e: Expr, of: (e: Expr) => number): number {
    const any = (list: readonly Expr[]) =>
      list.reduce((bits, x) => bits | of(x), 0);
    switch (e.k) {
      case 'num':
        return 0;
      case 'id': {
        const name = this.names.name(e);
        if (name.handed) return -1;
        const bit = this.bits.get(name) ?? 0;
        return bit | any(name.values) | any(name.factors);
      }
      case 'bin':
        if (e.op !== '+' && e.op !== '-') return any([e.a, e.b]);
        // A sum vanishes with both, or with the one that is not 0 anyway.
        if (this.zero(e.a) === ALWAYS) return of(e.b);
        if (this.zero(e.b) === ALWAYS) return of(e.a);
        return of(e.a) & of(e.b);
      case 'if':
        return any([e.a, e.b]);
      case 'call':
        if (this.names.parameters.has(e.f))
          return any(this.names.returns.get(e.f) ?? []);
        if (e.f === 'max' && e.a.some((x) => numberOf(x) > 0)) return 0;
        return any(e.a);
      default:
        return of(e.e);
    }
  }
}
