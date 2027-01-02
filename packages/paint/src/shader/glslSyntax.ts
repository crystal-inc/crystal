/**
 * The syntax of a GLSL ES 3.00 shader or an SkSL program: reads the subset picture shaders are
 * written in (functions, plain types, arrays; no structs, no prototypes) into a tree, and prints a
 * tree as the shortest source it can.
 */

export type Expr =
  | { readonly k: 'num'; readonly v: string }
  | { readonly k: 'id'; readonly n: string }
  | { readonly k: 'un'; readonly op: string; readonly e: Expr }
  | { readonly k: 'post'; readonly op: string; readonly e: Expr }
  | {
      readonly k: 'bin';
      readonly op: string;
      readonly a: Expr;
      readonly b: Expr;
    }
  | {
      readonly k: 'if';
      readonly c: Expr;
      readonly a: Expr;
      readonly b: Expr;
    }
  /** A call or a constructor; `int[4](…)` is called `int[]`, `a.eval(…)` is `.eval(a, …)`. */
  | { readonly k: 'call'; readonly f: string; readonly a: readonly Expr[] }
  | { readonly k: 'at'; readonly e: Expr; readonly i: Expr }
  | { readonly k: 'dot'; readonly e: Expr; readonly n: string };

export interface Declaration {
  readonly k: 'let';
  readonly t: string;
  readonly n: string;
  readonly constant: boolean;
  readonly size?: Expr;
  readonly e?: Expr;
}

export type Stmt =
  | Declaration
  | { readonly k: 'do'; readonly e: Expr }
  | {
      readonly k: 'when';
      readonly c: Expr;
      readonly a: readonly Stmt[];
      readonly b: readonly Stmt[];
    }
  | {
      readonly k: 'for';
      readonly v: Declaration;
      readonly c: Expr;
      readonly s: Expr;
      readonly b: readonly Stmt[];
    }
  | { readonly k: 'block'; readonly b: readonly Stmt[] }
  | { readonly k: 'return'; readonly e?: Expr }
  | { readonly k: 'break' | 'continue' };

/** Whether reading a value again answers the same and changes nothing. */
function isSettled(e: Expr): boolean {
  switch (e.k) {
    case 'num':
    case 'id':
      return true;
    case 'un':
      return !/^(?:\+\+|--)$/.test(e.op) && isSettled(e.e);
    case 'post':
      return false;
    case 'bin':
      return (
        !/^(?:[-+*/%&|^]|<<|>>)?=$/.test(e.op) &&
        isSettled(e.a) &&
        isSettled(e.b)
      );
    case 'if':
      return [e.c, e.a, e.b].every(isSettled);
    case 'call':
      // Any other function may be the shader's own.
      return /^(?:u?int|float|bool)$/.test(e.f) && e.a.every(isSettled);
    case 'at':
      return isSettled(e.e) && isSettled(e.i);
    case 'dot':
      return isSettled(e.e);
  }
}

/** Whether a `break` among these statements leaves what is around them. */
function breaksOut(body: readonly Stmt[]): boolean {
  return body.some(
    (s) =>
      s.k === 'break' ||
      (s.k === 'block' && breaksOut(s.b)) ||
      (s.k === 'when' && (breaksOut(s.a) || breaksOut(s.b))),
  );
}

export interface Param {
  readonly mode: 'in' | 'out' | 'inout';
  readonly t: string;
  readonly n: string;
}

export interface Func {
  readonly t: string;
  readonly n: string;
  readonly params: readonly Param[];
  readonly body: readonly Stmt[];
}

export interface Uniform {
  readonly t: string;
  readonly size?: number;
}

export interface Shader {
  readonly uniforms: ReadonlyMap<string, Uniform>;
  /** What the stage before hands over (`in`), and what this one answers (`out`). */
  readonly inputs: ReadonlyMap<string, string>;
  readonly outputs: ReadonlyMap<string, string>;
  readonly globals: readonly Declaration[];
  readonly functions: readonly Func[];
}

/** The shader uses something this converter does not carry over. */
export class ShaderUnsupportedError extends Error {}

const TOKEN =
  /\s+|((?:\d+\.\d*|\.\d+|\d+)(?:[eE][+-]?\d+)?)[fu]?|([A-Za-z_]\w*)|(\+\+|--|<<|>>|[-+*/%<>=!]=|&&|\|\||\^\^|[-+*/%<>=!?:;,.(){}[\]&|^~])/gy;
const TYPE =
  /^(?:void|sampler2D|(?:float|half|int|short|bool)(?:[234](?:x[234])?)?|[ib]?vec[234]|mat[234])$/;
const PRECISION = /^(?:lowp|mediump|highp)$/;

/** How tightly each operator binds. */
const BINDS: Readonly<Record<string, number>> = {
  '=': 1, '+=': 1, '-=': 1, '*=': 1, '/=': 1, '%=': 1,
  '?': 2, '||': 3, '^^': 4, '&&': 5, '==': 9, '!=': 9,
  '<': 10, '>': 10, '<=': 10, '>=': 10,
  '+': 12, '-': 12, '*': 13, '/': 13, '%': 13,
}; // prettier-ignore
const PREFIX = 14;
const POSTFIX = 15;

function tokenize(source: string): string[] {
  let text = source
    .replace(/\/\/[^\n]*|\/\*[^]*?(?:\*\/|$)/g, ' ')
    // No condition of a picture shader's preprocessor is set here.
    .replace(/^[^\S\n]*#ifdef[^]*?^[^\S\n]*#endif.*$/gm, '')
    .replace(/^[^\S\n]*#(?:version|extension).*$/gm, '')
    .replace(/\blayout\s*\([^)]*\)/g, '');
  const macros: [string, string][] = [];
  text = text.replace(
    /^[^\S\n]*#define\s+(\w+)\s+(.+)$/gm,
    (_, name: string, value: string) => {
      macros.push([name, value.trim()]);
      return '';
    },
  );
  for (const [name, value] of macros)
    text = text.replace(new RegExp(`\\b${name}\\b`, 'g'), () => value);
  const tokens: string[] = [];
  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < text.length) {
    const at = TOKEN.lastIndex;
    const match = TOKEN.exec(text);
    if (!match)
      throw new ShaderUnsupportedError(`syntax: ${text.slice(at, at + 20)}`);
    const token = match[1] ?? match[2] ?? match[3];
    if (token !== undefined && !PRECISION.test(token)) tokens.push(token);
  }
  return tokens;
}

export function parseShader(source: string): Shader {
  return new Parser(tokenize(source)).shader();
}

class Parser {
  private at = 0;
  private readonly tokens: readonly string[];

  constructor(tokens: readonly string[]) {
    this.tokens = tokens;
  }

  private get next(): string {
    return this.tokens[this.at] ?? '';
  }

  private take(): string {
    return this.tokens[this.at++] ?? '';
  }

  private skip(token: string): boolean {
    if (this.next !== token) return false;
    this.at += 1;
    return true;
  }

  private expect(token: string): void {
    if (!this.skip(token))
      throw new ShaderUnsupportedError(
        `expected ${token}, found ${this.next || 'the end'}`,
      );
  }

  private type(): string {
    const type = this.take();
    if (!TYPE.test(type)) throw new ShaderUnsupportedError(`type ${type}`);
    return this.length() ? `${type}[]` : type;
  }

  /** Skips an array's length, whether or not it is written; answers whether there is one. */
  private length(): boolean {
    if (!this.skip('[')) return false;
    if (!this.skip(']')) {
      this.expression();
      this.expect(']');
    }
    return true;
  }

  shader(): Shader {
    const uniforms = new Map<string, Uniform>();
    const inputs = new Map<string, string>();
    const outputs = new Map<string, string>();
    const globals: Declaration[] = [];
    const functions: Func[] = [];
    while (this.next) {
      if (this.skip('precision')) {
        this.type();
        this.expect(';');
      } else if (/^(?:uniform|in|out)$/.test(this.next)) {
        const kind = this.take();
        const t = this.type();
        const n = this.take();
        if (kind !== 'uniform') (kind === 'in' ? inputs : outputs).set(n, t);
        else if (this.skip('[')) {
          uniforms.set(n, { t, size: Number(this.take()) });
          this.expect(']');
        } else uniforms.set(n, { t });
        this.expect(';');
      } else if (this.next === 'const') globals.push(...this.declarations());
      else functions.push(this.function());
    }
    return { uniforms, inputs, outputs, globals, functions };
  }

  private function(): Func {
    const t = this.type();
    const n = this.take();
    this.expect('(');
    const params: Param[] = [];
    while (!this.skip(')')) {
      this.skip('const');
      const mode = /^(?:in|out|inout)$/.test(this.next) ? this.take() : 'in';
      if (this.skip('void')) continue;
      params.push({
        mode: mode as Param['mode'],
        t: this.type(),
        n: this.take(),
      });
      this.skip(',');
    }
    // Its names may be other than the definition's.
    if (this.next === ';') throw new ShaderUnsupportedError('prototype');
    return { t, n, params, body: this.body() };
  }

  /** A block's statements, or the one statement that stands for them. */
  private body(): Stmt[] {
    if (!this.skip('{')) return this.statement();
    const statements: Stmt[] = [];
    while (!this.skip('}')) statements.push(...this.statement());
    return statements;
  }

  private declarations(): Declaration[] {
    const constant = this.skip('const');
    const t = this.type();
    const made: Declaration[] = [];
    do {
      const n = this.take();
      let size: Expr | undefined;
      if (this.skip('[')) {
        size = this.expression();
        this.expect(']');
      }
      const e = this.skip('=') ? this.expression(1) : undefined;
      made.push({ k: 'let', t, n, constant, size, e });
    } while (this.skip(','));
    this.expect(';');
    return made;
  }

  private statement(): Stmt[] {
    if (this.skip(';')) return [];
    if (this.next === '{') return [{ k: 'block', b: this.body() }];
    if (
      this.next === 'const' ||
      (TYPE.test(this.next) &&
        /^[A-Za-z_]/.test(this.tokens[this.at + 1] ?? ''))
    )
      return this.declarations();
    if (this.skip('if')) {
      const c = this.condition();
      const a = this.body();
      return [{ k: 'when', c, a, b: this.skip('else') ? this.body() : [] }];
    }
    if (this.skip('switch')) return this.switch();
    if (this.skip('for')) {
      this.expect('(');
      const [v, ...more] = this.declarations();
      if (!v || more.length) throw new ShaderUnsupportedError('for');
      const c = this.expression();
      this.expect(';');
      const s = this.expression();
      this.expect(')');
      return [{ k: 'for', v, c, s, b: this.body() }];
    }
    const word = this.next;
    if (/^(?:while|do|discard|struct)$/.test(word))
      throw new ShaderUnsupportedError(word);
    if (this.skip('return')) {
      const e = this.next === ';' ? undefined : this.expression();
      this.expect(';');
      return [{ k: 'return', e }];
    }
    if (word === 'break' || word === 'continue') {
      this.take();
      this.expect(';');
      return [{ k: word }];
    }
    const e = this.expression(0);
    this.expect(';');
    return [{ k: 'do', e }];
  }

  private condition(): Expr {
    this.expect('(');
    const e = this.expression();
    this.expect(')');
    return e;
  }

  /** A `switch` whose every case ends in `break`, as a chain of conditions. */
  private switch(): Stmt[] {
    const value = this.condition();
    // Every condition of the chain reads it again.
    if (!isSettled(value))
      throw new ShaderUnsupportedError('a switch on what it changes');
    this.expect('{');
    const cases: { readonly on: Expr | null; readonly b: Stmt[] }[] = [];
    while (!this.skip('}')) {
      const on = this.skip('default')
        ? null
        : (this.expect('case'), this.expression(3));
      this.expect(':');
      const b: Stmt[] = [];
      while (!/^(?:case|default|\})$/.test(this.next))
        b.push(...this.statement());
      const last = b.at(-1);
      if (last?.k === 'break') b.pop();
      else if (this.next !== '}' && last?.k !== 'return')
        throw new ShaderUnsupportedError('switch fall-through');
      if (breaksOut(b))
        throw new ShaderUnsupportedError('a break inside a case');
      cases.push({ on, b });
    }
    // What a case declares is its own.
    if (cases.every(({ on }) => !on))
      return [{ k: 'block', b: cases[0]?.b ?? [] }];
    return cases
      .filter(({ on }) => on)
      .reduceRight<Stmt[]>(
        (rest, { on, b }) => [
          {
            k: 'when',
            c: { k: 'bin', op: '==', a: value, b: on! },
            a: b,
            b: rest,
          },
        ],
        cases.find(({ on }) => !on)?.b ?? [],
      );
  }

  /** Reads operators that bind at least as tightly as `least`. */
  private expression(least = 0): Expr {
    let a = this.unary();
    for (;;) {
      const op = this.next;
      const binds = BINDS[op];
      if (binds === undefined || binds < least) return a;
      this.take();
      if (op === '?') {
        const then = this.expression(1);
        this.expect(':');
        a = { k: 'if', c: a, a: then, b: this.expression(1) };
      } else
        a = {
          k: 'bin',
          op,
          a,
          // Assignment groups to the right.
          b: this.expression(binds === 1 ? 1 : binds + 1),
        };
    }
  }

  private unary(): Expr {
    if (/^(?:[-+!]|\+\+|--)$/.test(this.next)) {
      const op = this.take();
      const e = this.unary();
      return op === '+' ? e : { k: 'un', op, e };
    }
    let e = this.primary();
    for (;;) {
      if (this.skip('.')) {
        const n = this.take();
        e = this.skip('(')
          ? { k: 'call', f: `.${n}`, a: [e, ...this.list()] }
          : { k: 'dot', e, n };
      } else if (this.skip('[')) {
        e = { k: 'at', e, i: this.expression() };
        this.expect(']');
      } else if (this.next === '++' || this.next === '--')
        e = { k: 'post', op: this.take(), e };
      else return e;
    }
  }

  private primary(): Expr {
    if (this.skip('(')) {
      const e = this.expression();
      this.expect(')');
      return e;
    }
    const token = this.take();
    if (/^[\d.]/.test(token)) return { k: 'num', v: token };
    if (!/^[A-Za-z_]/.test(token))
      throw new ShaderUnsupportedError(`unexpected ${token || 'end'}`);
    const f = TYPE.test(token) && this.length() ? `${token}[]` : token;
    if (!this.skip('(')) return { k: 'id', n: token };
    return { k: 'call', f, a: this.list() };
  }

  /** The values up to the end of a call. */
  private list(): Expr[] {
    const a: Expr[] = [];
    while (!this.skip(')')) {
      a.push(this.expression(1));
      this.skip(',');
    }
    return a;
  }
}

function printNumber(value: string): string {
  const point = value.indexOf('.');
  if (point < 0) return value;
  const mark = value.search(/e/i);
  const exponent = mark < 0 ? '' : value.slice(mark);
  let end = mark < 0 ? value.length : mark;
  while (value[end - 1] === '0') end -= 1;
  const whole = value.slice(0, point);
  const fraction = value.slice(point + 1, end);
  const shown = fraction ? (Number(whole) === 0 ? '' : whole) : whole || '0';
  return `${shown}.${fraction}${exponent}`;
}

function binds(e: Expr): number {
  if (e.k === 'bin') return BINDS[e.op]!;
  if (e.k === 'if') return 2;
  return e.k === 'un' ? PREFIX : POSTFIX;
}

export function printExpr(e: Expr, least = 0): string {
  const print = (): string => {
    switch (e.k) {
      case 'num':
        return printNumber(e.v);
      case 'id':
        return e.n;
      case 'un': {
        const inner = printExpr(e.e, PREFIX);
        // `- -x` is not `--x`.
        return `${e.op}${inner.startsWith(e.op[0]!) ? ' ' : ''}${inner}`;
      }
      case 'post':
        return `${printExpr(e.e, POSTFIX)}${e.op}`;
      case 'bin': {
        const level = BINDS[e.op]!;
        const right = level === 1;
        const b = printExpr(e.b, right ? 1 : level + 1);
        const gap = /[-+]$/.test(e.op) && b.startsWith(e.op) ? ' ' : '';
        return `${printExpr(e.a, right ? POSTFIX : level)}${e.op}${gap}${b}`;
      }
      case 'if':
        return `${printExpr(e.c, 3)}?${printExpr(e.a, 2)}:${printExpr(e.b, 2)}`;
      case 'call':
        return `${e.f}(${e.a.map((a) => printExpr(a, 1)).join(',')})`;
      case 'at':
        return `${printExpr(e.e, POSTFIX)}[${printExpr(e.i)}]`;
      case 'dot':
        return `${printExpr(e.e, POSTFIX)}.${e.n}`;
    }
  };
  return binds(e) < least ? `(${print()})` : print();
}

function printDeclaration({ t, n, constant, size, e }: Declaration): string {
  return `${constant ? 'const ' : ''}${t} ${n}${size ? `[${printExpr(size)}]` : ''}${e ? `=${printExpr(e, 1)}` : ''};`;
}

export function printStmts(body: readonly Stmt[]): string {
  return body.map(printStmt).join('');
}

function printStmt(s: Stmt): string {
  switch (s.k) {
    case 'let':
      return printDeclaration(s);
    case 'do':
      return `${printExpr(s.e)};`;
    case 'when':
      return `if(${printExpr(s.c)}){${printStmts(s.a)}}${s.b.length ? `else{${printStmts(s.b)}}` : ''}`;
    case 'for':
      return `for(${printDeclaration(s.v)}${printExpr(s.c)};${printExpr(s.s)}){${printStmts(s.b)}}`;
    case 'block':
      return `{${printStmts(s.b)}}`;
    case 'return':
      return s.e ? `return ${printExpr(s.e)};` : 'return;';
    default:
      return `${s.k};`;
  }
}

export function printFunc({ t, n, params, body }: Func): string {
  const list = params.map(
    ({ mode, t: type, n: name }) =>
      `${mode === 'in' ? '' : `${mode} `}${type} ${name}`,
  );
  return `${t} ${n}(${list.join(',')}){${printStmts(body)}}`;
}

/** Rebuilds an expression from the inside out. */
export function mapExpr(e: Expr, change: (e: Expr) => Expr): Expr {
  const go = (inner: Expr) => mapExpr(inner, change);
  switch (e.k) {
    case 'un':
    case 'post':
    case 'dot':
      return change({ ...e, e: go(e.e) });
    case 'bin':
      return change({ ...e, a: go(e.a), b: go(e.b) });
    case 'if':
      return change({ ...e, c: go(e.c), a: go(e.a), b: go(e.b) });
    case 'call':
      return change({ ...e, a: e.a.map(go) });
    case 'at':
      return change({ ...e, e: go(e.e), i: go(e.i) });
    default:
      return change(e);
  }
}

/** Rebuilds every expression of a body, whole ones first to last. */
export function mapBody(
  body: readonly Stmt[],
  change: (e: Expr) => Expr,
): Stmt[] {
  const inside = (list: readonly Stmt[]) => mapBody(list, change);
  const declaration = (s: Declaration): Declaration => ({
    ...s,
    size: s.size && change(s.size),
    e: s.e && change(s.e),
  });
  return body.map((s): Stmt => {
    switch (s.k) {
      case 'let':
        return declaration(s);
      case 'do':
        return { ...s, e: change(s.e) };
      case 'when':
        return { ...s, c: change(s.c), a: inside(s.a), b: inside(s.b) };
      case 'for':
        return {
          ...s,
          v: declaration(s.v),
          c: change(s.c),
          s: change(s.s),
          b: inside(s.b),
        };
      case 'block':
        return { ...s, b: inside(s.b) };
      case 'return':
        return s.e ? { ...s, e: change(s.e) } : s;
      default:
        return s;
    }
  });
}

/** Visits every expression, inner ones too. */
export function visitBody(body: readonly Stmt[], see: (e: Expr) => void): void {
  mapBody(body, (whole) =>
    mapExpr(whole, (e) => {
      see(e);
      return e;
    }),
  );
}
