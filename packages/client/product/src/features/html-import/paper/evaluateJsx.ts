/**
 * Works out what a module of React code draws, without running it: its syntax tree is walked by
 * this interpreter, which knows values, a component's props and the handful of array, text and
 * number operations design code uses. It reaches nothing outside the module: no global, no
 * prototype, no import. What it cannot answer is `UNKNOWN`, and the caller reports it.
 */
import {
  EvaluationLimitError,
  MAX_ITEMS,
  MAX_TEXT,
  type EvaluationBudget,
} from './evaluationBudget';
import type { Syntax } from './parseReactCode';

/** A value only running the code could give. */
export const UNKNOWN = Symbol('unknown');

export class JsxElement {
  /** An HTML tag, a component of the module, or the name of one it only imports. */
  readonly type: string | Component;
  readonly name: string;
  readonly props: Readonly<Record<string, unknown>>;
  constructor(
    type: string | Component,
    name: string,
    props: Readonly<Record<string, unknown>>,
  ) {
    this.type = type;
    this.name = name;
    this.props = props;
  }
}

/** A function of the module: a component, a helper or a callback. */
export class Component {
  readonly name: string;
  readonly invoke: (args: readonly unknown[]) => unknown;
  constructor(invoke: (args: readonly unknown[]) => unknown, name: string) {
    this.invoke = invoke;
    this.name = name;
  }
  /** What the component draws for these props. */
  render(props: Readonly<Record<string, unknown>>): unknown {
    return this.invoke([props]);
  }
}

/** A statement the interpreter has no answer for: its component stays undrawn. */
class Unanswerable extends Error {}

const MAX_DEPTH = 200;

type Scope = { readonly names: Map<string, unknown>; readonly parent?: Scope };
/** An object of the code, or the props of an element. */
export type Values = Record<string, unknown>;
type Method = (target: never, args: readonly unknown[]) => unknown;
/** What a statement answers when it does not return. */
const NEXT = Symbol('next');

const record = (entries: Iterable<readonly [string, unknown]> = []): Values => {
  const values = Object.create(null) as Values;
  for (const [key, value] of entries) values[key] = value;
  return values;
};

export function isValues(value: unknown): value is Values {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    !(value instanceof JsxElement) &&
    !(value instanceof Component)
  );
}

function isPlain(value: unknown): value is string | number | boolean | null {
  return (
    value === null || ['string', 'number', 'boolean'].includes(typeof value)
  );
}

function bounded<T extends string | readonly unknown[]>(value: T): T {
  (typeof value === 'string' ? fitsText : fits)(value.length);
  return value;
}

/** Whether a list of this length may be made; asked before it is. */
function fits(length: number): void {
  if (length > MAX_ITEMS) throw new EvaluationLimitError('list length');
}

function fitsText(length: number): void {
  if (length > MAX_TEXT) throw new EvaluationLimitError('text length');
}

/** How many items a value adds to the list it is spread into. */
const spreadLength = (value: unknown): number =>
  Array.isArray(value) ? value.length : 1;

const total = (
  items: readonly unknown[],
  length: (item: unknown) => number,
): number => items.reduce((sum: number, item) => sum + length(item), 0);

/**
 * Whether a method can take these arguments. Text and numbers take plain ones only: turning a
 * list into text would walk everything in it.
 */
function takes(
  name: string,
  target: unknown,
  args: readonly unknown[],
): boolean {
  return Array.isArray(target) && name !== 'join' && name !== 'slice'
    ? true
    : args.every((arg) => arg === undefined || isPlain(arg));
}

/** What an operator reads of the texts it is given. */
function operandCost(operator: string, left: unknown, right: unknown): number {
  if (typeof left !== 'string' || typeof right !== 'string')
    // Compared with a number, a text is read as one.
    return /^[!=]=$/.test(operator)
      ? total([left, right], (side) =>
          typeof side === 'string' ? side.length : 0,
        )
      : 0;
  return /^[=!<>]/.test(operator)
    ? Math.min(left.length, right.length)
    : left.length + right.length;
}

/** At least what a method reads and makes, known before it runs. */
function methodCost(
  name: string,
  target: string | readonly unknown[],
  args: readonly unknown[],
): number {
  if (typeof target === 'string')
    // A search may compare the whole of what it looks for at every place.
    return ['includes', 'indexOf', 'split'].includes(name)
      ? target.length * Math.max(1, String(args[0] ?? '').length)
      : target.length;
  if (name === 'concat') return target.length + total(args, spreadLength);
  if (name === 'flat') return target.length + total(target, spreadLength);
  if (name === 'join') {
    const separator = args[0] === undefined ? 1 : String(args[0]).length;
    return total(
      target,
      (item) => separator + (typeof item === 'string' ? item.length : 1),
    );
  }
  if (name === 'includes' || name === 'indexOf')
    return (
      target.length *
      (typeof args[0] === 'string' ? Math.max(1, args[0].length) : 1)
    );
  return target.length;
}

/** Text as a template or `+` writes it, or null for a value with no plain text. */
function asText(value: unknown): string | null {
  return isPlain(value) || value === undefined ? String(value) : null;
}

const each = (
  items: readonly unknown[],
  callback: unknown,
): unknown[] | null =>
  callback instanceof Component
    ? items.map((item, index) => callback.invoke([item, index, items]))
    : null;

/** The items whose callback answers as asked, or null when one of the answers is unknown. */
function pick(items: readonly unknown[], callback: unknown): unknown[] | null {
  const answers = each(items, callback);
  if (!answers || answers.includes(UNKNOWN)) return null;
  return items.filter((_, index) => answers[index]);
}

/** Looks for an item from a place on; unknown where the code alone does not tell. */
const search =
  (
    find: (
      items: readonly unknown[],
      item: unknown,
      from?: number,
    ) => number | boolean,
  ): Method =>
  (items: unknown[], [item, from]) =>
    item === UNKNOWN ||
    items.includes(UNKNOWN) ||
    (from !== undefined && typeof from !== 'number')
      ? UNKNOWN
      : find(items, item, from);

const ARRAY_METHODS: Readonly<Record<string, Method>> = {
  map: (items: unknown[], [callback]) => each(items, callback) ?? UNKNOWN,
  flatMap: (items: unknown[], [callback]) => {
    const answers = each(items, callback);
    if (!answers) return UNKNOWN;
    fits(total(answers, spreadLength));
    return answers.flat();
  },
  filter: (items: unknown[], [callback]) => pick(items, callback) ?? UNKNOWN,
  find: (items: unknown[], [callback]) => {
    const found = pick(items, callback);
    return found ? found[0] : UNKNOWN;
  },
  some: (items: unknown[], [callback]) => {
    const found = pick(items, callback);
    return found ? found.length > 0 : UNKNOWN;
  },
  every: (items: unknown[], [callback]) => {
    const found = pick(items, callback);
    return found ? found.length === items.length : UNKNOWN;
  },
  reduce: (items: unknown[], [callback, ...start]) => {
    if (!(callback instanceof Component)) return UNKNOWN;
    const run = (total: unknown, item: unknown, index: number) =>
      callback.invoke([total, item, index]);
    return start.length ? items.reduce(run, start[0]) : UNKNOWN;
  },
  slice: (items: unknown[], [from, to]) =>
    items.slice(from as number, to as number),
  concat: (items: unknown[], args) => items.concat(...args),
  reverse: (items: unknown[]) => [...items].reverse(),
  flat: (items: unknown[]) => items.flat(),
  includes: search((items, item, from) => items.includes(item, from)),
  indexOf: search((items, item, from) => items.indexOf(item, from)),
  join: (items: unknown[], [separator]) => {
    const texts = items.map((item) => asText(item ?? ''));
    return texts.includes(null)
      ? UNKNOWN
      : texts.join(separator === undefined ? ',' : String(separator));
  },
};

const TEXT_METHODS: Readonly<Record<string, Method>> = {
  ...Object.fromEntries(
    (
      [
        'toUpperCase',
        'toLowerCase',
        'trim',
        'slice',
        'charAt',
        'includes',
        'startsWith',
        'endsWith',
        'indexOf',
        'toString',
      ] as const
    ).map((name): [string, Method] => [
      name,
      (text: string, args) =>
        (text[name] as (...args: unknown[]) => unknown)(...args),
    ]),
  ),
  // One item past what a list may hold is enough to refuse the rest.
  split: (text: string, [separator, limit]) =>
    text.split(
      separator as string,
      Math.min(
        limit === undefined ? Infinity : Number(limit) >>> 0,
        MAX_ITEMS + 1,
      ),
    ),
  repeat: (text: string, [count]) => {
    const times = Number(count);
    if (!(times >= 0)) return UNKNOWN;
    if (text.length * times > MAX_TEXT)
      throw new EvaluationLimitError('repeat');
    return text.repeat(times);
  },
  padStart: (text: string, [length, fill]) =>
    Number(length) > MAX_TEXT
      ? UNKNOWN
      : text.padStart(Number(length), String(fill ?? ' ')),
};

const NUMBER_METHODS: Readonly<Record<string, Method>> = {
  toFixed: (value: number, [digits]) => {
    const count = Number(digits ?? 0);
    return count >= 0 && count <= 100 ? value.toFixed(count) : UNKNOWN;
  },
  toString: (value: number, [radix]: readonly unknown[]) => {
    const base = Number(radix ?? 10);
    return base >= 2 && base <= 36 ? value.toString(base) : UNKNOWN;
  },
};

const MATH_METHODS = new Set(
  'abs ceil cos floor hypot max min pow round sign sin sqrt tan trunc'.split(
    ' ',
  ),
);

/** `Math.round(…)`, `Array.from(…)`, `Object.entries(…)`: the globals design code computes with. */
function callGlobal(
  owner: string,
  name: string,
  args: readonly unknown[],
  budget: EvaluationBudget,
): unknown {
  if (args.includes(UNKNOWN)) return UNKNOWN;
  if (owner === 'Math' && MATH_METHODS.has(name))
    return !args.every((arg) => isPlain(arg) && typeof arg !== 'string')
      ? UNKNOWN
      : (Math as unknown as Record<string, (...args: number[]) => number>)[
          name
        ]!(...args.map(Number));
  if (owner === 'Array' && name === 'from') {
    const [source, callback] = args;
    const length =
      Array.isArray(source) || typeof source === 'string'
        ? source.length
        : isValues(source) && typeof source.length === 'number'
          ? source.length
          : NaN;
    if (!(length >= 0)) return UNKNOWN;
    fits(length);
    budget.copyOf([], length);
    const items =
      Array.isArray(source) || typeof source === 'string'
        ? [...source]
        : Array.from({ length }, () => undefined);
    return callback === undefined ? items : (each(items, callback) ?? UNKNOWN);
  }
  if (owner === 'Object' && (isValues(args[0]) || Array.isArray(args[0]))) {
    const keys = Object.keys(args[0]);
    fits(keys.length);
    // An entry is a list of its own.
    budget.copyOf(keys, keys.length * (name === 'entries' ? 4 : 1));
    if (name === 'keys') return keys;
    if (name === 'values') return Object.values(args[0]);
    if (name === 'entries') return Object.entries(args[0]);
  }
  return UNKNOWN;
}

/** `==`: two kinds of plain values are compared as numbers, nothing is equal only to nothing. */
function looselyEqual(left: unknown, right: unknown): unknown {
  const [a, b] = [left ?? null, right ?? null];
  if (a === b) return true;
  if (a === null || b === null || typeof a === typeof b) return false;
  return isPlain(a) && isPlain(b) ? Number(a) === Number(b) : UNKNOWN;
}

function binary(operator: string, left: unknown, right: unknown): unknown {
  if (left === UNKNOWN || right === UNKNOWN) return UNKNOWN;
  if (operator === '===') return left === right;
  if (operator === '!==') return left !== right;
  if (operator === '==') return looselyEqual(left, right);
  if (operator === '!=') {
    const equal = looselyEqual(left, right);
    return equal === UNKNOWN ? UNKNOWN : !equal;
  }
  if (
    operator === '+' &&
    (typeof left === 'string' || typeof right === 'string')
  ) {
    const [a, b] = [asText(left), asText(right)];
    return a === null || b === null ? UNKNOWN : bounded(a + b);
  }
  if (typeof left !== typeof right || !isPlain(left) || !isPlain(right))
    return UNKNOWN;
  if (operator === '<') return left! < right!;
  if (operator === '>') return left! > right!;
  if (operator === '<=') return left! <= right!;
  if (operator === '>=') return left! >= right!;
  const [a, b] = [Number(left), Number(right)];
  switch (operator) {
    case '+':
      return a + b;
    case '-':
      return a - b;
    case '*':
      return a * b;
    case '/':
      return a / b;
    case '%':
      return a % b;
    case '**':
      return a ** b;
    default:
      return UNKNOWN;
  }
}

/** JSX text as React keeps it: lines trimmed and joined by a space, blank ones dropped. */
function jsxText(raw: string): string {
  const lines = raw.split(/\r\n|\n|\r/);
  return lines
    .map((line, index) => {
      let text = line.replace(/\t/g, ' ');
      if (index > 0) text = text.replace(/^ +/, '');
      if (index < lines.length - 1) text = text.replace(/ +$/, '');
      return text;
    })
    .filter(Boolean)
    .join(' ');
}

const TYPE_ONLY = new Set([
  'TSAsExpression',
  'TSSatisfiesExpression',
  'TSNonNullExpression',
  'TSTypeAssertion',
  'TSInstantiationExpression',
  'ParenthesizedExpression',
  'ChainExpression',
]);

/** Answers what a parsed module draws: one value per frame, in order. */
export function evaluateModule(
  program: Syntax,
  budget: EvaluationBudget,
): unknown[] {
  const interpreter = new Interpreter(budget);
  return interpreter.module(program.body as Syntax[]);
}

/**
 * The component a module exports. `resolve` answers the components it imports by their module
 * name; an import it does not know stays a name.
 */
export function evaluateComponent(
  program: Syntax,
  resolve: (source: string) => Component | undefined,
  budget: EvaluationBudget,
): Component | undefined {
  return new Interpreter(budget).component(program.body as Syntax[], resolve);
}

class Interpreter {
  private readonly budget: EvaluationBudget;
  private depth = 0;

  constructor(budget: EvaluationBudget) {
    this.budget = budget;
  }

  component(
    statements: readonly Syntax[],
    resolve: (source: string) => Component | undefined,
  ): Component | undefined {
    const names = new Map<string, unknown>();
    for (const statement of statements) {
      if (statement.type !== 'ImportDeclaration') continue;
      const imported = resolve((statement.source as Syntax).value as string);
      for (const specifier of statement.specifiers as Syntax[])
        if (imported)
          names.set((specifier.local as Syntax).name as string, imported);
    }
    return this.exported(statements, { names }).find(
      (value) => value instanceof Component,
    );
  }

  module(statements: readonly Syntax[]): unknown[] {
    return this.exported(statements, { names: new Map() }).map((root) =>
      root instanceof Component ? root.render(record()) : root,
    );
  }

  /** What the module gives out: its default export and bare JSX, or else its last component. */
  private exported(statements: readonly Syntax[], scope: Scope): unknown[] {
    // A function may be used above the line that declares it.
    for (const statement of statements) {
      const declaration = declarationOf(statement);
      if (declaration?.type === 'FunctionDeclaration' && declaration.id)
        this.statement(declaration, scope);
    }
    const drawn: unknown[] = [];
    let last: Component | undefined;
    for (const statement of statements) {
      if (statement.type === 'ExpressionStatement') {
        drawn.push(this.value(statement.expression as Syntax, scope));
        continue;
      }
      if (statement.type === 'ExportDefaultDeclaration') {
        const declared = statement.declaration as Syntax;
        const value = declared.type.startsWith('Function')
          ? this.closure(declared, scope)
          : this.value(declared, scope);
        // Drawn after the whole module is read: it may use a component written below it.
        drawn.push(value);
        continue;
      }
      const declaration = declarationOf(statement);
      if (declaration?.type === 'VariableDeclaration')
        this.statement(declaration, scope);
      else if (declaration?.type !== 'FunctionDeclaration') continue;
      const { id } = (declaration.declarations as Syntax[] | undefined)?.at(
        -1,
      ) ?? { id: declaration.id };
      const value = scope.names.get((id as Syntax).name as string);
      if (value instanceof Component) last = value;
    }
    return drawn.length > 0 ? drawn : last ? [last] : [];
  }

  private closure(node: Syntax, scope: Scope, name = ''): Component {
    const own = (node.id as { name?: string } | null | undefined)?.name ?? name;
    return new Component((args) => {
      this.budget.step();
      if (this.depth >= MAX_DEPTH) throw new EvaluationLimitError('depth');
      this.depth += 1;
      try {
        const local: Scope = { names: new Map(), parent: scope };
        (node.params as Syntax[]).forEach((parameter, index) =>
          parameter.type === 'RestElement'
            ? this.bind(parameter.argument as Syntax, args.slice(index), local)
            : this.bind(parameter, args[index], local),
        );
        const body = node.body as Syntax;
        if (body.type !== 'BlockStatement') return this.value(body, local);
        const result = this.block(body.body as Syntax[], local);
        return result === NEXT ? undefined : result;
      } catch (error) {
        if (error instanceof Unanswerable) return UNKNOWN;
        throw error;
      } finally {
        this.depth -= 1;
      }
    }, own);
  }

  private block(statements: readonly Syntax[], scope: Scope): unknown {
    // A function may be used above the line that declares it.
    for (const statement of statements)
      if (statement.type === 'FunctionDeclaration')
        this.statement(statement, scope);
    for (const statement of statements) {
      const result = this.statement(statement, scope);
      if (result !== NEXT) return result;
    }
    return NEXT;
  }

  private statement(node: Syntax, scope: Scope): unknown {
    this.budget.step();
    switch (node.type) {
      case 'FunctionDeclaration': {
        const closure = this.closure(node, scope);
        scope.names.set(closure.name, closure);
        return NEXT;
      }
      case 'VariableDeclaration':
        for (const declarator of node.declarations as Syntax[]) {
          const target = declarator.id as Syntax;
          const init = declarator.init as Syntax | null;
          this.bind(
            target,
            init
              ? this.value(init, scope, target.name as string | undefined)
              : undefined,
            scope,
          );
        }
        return NEXT;
      case 'ReturnStatement':
        return node.argument
          ? this.value(node.argument as Syntax, scope)
          : undefined;
      case 'BlockStatement':
        return this.block(node.body as Syntax[], {
          names: new Map(),
          parent: scope,
        });
      case 'IfStatement': {
        const test = this.value(node.test as Syntax, scope);
        if (test === UNKNOWN) throw new Unanswerable();
        const branch = (
          test ? node.consequent : node.alternate
        ) as Syntax | null;
        return branch ? this.statement(branch, scope) : NEXT;
      }
      case 'EmptyStatement':
      case 'TSTypeAliasDeclaration':
      case 'TSInterfaceDeclaration':
        return NEXT;
      default:
        throw new Unanswerable();
    }
  }

  /** Gives a parameter or declaration pattern its values. */
  private bind(pattern: Syntax, value: unknown, scope: Scope): void {
    switch (pattern.type) {
      case 'Identifier':
        scope.names.set(pattern.name as string, value);
        return;
      case 'AssignmentPattern':
        this.bind(
          pattern.left as Syntax,
          value === undefined
            ? this.value(pattern.right as Syntax, scope)
            : value,
          scope,
        );
        return;
      case 'ObjectPattern': {
        const taken = new Set<string>();
        for (const property of pattern.properties as Syntax[]) {
          if (property.type === 'RestElement') {
            const rest = isValues(value)
              ? this.entries(value).filter(([key]) => !taken.has(key))
              : [];
            this.bind(property.argument as Syntax, record(rest), scope);
            continue;
          }
          const key = this.key(property, scope);
          if (key === null) throw new Unanswerable();
          taken.add(key);
          this.bind(property.value as Syntax, this.member(value, key), scope);
        }
        return;
      }
      case 'ArrayPattern':
        (pattern.elements as (Syntax | null)[]).forEach((element, index) => {
          if (element?.type === 'RestElement')
            this.bind(
              element.argument as Syntax,
              Array.isArray(value) ? this.copied(value).slice(index) : UNKNOWN,
              scope,
            );
          else if (element)
            this.bind(element, this.member(value, String(index)), scope);
        });
        return;
      default:
        throw new Unanswerable();
    }
  }

  /** A property's name, or null when it is computed from something unknown. */
  private key(property: Syntax, scope: Scope): string | null {
    const node = (property.key ?? property.property) as Syntax;
    if (!property.computed)
      return node.type === 'Identifier'
        ? (node.name as string)
        : String(node.value);
    return asText(this.value(node, scope));
  }

  /** An own property only: nothing here reaches a prototype. */
  private member(target: unknown, key: string): unknown {
    if (typeof target === 'string' || Array.isArray(target)) {
      if (key === 'length') return target.length;
      return /^\d+$/.test(key) ? target[Number(key)] : UNKNOWN;
    }
    if (isValues(target))
      return Object.hasOwn(target, key) ? target[key] : undefined;
    return UNKNOWN;
  }

  private value(node: Syntax, scope: Scope, name?: string): unknown {
    this.budget.step();
    if (TYPE_ONLY.has(node.type))
      return this.value(node.expression as Syntax, scope, name);
    switch (node.type) {
      case 'Literal':
        return isPlain(node.value) ? node.value : UNKNOWN;
      case 'Identifier':
        return this.lookup(node.name as string, scope);
      case 'TemplateLiteral': {
        const quasis = node.quasis as { value: { cooked: string } }[];
        const values = (node.expressions as Syntax[]).map((expression) =>
          asText(this.value(expression, scope)),
        );
        if (values.includes(null)) return UNKNOWN;
        const length = total(values, (text) => (text as string).length);
        fitsText(length);
        this.budget.copy(length);
        return bounded(
          quasis
            .map((quasi, index) => quasi.value.cooked + (values[index] ?? ''))
            .join(''),
        );
      }
      case 'ArrayExpression':
        return this.list(node.elements as (Syntax | null)[], scope);
      case 'ObjectExpression':
        return this.object(node.properties as Syntax[], scope);
      case 'ArrowFunctionExpression':
      case 'FunctionExpression':
        return this.closure(node, scope, name);
      case 'UnaryExpression':
        return this.unary(node, scope);
      case 'BinaryExpression': {
        const operator = node.operator as string;
        const left = this.value(node.left as Syntax, scope);
        const right = this.value(node.right as Syntax, scope);
        this.budget.copy(operandCost(operator, left, right));
        return this.copied(binary(operator, left, right));
      }
      case 'LogicalExpression': {
        const left = this.value(node.left as Syntax, scope);
        if (left === UNKNOWN) return UNKNOWN;
        const answered =
          node.operator === '&&'
            ? !left
            : node.operator === '||'
              ? Boolean(left)
              : left !== null && left !== undefined;
        return answered ? left : this.value(node.right as Syntax, scope);
      }
      case 'ConditionalExpression': {
        const test = this.value(node.test as Syntax, scope);
        if (test === UNKNOWN) return UNKNOWN;
        return this.value(
          (test ? node.consequent : node.alternate) as Syntax,
          scope,
        );
      }
      case 'MemberExpression': {
        const target = this.value(node.object as Syntax, scope);
        if (node.optional && (target === null || target === undefined))
          return undefined;
        const key = this.key(node, scope);
        return key === null ? UNKNOWN : this.member(target, key);
      }
      case 'CallExpression':
        return this.call(node, scope);
      case 'JSXElement':
        return this.element(node, scope);
      case 'JSXFragment':
        return fragment(this.children(node.children as Syntax[], scope));
      default:
        return UNKNOWN;
    }
  }

  private lookup(name: string, scope: Scope): unknown {
    for (let at: Scope | undefined = scope; at; at = at.parent)
      if (at.names.has(name)) return at.names.get(name);
    if (name === 'undefined') return undefined;
    return UNKNOWN;
  }

  private list(nodes: readonly (Syntax | null)[], scope: Scope): unknown[] {
    const items: unknown[] = [];
    for (const node of nodes) {
      if (node?.type !== 'SpreadElement') {
        items.push(node ? this.value(node, scope) : undefined);
        continue;
      }
      const spread = this.value(node.argument as Syntax, scope);
      if (!Array.isArray(spread) && typeof spread !== 'string') {
        items.push(UNKNOWN);
        continue;
      }
      fits(items.length + spread.length);
      for (const item of this.copied(spread)) items.push(item);
    }
    return items;
  }

  /** The same value, its copying paid for. */
  private copied<T>(value: T): T {
    if (Array.isArray(value) || typeof value === 'string')
      this.budget.copyOf(value);
    return value;
  }

  private entries(values: Values): [string, unknown][] {
    const entries = Object.entries(values);
    this.budget.copy(entries.length);
    return entries;
  }

  private assign(values: Values, spread: Values): void {
    for (const [key, value] of this.entries(spread)) values[key] = value;
  }

  private object(properties: readonly Syntax[], scope: Scope): unknown {
    const values = record();
    for (const property of properties) {
      if (property.type === 'SpreadElement') {
        const spread = this.value(property.argument as Syntax, scope);
        if (spread === UNKNOWN) values['...'] = UNKNOWN;
        else if (isValues(spread)) this.assign(values, spread);
        continue;
      }
      const key = this.key(property, scope);
      if (key === null) return UNKNOWN;
      values[key] = this.value(property.value as Syntax, scope, key);
    }
    return values;
  }

  private unary(node: Syntax, scope: Scope): unknown {
    const value = this.value(node.argument as Syntax, scope);
    if (value === UNKNOWN) return UNKNOWN;
    if (node.operator === '!') return !value;
    if (node.operator === 'typeof')
      return value instanceof Component ? 'function' : typeof value;
    if (!isPlain(value)) return UNKNOWN;
    this.copied(value);
    if (node.operator === '-') return -Number(value);
    return node.operator === '+' ? Number(value) : UNKNOWN;
  }

  private call(node: Syntax, scope: Scope): unknown {
    const callee = node.callee as Syntax;
    if (callee.type !== 'MemberExpression') {
      const target = this.value(callee, scope);
      const args = this.list(node.arguments as Syntax[], scope);
      if (target instanceof Component) return target.invoke(args);
      if (target !== UNKNOWN || args.includes(UNKNOWN)) return UNKNOWN;
      if (callee.name === 'String') return asText(args[0] ?? '') ?? UNKNOWN;
      if (callee.name === 'Number' && isPlain(args[0]))
        return Number(this.copied(args[0]));
      return callee.name === 'Boolean' ? Boolean(args[0]) : UNKNOWN;
    }
    const target = this.value(callee.object as Syntax, scope);
    const key = this.key(callee, scope);
    if (key === null) return UNKNOWN;
    if (
      (node.optional || callee.optional) &&
      (target === null || target === undefined)
    )
      return undefined;
    const args = this.list(node.arguments as Syntax[], scope);
    if (target === UNKNOWN)
      return callGlobal(
        String((callee.object as Syntax).name),
        key,
        args,
        this.budget,
      );
    const methods = Array.isArray(target)
      ? ARRAY_METHODS
      : typeof target === 'string'
        ? TEXT_METHODS
        : typeof target === 'number'
          ? NUMBER_METHODS
          : null;
    if (methods && Object.hasOwn(methods, key)) {
      if (!takes(key, target, args)) return UNKNOWN;
      if (Array.isArray(target) || typeof target === 'string') {
        const cost = methodCost(key, target, args);
        if (key === 'concat' || key === 'flat') fits(cost);
        if (key === 'join') {
          fitsText(cost);
          this.budget.copyOf(target);
          this.budget.copy(cost);
        } else this.budget.copyOf(target, cost);
      }
      const answer = this.copied(methods[key]!(target as never, args));
      return Array.isArray(answer) || typeof answer === 'string'
        ? bounded(answer)
        : answer;
    }
    const own = this.member(target, key);
    return own instanceof Component ? own.invoke(args) : UNKNOWN;
  }

  private element(node: Syntax, scope: Scope): unknown {
    const opening = node.openingElement as Syntax;
    const tag = opening.name as Syntax;
    const name = tagName(tag);
    const children = this.children(node.children as Syntax[], scope);
    if (name === 'Fragment') return fragment(children);
    const props = record();
    for (const attribute of opening.attributes as Syntax[]) {
      if (attribute.type === 'JSXSpreadAttribute') {
        const spread = this.value(attribute.argument as Syntax, scope);
        if (isValues(spread)) this.assign(props, spread);
        else if (spread === UNKNOWN) props['...'] = UNKNOWN;
        continue;
      }
      const key = attributeName(attribute.name as Syntax);
      // Handlers are never drawn.
      if (/^on[A-Z]/.test(key)) continue;
      const value = attribute.value as Syntax | null;
      props[key] =
        value === null
          ? true
          : this.value(
              value.type === 'JSXExpressionContainer'
                ? (value.expression as Syntax)
                : value,
              scope,
            );
    }
    if (children.length > 0)
      props.children = children.length === 1 ? children[0] : children;
    const known =
      tag.type === 'JSXIdentifier' && /^[A-Z_$]/.test(name)
        ? this.lookup(name, scope)
        : UNKNOWN;
    return new JsxElement(
      known instanceof Component ? known : name,
      name,
      props,
    );
  }

  private children(nodes: readonly Syntax[], scope: Scope): unknown[] {
    return nodes.flatMap((node) => {
      // acorn has already decoded the entities in `value`.
      if (node.type === 'JSXText')
        return jsxText(this.copied(node.value as string)) || [];
      if (node.type !== 'JSXExpressionContainer')
        return [this.value(node, scope)];
      const expression = node.expression as Syntax;
      return expression.type === 'JSXEmptyExpression'
        ? []
        : [this.value(expression, scope)];
    });
  }
}

/** What a statement of a module declares, exported or not. */
function declarationOf(statement: Syntax): Syntax | null {
  return statement.type.startsWith('Export')
    ? (statement.declaration as Syntax | null)
    : statement;
}

/** Around one element a fragment is that element: it takes the place and size meant for both. */
function fragment(children: readonly unknown[]): unknown {
  const shown = children.filter(
    (child) =>
      child !== undefined && child !== null && typeof child !== 'boolean',
  );
  return shown.length === 1 ? shown[0] : shown;
}

function tagName(node: Syntax): string {
  if (node.type === 'JSXMemberExpression')
    return tagName(node.property as Syntax);
  if (node.type === 'JSXNamespacedName')
    return tagName(node.name as unknown as Syntax);
  return node.name as string;
}

function attributeName(node: Syntax): string {
  return node.type === 'JSXNamespacedName'
    ? `${tagName(node.namespace as Syntax)}:${tagName(node.name as unknown as Syntax)}`
    : (node.name as string);
}
