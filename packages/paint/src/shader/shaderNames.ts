import type { Declaration, Expr, Shader, Stmt } from './glslSyntax';

type ShaderNode = Expr | Stmt;
type Call = Extract<Expr, { k: 'call' }>;

/** One variable of a shader. Two of the same name in two scopes are two. */
export interface ShaderName {
  /** Every type it has: a parameter of several functions of one name can have more. */
  type: string;
  /** Its value comes from outside: a uniform, or the point `main` is called with. */
  readonly given: boolean;
  /** All it is made of: what it starts as, is assigned or called with, and what is added to it. */
  readonly values: Expr[];
  /** What it is multiplied by. */
  readonly factors: Expr[];
  readonly uses: Expr[];
  changes: boolean;
  /** A function assigns it, through an `out` parameter. */
  handed: boolean;
  /** What an `out` parameter is handed to. */
  readonly back: ShaderName[];
}

/** Functions every shader has. Of a declared one with such a name, a call can mean either. */
const BUILT_IN = new Set(
  `radians degrees sin cos tan asin acos atan sinh cosh tanh asinh acosh atanh pow exp exp2 log log2
  sqrt inversesqrt abs sign floor ceil fract round roundEven trunc mod min max clamp saturate mix
  step smoothstep length distance dot cross normalize faceforward reflect refract matrixCompMult
  transpose determinant inverse any all not equal notEqual lessThan lessThanEqual greaterThan
  greaterThanEqual isnan isinf unpremul toLinearSrgb fromLinearSrgb`.split(
    /\s+/,
  ),
);

/**
 * What every name of a shader means, and where everything is used. Functions of one name are one:
 * whatever goes into a call may go into each of them.
 */
export class ShaderNames {
  private scope: ReadonlyMap<string, ShaderName> = new Map();
  /** `time`, which the engine declares, and all else it does. */
  readonly clock = this.add('time', 'float', true);
  private readonly host = this.add('', '', true);
  readonly uniforms = new Map<string, ShaderName>();
  readonly parameters = new Map<string, readonly ShaderName[]>();
  readonly calls = new Map<string, Call[]>();
  readonly returns = new Map<string, Expr[]>();
  readonly divisors: Expr[] = [];
  /** What an expression or a statement is directly part of. */
  readonly parent = new Map<ShaderNode, ShaderNode>();
  /** The function a statement is directly in. */
  readonly inside = new Map<ShaderNode, string>();
  private readonly of = new Map<ShaderNode, ShaderName>();
  /** `out` parameters: their callers see every value they are given. */
  private readonly outs = new Set<ShaderName>();

  constructor(shader: Shader) {
    for (const [n, { t, size }] of shader.uniforms) {
      if (n === 'time') throw new Error('time is the engine’s');
      this.uniforms.set(n, this.add(n, size ? `${t}[]` : t, true));
    }
    for (const s of shader.globals) this.declare(s);
    const globals = this.scope;
    for (const { n: f, params, body } of shader.functions) {
      if (BUILT_IN.has(f)) throw new Error(`another ${f}`);
      const same = this.parameters.get(f) ?? [];
      const made = params.map(({ mode, n, t }, at) => {
        const name = same[at] ?? this.add(n, t, f === 'main');
        this.scope = new Map(this.scope).set(n, name);
        if (name.type !== t) name.type += ` ${t}`;
        if (mode !== 'in') this.outs.add(name);
        return name;
      });
      this.parameters.set(f, [...made, ...same.slice(made.length)]);
      this.body(body, f);
      this.scope = globals;
    }
    for (const { n: f, params } of shader.functions)
      for (const { a } of this.calls.get(f) ?? [])
        params.forEach(({ mode }, at) => {
          const value = a[at];
          const name = this.parameters.get(f)?.[at];
          if (!value || !name) return;
          name.values.push(value);
          if (mode === 'in') return;
          const target = this.name(value);
          target.changes = target.handed = true;
          name.back.push(target);
        });
  }

  /** The variable an identifier or an element of it is, or a declaration makes. */
  name(node: ShaderNode): ShaderName {
    let e = node;
    while (e.k === 'dot' || e.k === 'at') e = e.e;
    const name = this.of.get(e);
    if (!name) throw new Error('no variable');
    return name;
  }

  private add(n: string, type: string, given = false) {
    const name: ShaderName = {
      type,
      given,
      values: [],
      factors: [],
      uses: [],
      back: [],
      changes: false,
      handed: false,
    };
    this.scope = new Map(this.scope).set(n, name);
    return name;
  }

  private declare(s: Declaration): ShaderName {
    if (s.e) this.see(s.e, s);
    const name = this.add(s.n, s.size ? `${s.t}[]` : s.t);
    if (s.e) name.values.push(s.e);
    this.of.set(s, name);
    return name;
  }

  private body(body: readonly Stmt[], f: string, parent?: Stmt): void {
    const outer = this.scope;
    for (const written of body) {
      const s = (!parent && this.renewed(written)) || written;
      this.inside.set(s, f);
      if (parent) this.parent.set(s, parent);
      if (s.k === 'let') this.declare(s);
      else if (s.k === 'do') this.see(s.e, s);
      else if (s.k === 'block') this.body(s.b, f, s);
      else if (s.k === 'when') {
        this.see(s.c, s);
        this.body(s.a, f, s);
        this.body(s.b, f, s);
      } else if (s.k === 'for') {
        const around = this.scope;
        this.parent.set(s.v, s);
        this.declare(s.v);
        this.see(s.c, s);
        this.see(s.s, s);
        this.body(s.b, f, s);
        this.scope = around;
      } else if (s.k === 'return' && s.e) {
        this.see(s.e, s);
        this.returns.set(f, [...(this.returns.get(f) ?? []), s.e]);
      }
    }
    this.scope = outer;
  }

  /** Outside loops and branches, an assignment to a whole variable makes a new one. */
  private renewed(s: Stmt): Declaration | undefined {
    if (s.k !== 'do' || s.e.k !== 'bin' || s.e.a.k !== 'id') return;
    const { op, a, b } = s.e;
    const { n } = s.e.a;
    const name = this.scope.get(n);
    if (!name || this.outs.has(name) || !/^[-+*/]?=$/.test(op)) return;
    const e: Expr = op === '=' ? b : { k: 'bin', op: op[0]!, a, b };
    return { k: 'let', t: name.type, n, constant: false, e };
  }

  private see(e: Expr, parent: ShaderNode): void {
    this.parent.set(e, parent);
    if (e.k === 'id') {
      const name = this.scope.get(e.n) ?? this.host;
      this.of.set(e, name);
      name.uses.push(e);
    } else if (e.k === 'call') {
      this.calls.set(e.f, [...(this.calls.get(e.f) ?? []), e]);
      for (const a of e.a) this.see(a, e);
    } else if (e.k === 'bin') {
      this.see(e.a, e);
      this.see(e.b, e);
      if (e.op === '/' || e.op === '/=') this.divisors.push(e.b);
      if (/^[-+*/%]?=$/.test(e.op)) this.assign(e, e.a, e.b);
    } else if (e.k === 'if') {
      this.see(e.c, e);
      this.see(e.a, e);
      this.see(e.b, e);
    } else if (e.k !== 'num') {
      this.see(e.e, e);
      if (e.k === 'at') this.see(e.i, e);
      if (e.k === 'post' || (e.k === 'un' && e.op.length === 2))
        this.assign(e, e.e);
    }
  }

  /** `x++` adds 1; `x /= y` is `x *= 1 / y`. */
  private assign(e: Expr & { op: string }, to: Expr, by?: Expr): void {
    const one: Expr = { k: 'num', v: '1' };
    const value: Expr =
      e.op === '/=' && by ? { k: 'bin', op: '/', a: one, b: by } : (by ?? one);
    this.parent.set(value, e);
    const name = this.name(to);
    name.changes = true;
    (/^[*/]/.test(e.op) ? name.factors : name.values).push(value);
  }
}
