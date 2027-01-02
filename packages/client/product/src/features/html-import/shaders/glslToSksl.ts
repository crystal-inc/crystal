/**
 * Converts a picture shader from GLSL ES 3.00 to the SkSL Crystal's programs run, by the rules
 * of the two languages alone: it knows no shader by name.
 *
 * SkSL runs no vertex stage, so the vertex shader's `main` goes in front of the fragment's. It
 * also lacks, and this supplies: screen-space derivatives (the function is evaluated again at the
 * neighbouring pixels, up to the expression), tables and arrays read at a computed index, loops
 * up to a computed bound, integer `%`, `round`, `transpose` and `clamp` of integers.
 */
import {
  mapBody,
  mapExpr,
  parseShader,
  printFunc,
  printStmts,
  ShaderUnsupportedError,
  visitBody,
  type Declaration,
  type Expr,
  type Func,
  type Shader,
  type Stmt,
} from '@repo/paint/glsl-syntax';
import { simplifyShader } from './simplifyShader';

export interface ShaderSource {
  readonly vertex: string;
  readonly fragment: string;
  /**
   * What stands for each uniform, as GLSL: a value, or an expression over names the host
   * declares. An array has one for each element.
   */
  readonly uniforms: Readonly<Record<string, string | readonly string[]>>;
  /** Names the host declares, which the result keeps to itself. */
  readonly hostNames: readonly string[];
  /** Samplers of a repeating tile of random values, drawn by a function here. */
  readonly noiseSamplers: readonly string[];
  /** The sampler of the picture the shader is an effect on: the host's `content`. */
  readonly pictureSampler?: string;
  /** The size it is read at, in pixels, when not the layer's own. */
  readonly pictureSize?: readonly [width: number, height: number];
}

const DERIVATIVE = /^(?:fwidth|dFdx|dFdy)$/;
/** A computed loop runs at most this many turns. */
const MAX_TURNS = 64;

/** Words of SkSL, its functions among them, that no declared name may take. */
export const SKSL_WORDS: ReadonlySet<string> = new Set(
  `if in do for int out half mat vec bool else true case void main uint enum this goto asm
  abs sin cos tan mod min max pow exp log dot any all not mix sign sqrt ceil step fract floor half2
  half3 half4 eval inout float const break while switch return false flat struct inline static
  extern public union template sample using asin acos atan exp2 log2 inversesqrt clamp smoothstep
  length distance cross normalize reflect refract faceforward inverse unpremul saturate`.split(
    /\s+/,
  ),
);

const id = (n: string): Expr => ({ k: 'id', n });
const num = (v: string): Expr => ({ k: 'num', v });
const call = (f: string, ...a: Expr[]): Expr => ({ k: 'call', f, a });
const bin = (op: string, a: Expr, b: Expr): Expr => ({ k: 'bin', op, a, b });
const local = (t: string, n: string, e?: Expr): Declaration => ({
  k: 'let',
  t,
  n,
  constant: false,
  e,
});

/** Marks a uniform nothing was given for; one the shader never reads is no loss. */
const UNBOUND = 'unbound:';

function parseExpr(text: string): Expr {
  const [func] = parseShader(`void main(){return ${text};}`).functions;
  const [statement] = func!.body;
  if (statement?.k !== 'return' || !statement.e)
    throw new ShaderUnsupportedError(`value ${text}`);
  return statement.e;
}

export function glslToSksl(source: ShaderSource): string {
  const names = new ShortNames(source.hostNames);
  // Both stages use their own helpers, under names that may be the same.
  const vertex = renamed(parseShader(source.vertex), names, 'v:');
  const fragment = renamed(parseShader(source.fragment), names, 'f:');
  const joined = withoutSamplerParams(joinStages(vertex, fragment, names));
  const bound = bindUniforms(joined, source, names);
  const small = simplifyShader(bound.functions, bound.globals);
  const functions = lowerLoops(small.functions, small.globals, names);
  const main = functions.at(-1)!;
  for (const { body } of functions)
    visitBody(body, (e) => {
      if (e.k === 'call' && /^texture/.test(e.f))
        throw new ShaderUnsupportedError('a picture');
      if (e.k === 'id' && e.n.startsWith(UNBOUND))
        throw new ShaderUnsupportedError(`no value for ${e.n}`);
    });
  const code = [...withDerivatives(functions.slice(0, -1), main)].map(
    printFunc,
  );
  return withHelpers(printStmts(small.globals), code.join(''));
}

/** Names of one, then two letters, the same for the same key. */
class ShortNames {
  private readonly taken: ReadonlySet<string>;
  private readonly given = new Map<string, string>();
  private count = 0;

  constructor(taken: readonly string[]) {
    this.taken = new Set(taken);
  }

  of(key: string): string {
    const known = this.given.get(key);
    if (known) return known;
    const letters = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
    let name: string;
    do {
      name = '';
      for (let n = this.count++; n >= 0; n = Math.floor(n / 52) - 1)
        name = letters[n % 52]! + name;
    } while (SKSL_WORDS.has(name) || this.taken.has(name));
    this.given.set(key, name);
    return name;
  }
}

/** Gives everything a stage declares a short name; what passes between stages keeps one name. */
function renamed(shader: Shader, names: ShortNames, stage: string): Shader {
  const own = new Set<string>();
  const add = (body: readonly Stmt[]): void => {
    for (const s of body) {
      if (s.k === 'let') own.add(s.n);
      else if (s.k === 'for') add([s.v, ...s.b]);
      else if (s.k === 'when') add([...s.a, ...s.b]);
      else if (s.k === 'block') add(s.b);
    }
  };
  add(shader.globals);
  for (const { n, params, body } of shader.functions) {
    if (n !== 'main') own.add(n);
    for (const param of params) own.add(param.n);
    add(body);
  }
  const passed = new Set([...shader.inputs.keys(), ...shader.outputs.keys()]);
  const short = (n: string): string =>
    own.has(n)
      ? names.of(`${stage}${n}`)
      : passed.has(n)
        ? names.of(`passed:${n}`)
        : n;
  const inBody = (body: readonly Stmt[]): Stmt[] =>
    renameDeclarations(
      mapBody(body, (whole) =>
        mapExpr(whole, (e) => {
          if (e.k === 'id') return id(short(e.n));
          return e.k === 'call' ? { ...e, f: short(e.f) } : e;
        }),
      ),
      short,
    );
  const keys = (map: ReadonlyMap<string, string>) =>
    new Map([...map].map(([n, t]) => [short(n), t]));
  return {
    uniforms: shader.uniforms,
    inputs: keys(shader.inputs),
    outputs: keys(shader.outputs),
    globals: inBody(shader.globals) as Declaration[],
    functions: shader.functions.map((func) => ({
      ...func,
      n: short(func.n),
      params: func.params.map((param) => ({ ...param, n: short(param.n) })),
      body: inBody(func.body),
    })),
  };
}

function renameDeclarations(
  body: readonly Stmt[],
  short: (n: string) => string,
): Stmt[] {
  const inside = (list: readonly Stmt[]) => renameDeclarations(list, short);
  return body.map((s): Stmt => {
    if (s.k === 'let') return { ...s, n: short(s.n) };
    if (s.k === 'when') return { ...s, a: inside(s.a), b: inside(s.b) };
    if (s.k === 'block') return { ...s, b: inside(s.b) };
    return s.k === 'for'
      ? { ...s, v: { ...s.v, n: short(s.v.n) }, b: inside(s.b) }
      : s;
  });
}

interface Joined extends Pick<Shader, 'globals' | 'functions'> {
  /** The answer's variable and the pixel's parameter, in `main`. */
  readonly arrays: Map<string, { readonly t: string; readonly size: number }>;
}

/** One `main(pixel)` that works out what the vertex stage would hand over, then draws. */
function joinStages(
  vertex: Shader,
  fragment: Shader,
  names: ShortNames,
): Joined {
  const [answer, ...more] = fragment.outputs.keys();
  if (!answer || more.length) throw new ShaderUnsupportedError('outputs');
  const pixel = id(names.of('pixel'));
  const mainOf = (shader: Shader): Func => {
    const main = shader.functions.find(({ n }) => n === 'main');
    if (!main) throw new ShaderUnsupportedError('no main');
    return main;
  };
  const resolution = id('u_resolution');
  const x: Expr = { k: 'dot', e: pixel, n: 'x' };
  // GLSL counts rows from the bottom.
  const y = bin('-', { k: 'dot', e: resolution, n: 'y' }, {
    k: 'dot',
    e: pixel,
    n: 'y',
  } as const);
  const [position] = vertex.inputs.keys();
  const corner = bin(
    '-',
    bin('/', bin('*', num('2.'), call('vec2', x, y)), resolution),
    num('1.'),
  );
  const placed = names.of('position');
  const coordinate = names.of('coordinate');
  const known = (body: readonly Stmt[]): Stmt[] =>
    mapBody(body, (whole) =>
      mapExpr(whole, (e) => {
        if (e.k !== 'id') return e;
        if (e.n === position) return call('vec4', corner, num('0.'), num('1.'));
        if (e.n === 'gl_Position') return id(placed);
        return e.n === 'gl_FragCoord' ? id(coordinate) : e;
      }),
    );
  const body: Stmt[] = [
    local('vec4', answer, call('vec4', num('0.'))),
    local('vec4', placed),
    local('vec4', coordinate, call('vec4', x, y, num('0.'), num('1.'))),
    ...[...vertex.outputs].map(([n, t]) => local(t, n)),
    { k: 'block', b: known(mainOf(vertex).body) },
    ...answering(known(mainOf(fragment).body), id(answer)),
    { k: 'return', e: id(answer) },
  ];
  const helpers = [vertex, fragment].flatMap(({ functions }) =>
    functions.filter(({ n }) => n !== 'main'),
  );
  const carried = new Set([...vertex.outputs.keys(), answer]);
  for (const { body: inside } of helpers)
    visitBody(inside, (e) => {
      if (e.k === 'id' && (carried.has(e.n) || e.n === 'gl_FragCoord'))
        throw new ShaderUnsupportedError('a function that reads the pixel');
    });
  return {
    arrays: new Map(),
    globals: [...vertex.globals, ...fragment.globals],
    functions: [
      ...helpers,
      {
        t: 'vec4',
        n: 'main',
        params: [{ mode: 'in', t: 'vec2', n: pixel.k === 'id' ? pixel.n : '' }],
        body,
      },
    ],
  };
}

/**
 * SkSL passes no sampler to a function. One that is always given the same sampler reads that
 * sampler itself; one given several has no equal here.
 */
function withoutSamplerParams(shader: Joined): Joined {
  const given = new Map<string, string>();
  const samplers = new Map(
    shader.functions.map(({ n, params }) => [
      n,
      params.flatMap(({ t }, at) => (/^sampler/.test(t) ? [at] : [])),
    ]),
  );
  if (![...samplers.values()].some((at) => at.length > 0)) return shader;
  // Callers stand after what they call, so a sampler handed on is known by then.
  const functions = shader.functions.toReversed().map((func) => {
    const own = new Map(
      func.params.flatMap(({ n }, at) => {
        const sampler = given.get(`${func.n}:${at}`);
        return sampler ? [[n, sampler] as const] : [];
      }),
    );
    const body = mapBody(func.body, (whole) =>
      mapExpr(whole, (e) => {
        if (e.k === 'id') return own.has(e.n) ? id(own.get(e.n)!) : e;
        const at = e.k === 'call' ? samplers.get(e.f) : undefined;
        if (e.k !== 'call' || !at?.length) return e;
        for (const index of at) {
          const sampler = e.a[index];
          const key = `${e.f}:${index}`;
          if (
            sampler?.k !== 'id' ||
            (given.get(key) ?? sampler.n) !== sampler.n
          )
            throw new ShaderUnsupportedError('a function of several pictures');
          given.set(key, sampler.n);
        }
        return { ...e, a: e.a.filter((_, index) => !at.includes(index)) };
      }),
    );
    return {
      ...func,
      params: func.params.filter(({ t }) => !/^sampler/.test(t)),
      body,
    };
  });
  return { ...shader, functions: functions.toReversed() };
}

/** `return;` in a fragment shader's `main` answers what it has written so far. */
function answering(body: readonly Stmt[], answer: Expr): Stmt[] {
  return body.map((s): Stmt => {
    const inside = (list: readonly Stmt[]) => answering(list, answer);
    if (s.k === 'return') return { k: 'return', e: answer };
    if (s.k === 'when') return { ...s, a: inside(s.a), b: inside(s.b) };
    return s.k === 'for' || s.k === 'block' ? { ...s, b: inside(s.b) } : s;
  });
}

/** Whether an index is known before the shader runs, as SkSL requires. */
const settledIndex = (e: Expr, turns: ReadonlySet<string>): boolean =>
  e.k === 'num' || (e.k === 'id' && turns.has(e.n));

/** Puts the uniforms' values in, and replaces what SkSL has another way to say. */
function bindUniforms(
  { globals, functions }: Joined,
  source: ShaderSource,
  names: ShortNames,
): Pick<Shader, 'globals' | 'functions'> {
  const values = new Map(
    Object.entries(source.uniforms).map(([n, value]) => [
      n,
      typeof value === 'string' ? parseExpr(value) : value.map(parseExpr),
    ]),
  );
  const added = new Map<string, Func>();
  /** `t name(int i)` answering each element, for a table the shader reads at a computed index. */
  const lookup = (
    key: string,
    t: string,
    elements: readonly Expr[],
  ): string => {
    if (elements.length === 0)
      throw new ShaderUnsupportedError(`nothing in ${key}`);
    const n = names.of(`table:${key}`);
    const i = names.of('index');
    added.set(n, {
      t,
      n,
      params: [{ mode: 'in', t: 'int', n: i }],
      body: [
        ...elements.slice(0, -1).map((e, at): Stmt => ({
          k: 'when',
          c: bin('==', id(i), num(String(at))),
          a: [{ k: 'return', e }],
          b: [],
        })),
        { k: 'return', e: elements.at(-1)! },
      ],
    });
    return n;
  };
  const tables = new Map<string, { t: string; elements: readonly Expr[] }>();
  for (const { n, t, e } of globals)
    if (e?.k === 'call' && e.f.endsWith('[]'))
      tables.set(n, { t, elements: e.a });
  for (const [n, value] of values)
    if (Array.isArray(value)) tables.set(n, { t: 'vec4', elements: value });

  const bind = (func: Func): Func => {
    const turns = new Set<string>();
    const arrays = new Map<string, { t: string; size: number }>();
    const scan = (body: readonly Stmt[]): void => {
      for (const s of body) {
        if (s.k === 'let' && s.size?.k === 'num')
          arrays.set(s.n, { t: s.t, size: Number(s.size.v) });
        if (s.k === 'for') {
          turns.add(s.v.n);
          scan(s.b);
        } else if (s.k === 'when') scan([...s.a, ...s.b]);
        else if (s.k === 'block') scan(s.b);
      }
    };
    scan(func.body);
    const change = (e: Expr): Expr => {
      if (e.k === 'id') {
        const value = values.get(e.n);
        if (value && !Array.isArray(value)) return value as Expr;
        if (
          /^u_/.test(e.n) &&
          !value &&
          e.n !== source.pictureSampler &&
          !source.noiseSamplers.includes(e.n)
        )
          return id(`${UNBOUND}${e.n}`);
        return e;
      }
      if (e.k === 'at' && e.e.k === 'id') {
        const table = tables.get(e.e.n);
        if (table) {
          if (e.i.k === 'num') return table.elements[Number(e.i.v)] ?? e;
          return call(lookup(e.e.n, table.t, table.elements), e.i);
        }
        const array = arrays.get(e.e.n);
        return array && !settledIndex(e.i, turns)
          ? call(arrayReader(array, added, names), e.e, e.i)
          : e;
      }
      if (e.k === 'bin' && e.op === '%') return call('_mod', e.a, e.b);
      if (e.k !== 'call') return e;
      if (/^(?:round|transpose|clamp)$/.test(e.f))
        return { ...e, f: `_${e.f}` };
      const [sampler, at] = e.a;
      if (!/^texture/.test(e.f) || sampler?.k !== 'id') return e;
      if (sampler.n === source.pictureSampler)
        return e.f === 'textureSize'
          ? source.pictureSize
            ? call('ivec2', ...source.pictureSize.map((side) => num(`${side}`)))
            : call('_pictureSize')
          : call('_picture', at!);
      return source.noiseSamplers.includes(sampler.n) ? call('_noise', at!) : e;
    };
    // An element assigned to is no value to look up.
    const whole = (e: Expr): Expr =>
      e.k === 'bin' && e.op.endsWith('=') && e.a.k === 'at'
        ? { ...e, b: mapExpr(e.b, change) }
        : mapExpr(e, change);
    return { ...func, body: mapBody(withFilledArrays(func.body), whole) };
  };
  const bound = functions.map(bind);
  return {
    globals: globals.filter(({ n }) => !tables.has(n)),
    // What a function calls stands before it; a table's elements call nothing.
    functions: [...added.values(), ...bound],
  };
}

/** SkSL declares an array empty: the values it starts with are assigned after it. */
function withFilledArrays(body: readonly Stmt[]): Stmt[] {
  return body.flatMap((s): Stmt[] => {
    switch (s.k) {
      case 'let':
        return s.e?.k === 'call' && s.e.f.endsWith('[]')
          ? [
              {
                ...s,
                constant: false,
                size: s.size ?? num(String(s.e.a.length)),
                e: undefined,
              },
              ...s.e.a.map((value, i): Stmt => ({
                k: 'do',
                e: bin('=', { k: 'at', e: id(s.n), i: num(String(i)) }, value),
              })),
            ]
          : [s];
      case 'when':
        return [{ ...s, a: withFilledArrays(s.a), b: withFilledArrays(s.b) }];
      case 'for':
      case 'block':
        return [{ ...s, b: withFilledArrays(s.b) }];
      default:
        return [s];
    }
  });
}

/** `t name(t a[n], int i)`, for an array of the shader's own. */
function arrayReader(
  { t, size }: { t: string; size: number },
  added: Map<string, Func>,
  names: ShortNames,
): string {
  const n = names.of(`array:${t}:${size}`);
  const [a, i, j] = ['elements', 'index', 'turn'].map((key) => names.of(key));
  added.set(n, {
    t,
    n,
    params: [
      // Printed as `t a[n]`: SkSL takes the size after either.
      { mode: 'in', t: `${t}[${size}]`, n: a! },
      { mode: 'in', t: 'int', n: i! },
    ],
    body: [
      {
        k: 'for',
        v: local('int', j!, num('0')),
        c: bin('<', id(j!), num(String(size))),
        s: { k: 'post', op: '++', e: id(j!) },
        b: [
          {
            k: 'when',
            c: bin('==', id(j!), id(i!)),
            a: [{ k: 'return', e: { k: 'at', e: id(a!), i: id(j!) } }],
            b: [],
          },
        ],
      },
      { k: 'return', e: { k: 'at', e: id(a!), i: num('0') } },
    ],
  });
  return n;
}

/** Turns a loop whose bound or step is computed into a counted one that leaves early. */
function lowerLoops(
  functions: readonly Func[],
  globals: readonly Declaration[],
  names: ShortNames,
): Func[] {
  const constants = new Set(globals.map(({ n }) => n));
  const settled = (e: Expr): boolean => {
    let known = true;
    mapExpr(e, (inner) => {
      if (inner.k === 'id' && !constants.has(inner.n)) known = false;
      if (inner.k === 'call' && !/^(?:int|float)$/.test(inner.f)) known = false;
      return inner;
    });
    return known;
  };
  const lower = (body: readonly Stmt[], depth: number): Stmt[] =>
    body.map((s): Stmt => {
      if (s.k === 'when')
        return { ...s, a: lower(s.a, depth), b: lower(s.b, depth) };
      if (s.k === 'block') return { ...s, b: lower(s.b, depth) };
      // Only a global may be `const` here: a local's value may be computed.
      if (s.k === 'let') return { ...s, constant: false };
      if (s.k !== 'for') return s;
      const b = lower(s.b, depth + 1);
      const { v, c } = s;
      const step =
        s.s.k === 'bin' && s.s.op === '+='
          ? s.s.b
          : (s.s.k === 'post' || s.s.k === 'un') && s.s.op === '++'
            ? num('1')
            : null;
      if (c.k !== 'bin' || c.a.k !== 'id' || c.a.n !== v.n || !v.e)
        throw new ShaderUnsupportedError('a loop');
      if (settled(v.e) && settled(c.b) && (!step || settled(step)))
        return { ...s, b };
      if (!step) throw new ShaderUnsupportedError('a loop');
      const turn = names.of(`turn:${depth}`);
      const value = bin(
        '+',
        v.e,
        bin('*', call(v.t, id(turn)), call(v.t, step)),
      );
      return {
        k: 'for',
        v: local('int', turn, num('0')),
        c: bin('<', id(turn), num(String(MAX_TURNS))),
        s: { k: 'post', op: '++', e: id(turn) },
        b: [
          { ...v, constant: false, e: value },
          {
            k: 'when',
            c: { k: 'un', op: '!', e: c },
            a: [{ k: 'break' }],
            b: [],
          },
          ...b,
        ],
      };
    });
  return functions.map((func) => ({ ...func, body: lower(func.body, 0) }));
}

const PART: Readonly<Record<string, string>> = {
  float: 'x',
  vec2: 'xy',
  vec3: 'xyz',
  vec4: 'xyzw',
};

/** A value read back from the vec4 a probe answers in. */
function unpacked(t: string, probe: Expr): Expr {
  const part = (n: string): Expr => ({ k: 'dot', e: probe, n });
  if (t === 'int') return call('int', part('x'));
  if (t === 'bool') return bin('>', part('x'), num('.5'));
  const n = PART[t];
  if (!n) throw new ShaderUnsupportedError(`derivative through ${t}`);
  return part(n);
}

/**
 * Replaces derivatives by differences. A function that takes one becomes three:
 * `f0` for use inside probes, its own derivatives a constant step; `fp`, the probe, which stops
 * at the numbered expression and answers its value; and `f1`, the function itself, which also
 * takes its arguments' values at the pixels to the right and above and probes there. `main` finds
 * its neighbours by itself.
 */
function* withDerivatives(
  helpers: readonly Func[],
  main: Func,
): Generator<Func> {
  const taking = new Map<string, Func>();
  const takes = (func: Func): boolean => {
    let found = false;
    visitBody(func.body, (e) => {
      if (e.k === 'call' && (DERIVATIVE.test(e.f) || taking.has(e.f)))
        found = true;
    });
    return found;
  };
  // Inside a probe: no probing further.
  const flat = (whole: Expr): Expr =>
    mapExpr(whole, (e) => {
      if (e.k !== 'call') return e;
      if (DERIVATIVE.test(e.f)) return call('_step', ...e.a);
      return taking.has(e.f) ? { ...e, f: `${e.f}0` } : e;
    });

  const split = (func: Func) => {
    let stops = 0;
    const isMain = func.n === 'main';
    const probeAt = (axis: 'x' | 'y', stop: number, turn: Expr): Expr =>
      call(
        `${func.n}p`,
        ...(isMain
          ? [
              bin(
                '+',
                id(func.params[0]!.n),
                axis === 'x'
                  ? call('vec2', num('1.'), num('0.'))
                  : call('vec2', num('0.'), { k: 'un', op: '-', e: num('1.') }),
              ),
            ]
          : func.params.map(({ n }) => id(`${n}${axis}`))),
        num(String(stop)),
        turn,
      );
    const walk = (
      body: readonly Stmt[],
      loops: readonly string[],
    ): { near: Stmt[]; probe: Stmt[] } => {
      const near: Stmt[] = [];
      const probe: Stmt[] = [];
      const turn = loops.reduce<Expr>(
        (sum, n, level) =>
          bin(
            '+',
            sum,
            bin('*', call('float', id(n)), num(`${MAX_TURNS ** level}.`)),
          ),
        num('0.'),
      );
      const stopAt = (e: Expr): number => {
        stops += 1;
        const here = bin('==', id('_s'), num(String(stops)));
        const inTurn = bin(
          '<',
          call('abs', bin('-', turn, id('_i'))),
          num('.5'),
        );
        probe.push({
          k: 'when',
          c: loops.length ? bin('&&', here, inTurn) : here,
          a: [{ k: 'return', e: call('_pack', flat(e)) }],
          b: [],
        });
        return stops;
      };
      const lift = (e: Expr): Expr => {
        if (e.k !== 'call') {
          if (e.k === 'bin') return { ...e, a: lift(e.a), b: lift(e.b) };
          if (e.k === 'if')
            return { ...e, c: lift(e.c), a: lift(e.a), b: lift(e.b) };
          if (e.k === 'at') return { ...e, e: lift(e.e), i: lift(e.i) };
          return e.k === 'num' || e.k === 'id' ? e : { ...e, e: lift(e.e) };
        }
        const a = e.a.map(lift);
        if (DERIVATIVE.test(e.f)) {
          const stop = stopAt(e.a[0]!);
          return call(
            `_${e.f}`,
            a[0]!,
            ...(e.f === 'dFdy' ? [] : [probeAt('x', stop, turn)]),
            ...(e.f === 'dFdx' ? [] : [probeAt('y', stop, turn)]),
          );
        }
        const taker = taking.get(e.f);
        if (!taker) return { ...e, a };
        const at = e.a.map((argument, i) => ({
          t: taker.params[i]!.t,
          stop: stopAt(argument),
        }));
        const beside = (axis: 'x' | 'y') =>
          at.map(({ t, stop }) => unpacked(t, probeAt(axis, stop, turn)));
        return call(`${e.f}1`, ...a, ...beside('x'), ...beside('y'));
      };
      for (const s of body) {
        // Stops go in front of the statement they are in.
        const both = (change: (one: 'near' | 'probe') => Stmt) => {
          const lifted = change('near');
          probe.push(change('probe'));
          near.push(lifted);
        };
        const by = { near: lift, probe: flat };
        if (s.k === 'when') {
          const c = lift(s.c);
          const a = walk(s.a, loops);
          const b = walk(s.b, loops);
          near.push({ ...s, c, a: a.near, b: b.near });
          probe.push({ ...s, c: flat(s.c), a: a.probe, b: b.probe });
        } else if (s.k === 'for') {
          const b = walk(s.b, [...loops, s.v.n]);
          near.push({ ...s, b: b.near });
          probe.push({ ...s, b: b.probe });
        } else if (s.k === 'block') {
          const b = walk(s.b, loops);
          near.push({ ...s, b: b.near });
          probe.push({ ...s, b: b.probe });
        } else if (s.k === 'let')
          both((one) => ({ ...s, e: s.e && by[one](s.e) }));
        else if (s.k === 'do') both((one) => ({ ...s, e: by[one](s.e) }));
        else if (s.k === 'return' && s.e)
          both((one) => {
            const e = by[one](s.e!);
            return { ...s, e: one === 'probe' ? call('_pack', e) : e };
          });
        else both(() => s);
      }
      return { near, probe };
    };
    return walk(func.body, []);
  };
  const probeParams = [
    { mode: 'in', t: 'int', n: '_s' },
    { mode: 'in', t: 'float', n: '_i' },
  ] as const;
  for (const func of helpers) {
    if (!takes(func)) {
      yield func;
      continue;
    }
    if (func.t === 'void' || func.params.some(({ mode }) => mode !== 'in'))
      throw new ShaderUnsupportedError('a derivative in a procedure');
    const { near, probe } = split(func);
    yield { ...func, n: `${func.n}0`, body: mapBody(func.body, flat) };
    yield {
      t: 'vec4',
      n: `${func.n}p`,
      params: [...func.params, ...probeParams],
      body: probe,
    };
    yield {
      ...func,
      n: `${func.n}1`,
      params: [
        ...func.params,
        ...(['x', 'y'] as const).flatMap((axis) =>
          func.params.map((param) => ({ ...param, n: `${param.n}${axis}` })),
        ),
      ],
      body: near,
    };
    taking.set(func.n, func);
  }
  const [pixel] = main.params;
  const scaled = bin('*', id('_p'), id('pixelScale'));
  const enter: Stmt = local('vec2', pixel!.n, scaled);
  const entry = { ...main, params: [{ ...pixel!, n: '_p' }] };
  if (!takes(main)) {
    yield { ...entry, body: [enter, ...main.body] };
    return;
  }
  const { near, probe } = split(main);
  yield {
    ...main,
    n: 'mainp',
    params: [...main.params, ...probeParams],
    body: probe,
  };
  yield { ...entry, body: [enter, ...near] };
}

/** Functions SkSL has no equal of, each written for every type it is used with. */
const HELPERS: readonly (readonly [name: string, source: string])[] = [
  ['_mod', 'int _mod(int a,int b){return a-b*(a/b);}'],
  [
    '_transpose',
    'mat2 _transpose(mat2 m){return mat2(m[0][0],m[1][0],m[0][1],m[1][1]);}',
  ],
  [
    '_clamp',
    [
      'int _clamp(int v,int a,int b){return v<a?a:v>b?b:v;}',
      ...['float', 'vec2', 'vec3', 'vec4'].map(
        (t) => `${t} _clamp(${t} v,float a,float b){return clamp(v,a,b);}`,
      ),
      ...['vec2', 'vec3', 'vec4'].map(
        (t) => `${t} _clamp(${t} v,${t} a,${t} b){return clamp(v,a,b);}`,
      ),
    ].join(''),
  ],
  // The picture is drawn into the layer's own box, and its edge pixels go on past it. Its colours
  // are multiplied by their alpha, as in the textures Paper's package makes.
  [
    '_picture',
    'vec4 _picture(vec2 u){vec2 h=min(vec2(.5/pixelScale),size*.5);return content.eval(clamp(u*size,h,size-h));}',
  ],
  ['_pictureSize', 'ivec2 _pictureSize(){return ivec2(size*pixelScale);}'],
  // The tile repeats every 128 texels, as the texture it stands for does.
  [
    '_noise',
    'vec4 _noise(vec2 u){vec2 p=floor(fract(u)*128.);vec3 q=fract(p.xyx*vec3(.1031,.103,.0973));q+=dot(q,q.yxz+33.33);return vec4(fract((q.xxy+q.yzz)*q.zyx),1.);}',
  ],
  ...(
    [
      ['_round', (t) => `${t} _round(${t} v){return floor(v+.5);}`],
      [
        '_step',
        (t) => `${t} _step(${t} v){return ${t}(1./(size.y*pixelScale));}`,
      ],
      [
        '_fwidth',
        (t, n) =>
          `${t} _fwidth(${t} v,vec4 a,vec4 b){return abs(a.${n}-v)+abs(b.${n}-v);}`,
      ],
      ['_dFdx', (t, n) => `${t} _dFdx(${t} v,vec4 a){return a.${n}-v;}`],
      ['_dFdy', (t, n) => `${t} _dFdy(${t} v,vec4 a){return a.${n}-v;}`],
    ] as readonly [string, (t: string, n: string) => string][]
  ).map(
    ([name, write]) =>
      [
        name,
        ['float', 'vec2', 'vec3'].map((t) => write(t, PART[t]!)).join(''),
      ] as const,
  ),
  [
    '_pack',
    'vec4 _pack(float v){return vec4(v,0.,0.,0.);}vec4 _pack(vec2 v){return vec4(v,0.,0.);}vec4 _pack(vec3 v){return vec4(v,0.);}vec4 _pack(vec4 v){return v;}vec4 _pack(int v){return vec4(float(v));}vec4 _pack(bool v){return vec4(v?1.:0.);}',
  ],
];

function withHelpers(globals: string, code: string): string {
  const used = HELPERS.filter(([name]) => code.includes(`${name}(`));
  return `${globals}${used.map(([, source]) => source).join('')}${code}`;
}
