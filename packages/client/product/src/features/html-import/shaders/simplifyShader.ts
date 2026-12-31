/**
 * Removes what a shader with settled values no longer does: conditions already decided, constants
 * under a name, results nobody reads, functions nobody calls. A shader is sent as source with a
 * size limit, and most of a picture shader is options one design did not choose.
 */
import {
  mapBody,
  mapExpr,
  visitBody,
  type Declaration,
  type Expr,
  type Func,
  type Stmt,
} from '@repo/paint/glsl-syntax';

/** Assignment binds loosest; every such operator ends in `=` and compares nothing. */
const ASSIGNS = /^(?:[-+*/%])?=$/;

function literal(e: Expr): number | boolean | null {
  if (e.k === 'num') return Number(e.v);
  if (e.k === 'id' && (e.n === 'true' || e.n === 'false'))
    return e.n === 'true';
  if (e.k === 'un' && e.op === '-') {
    const value = literal(e.e);
    return typeof value === 'number' ? -value : null;
  }
  return null;
}

const bool = (value: boolean): Expr => ({ k: 'id', n: String(value) });

function number(value: number, whole: boolean): Expr {
  const text = String(Math.abs(value));
  const num: Expr = {
    k: 'num',
    v: whole || /[.e]/.test(text) ? text : `${text}.`,
  };
  return value < 0 ? { k: 'un', op: '-', e: num } : num;
}

const COMPARE: Readonly<
  Partial<Record<string, (a: number, b: number) => boolean>>
> = {
  '<': (a, b) => a < b,
  '>': (a, b) => a > b,
  '<=': (a, b) => a <= b,
  '>=': (a, b) => a >= b,
  '==': (a, b) => a === b,
  '!=': (a, b) => a !== b,
};

/** One step: `e`'s parts are already folded. */
function fold(e: Expr): Expr {
  if (e.k === 'un' && e.op === '!') {
    const value = literal(e.e);
    return typeof value === 'boolean' ? bool(!value) : e;
  }
  if (e.k === 'if') {
    const value = literal(e.c);
    return typeof value === 'boolean' ? (value ? e.a : e.b) : e;
  }
  if (e.k === 'call' && e.a.length === 1) {
    const value = literal(e.a[0]!);
    if (value === null) return e;
    if (e.f === 'int') return number(Math.trunc(Number(value)), true);
    if (e.f === 'float') return number(Number(value), false);
    if (e.f === 'bool') return bool(Boolean(value));
    if (e.f === 'floor') return number(Math.floor(Number(value)), false);
    return e;
  }
  if (e.k !== 'bin') return e;
  const a = literal(e.a);
  const b = literal(e.b);
  if (e.op === '&&' || e.op === '||') {
    const settles = e.op === '||';
    if (typeof a === 'boolean') return a === settles ? bool(settles) : e.b;
    // The left side of a condition only computes, so it need not run.
    if (typeof b === 'boolean') return b === settles ? bool(settles) : e.a;
    return e;
  }
  if (e.op === '==' || e.op === '!=') {
    const [value, other] = typeof a === 'boolean' ? [a, e.b] : [b, e.a];
    if (typeof value === 'boolean')
      return value === (e.op === '==')
        ? other
        : fold({ k: 'un', op: '!', e: other });
  }
  const compare = COMPARE[e.op];
  return compare && typeof a === 'number' && typeof b === 'number'
    ? bool(compare(a, b))
    : e;
}

/** The variable an expression writes into: `v` in `v.x[1]`. */
function root(e: Expr): string | null {
  if (e.k === 'id') return e.n;
  return e.k === 'dot' || e.k === 'at' ? root(e.e) : null;
}

type Writers = ReadonlyMap<string, readonly boolean[]>;

/** The variable an expression changes, for each it does. */
function written(e: Expr, writers: Writers): (string | null)[] {
  if (e.k === 'bin' && ASSIGNS.test(e.op)) return [root(e.a)];
  if ((e.k === 'un' || e.k === 'post') && /^(?:\+\+|--)$/.test(e.op))
    return [root(e.e)];
  if (e.k !== 'call') return [];
  const outs = writers.get(e.f);
  return outs ? e.a.filter((_, i) => outs[i]).map(root) : [];
}

function visitStmts(body: readonly Stmt[], see: (s: Stmt) => void): void {
  for (const s of body) {
    see(s);
    if (s.k === 'when') {
      visitStmts(s.a, see);
      visitStmts(s.b, see);
    } else if (s.k === 'for') {
      see(s.v);
      visitStmts(s.b, see);
    } else if (s.k === 'block') visitStmts(s.b, see);
  }
}

/** Folds decided expressions and drops the branches they rule out. */
function prune(body: readonly Stmt[]): Stmt[] {
  const folded = mapBody(body, (e) => mapExpr(e, fold));
  const branches = (list: readonly Stmt[]): Stmt[] =>
    list.flatMap((s): Stmt[] => {
      if (s.k === 'for') return [{ ...s, b: branches(s.b) }];
      if (s.k === 'block') {
        const b = branches(s.b);
        // Only a block with names of its own needs to be one.
        return b.some(({ k }) => k === 'let') ? [{ ...s, b }] : b;
      }
      if (s.k !== 'when') return [s];
      const value = literal(s.c);
      const a = branches(s.a);
      const b = branches(s.b);
      if (typeof value !== 'boolean') return [{ ...s, a, b }];
      const kept = value ? a : b;
      return kept.some(({ k }) => k === 'let')
        ? [{ k: 'block', b: kept }]
        : kept;
    });
  return branches(folded);
}

/** Puts the value of a name that only ever holds one constant in the name's place. */
function inline(func: Func, writers: Writers): Stmt[] {
  const constants = new Map<string, Expr>();
  const declared = new Set(func.params.map(({ n }) => n));
  const varies = new Set<string | null>();
  visitStmts(func.body, (s) => {
    if (s.k === 'for') varies.add(s.v.n);
    if (s.k !== 'let') return;
    if (declared.has(s.n)) varies.add(s.n);
    declared.add(s.n);
    const value = s.e && literal(s.e);
    if (s.size || value === undefined || value === null) return;
    // `float x = 1` holds 1., whatever its literal looks like.
    if (s.t === 'float' && typeof value === 'number')
      constants.set(s.n, number(value, false));
    else if (s.t === 'int' || s.t === 'bool') constants.set(s.n, s.e!);
  });
  visitBody(func.body, (e) => {
    for (const name of written(e, writers)) varies.add(name);
  });
  for (const name of varies) if (name !== null) constants.delete(name);
  if (constants.size === 0) return [...func.body];
  return mapBody(func.body, (whole) =>
    mapExpr(whole, (e) => (e.k === 'id' && constants.get(e.n)) || e),
  );
}

/** Drops variables whose value is never read, with the statements that only compute them. */
function dropUnread(
  body: readonly Stmt[],
  writers: Writers,
  params: ReadonlySet<string>,
): Stmt[] {
  const read = new Set<string>();
  const local = new Set<string>();
  const count = (e: Expr) =>
    mapExpr(e, (inner) => {
      if (inner.k === 'id') read.add(inner.n);
      return inner;
    });
  /** A statement that does nothing but set one variable. */
  const sets = (s: Stmt): { name: string; from: Expr[] } | null => {
    if (s.k !== 'do' || s.e.k !== 'bin' || !ASSIGNS.test(s.e.op)) return null;
    const name = root(s.e.a);
    const index: Expr[] = [];
    for (let e = s.e.a; e.k === 'dot' || e.k === 'at'; e = e.e)
      if (e.k === 'at') index.push(e.i);
    return name === null ? null : { name, from: [s.e.b, ...index] };
  };
  const collect = (list: readonly Stmt[]): void => {
    for (const s of list) {
      const set = sets(s);
      if (set) set.from.forEach(count);
      else if (s.k === 'when') {
        count(s.c);
        collect(s.a);
        collect(s.b);
      } else if (s.k === 'for') {
        [s.v.e, s.c, s.s].forEach((e) => e && count(e));
        collect(s.b);
      } else if (s.k === 'block') collect(s.b);
      else if (s.k === 'let') {
        local.add(s.n);
        if (s.e) count(s.e);
      } else mapBody([s], (e) => (count(e), e));
    }
  };
  collect(body);
  const changesMore = (e: Expr): boolean => {
    let more = false;
    mapExpr(e, (inner) => {
      if (written(inner, writers).length > 0) more = true;
      return inner;
    });
    return more;
  };
  const unread = (name: string) =>
    local.has(name) && !params.has(name) && !read.has(name);
  const keep = (list: readonly Stmt[]): Stmt[] =>
    list.flatMap((s): Stmt[] => {
      const set = sets(s);
      if (set && unread(set.name) && !set.from.some(changesMore)) return [];
      if (s.k === 'let')
        return unread(s.n) && !(s.e && changesMore(s.e)) ? [] : [s];
      if (s.k === 'for') return [{ ...s, b: keep(s.b) }];
      if (s.k === 'block') return [{ ...s, b: keep(s.b) }];
      if (s.k !== 'when') return [s];
      const a = keep(s.a);
      const b = keep(s.b);
      return a.length || b.length || changesMore(s.c) ? [{ ...s, a, b }] : [];
    });
  return keep(body);
}

/** A shader's functions, `main` last, with everything undecided left as it was. */
export function simplifyShader(
  functions: readonly Func[],
  globals: readonly Declaration[],
): { functions: Func[]; globals: Declaration[] } {
  const writers: Writers = new Map(
    functions.map(({ n, params }) => [n, params.map((p) => p.mode !== 'in')]),
  );
  const kept = functions.map((func): Func => {
    let { body } = func;
    const params = new Set(func.params.map(({ n }) => n));
    for (let size = Infinity; ;) {
      body = prune(inline({ ...func, body }, writers));
      body = dropUnread(body, writers, params);
      const now = JSON.stringify(body).length;
      if (now >= size) return { ...func, body };
      size = now;
    }
  });
  const used = new Set(['main']);
  const see = (body: readonly Stmt[]) =>
    visitBody(body, (e) => {
      if (e.k === 'call') used.add(e.f);
      if (e.k === 'id') used.add(e.n);
    });
  // A function calls only those before it, and a global uses only globals before it.
  const called = kept.reduceRight<Func[]>((after, func) => {
    if (!used.has(func.n)) return after;
    see(func.body);
    return [func, ...after];
  }, []);
  const named = globals.reduceRight<Declaration[]>((after, s) => {
    if (!used.has(s.n)) return after;
    see([s]);
    return [s, ...after];
  }, []);
  return { functions: called, globals: named };
}
