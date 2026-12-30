// Where a literal stands in its code.
//
// The scanner finds constants by their look. To put something else in a
// constant's place, its look is not enough: the name of a module, a type and
// an object key look like values and are not, and text is escaped differently
// in a string, a template, a JSX attribute and JSX text. For JavaScript and
// its dialects, JSON, and the scripts of Vue, Svelte and HTML files, the
// language's own grammar answers.

import { parse, parseExpression, type ParserPlugin } from '@babel/parser';
import type * as t from '@babel/types';
import type { Literal } from './literals';

export interface Site {
  form: 'number' | 'string' | 'template' | 'jsx-attribute' | 'jsx-text';
  /** the whole value in the source, its quotes included */
  start: number;
  end: number;
  /** what the program reads there, escapes resolved */
  value: string | number;
  /** the function or class the value is handed to as an argument: `t`, `i18n.t` */
  argumentOf?: string;
}

/** Finds the site of a literal; null when it stands where no value does. */
export type Sites = (at: Pick<Literal, 'start' | 'end'>) => Site | null;

const SCRIPT = /\.[cm]?[jt]sx?$/;
const HOLDS_SCRIPTS = /\.(?:svelte|vue|html?)$/;

/** Whether the grammar of `file` is known, so a literal without a site is not a value. */
export function hasSites(l: Pick<Literal, 'file' | 'region'>): boolean {
  return (
    l.region === 'js' &&
    (SCRIPT.test(l.file) ||
      HOLDS_SCRIPTS.test(l.file) ||
      l.file.endsWith('.json'))
  );
}

/** Expressions that only wrap a value in a type. */
const TYPED_VALUES = new Set([
  'TSAsExpression',
  'TSSatisfiesExpression',
  'TSNonNullExpression',
  'TSTypeAssertion',
  'TSInstantiationExpression',
  'TSExportAssignment',
  'TSModuleDeclaration',
  'TSModuleBlock',
  'TSParameterProperty',
]);

const isNode = (v: unknown): v is t.Node =>
  typeof v === 'object' && v !== null && 'type' in v;

/**
 * Whether a call needs its arguments written out: a bundler reads them from
 * the source (`import('./a')`, `require('./a')`, `import.meta.glob('./*')`,
 * `new URL('./a.png', import.meta.url)`).
 */
function readByBundler(call: t.CallExpression | t.NewExpression): boolean {
  const { callee } = call;
  if (callee.type === 'Import') return true;
  if (callee.type === 'Identifier')
    return (
      callee.name === 'require' ||
      (callee.name === 'URL' &&
        call.arguments.some(
          (a) =>
            a.type === 'MemberExpression' && a.object.type === 'MetaProperty',
        ))
    );
  return (
    callee.type === 'MemberExpression' &&
    (callee.object.type === 'MetaProperty' ||
      (callee.object.type === 'Identifier' && callee.object.name === 'require'))
  );
}

/** The parts of a node where values can stand. */
function valueParts(node: t.Node): unknown[] {
  if (node.type.startsWith('TS') && !TYPED_VALUES.has(node.type)) return [];
  switch (node.type) {
    case 'ImportDeclaration':
    case 'ExportAllDeclaration':
    case 'ImportExpression':
    case 'Directive':
      return [];
    case 'ExportNamedDeclaration':
      return [node.declaration];
    case 'TSModuleDeclaration':
      return [node.body];
    case 'CallExpression':
    case 'NewExpression':
      if (readByBundler(node)) return [];
      break;
    case 'TaggedTemplateExpression':
      // the tag is handed the text itself: what it means is the tag's business
      return [node.tag, ...node.quasi.expressions];
    case 'JSXAttribute':
      return [node.value];
  }
  return Object.entries(node).flatMap(([key, part]) =>
    key === 'loc' ||
    key === 'extra' ||
    key.endsWith('Comments') ||
    (key === 'key' && !('computed' in node && node.computed))
      ? []
      : part,
  );
}

/** Expressions whose value is one of their parts, or made of them. */
const PASSES_ON = new Set([
  'TemplateLiteral',
  'ConditionalExpression',
  'LogicalExpression',
  'BinaryExpression',
  'ParenthesizedExpression',
  ...TYPED_VALUES,
]);

/** A function by its name in the code: `t`, `i18n.t`, or `…` where it has none. */
function nameOf(callee: t.Node): string {
  if (callee.type === 'Identifier') return callee.name;
  if (
    (callee.type === 'MemberExpression' ||
      callee.type === 'OptionalMemberExpression') &&
    callee.property.type === 'Identifier'
  )
    return `${nameOf(callee.object)}.${callee.property.name}`;
  return '…';
}

/** Makes an element: what follows its tag are attributes and children, as in JSX. */
const MAKES_ELEMENT = /(?:^|\.)(?:createElement|h|jsxs?|jsxDEV)$/;

/** What `part` is handed to when `node` is around it. */
function receiverOf(
  node: t.Node,
  part: t.Node,
  outer: string | undefined,
): string | undefined {
  if (
    node.type === 'CallExpression' ||
    node.type === 'OptionalCallExpression' ||
    node.type === 'NewExpression'
  ) {
    const nth = node.arguments.indexOf(part as (typeof node.arguments)[number]);
    const name = nameOf(node.callee);
    return nth < 0 || (nth > 0 && MAKES_ELEMENT.test(name)) ? undefined : name;
  }
  return PASSES_ON.has(node.type) ? outer : undefined;
}

function collect(root: t.Node, found: Site[]): void {
  const stack: Array<[t.Node, t.Node | null, string | undefined]> = [
    [root, null, undefined],
  ];
  while (stack.length) {
    const [node, parent, receiver] = stack.pop()!;
    const at = { start: node.start!, end: node.end! };
    const sites = {
      push: (site: Site) =>
        found.push(receiver ? { ...site, argumentOf: receiver } : site),
    };
    if (node.type === 'NumericLiteral')
      sites.push({ form: 'number', ...at, value: node.value });
    else if (node.type === 'StringLiteral')
      sites.push({
        form: parent?.type === 'JSXAttribute' ? 'jsx-attribute' : 'string',
        ...at,
        value: node.value,
      });
    else if (node.type === 'TemplateElement')
      sites.push({ form: 'template', ...at, value: node.value.cooked ?? '' });
    else if (node.type === 'JSXText')
      sites.push({ form: 'jsx-text', ...at, value: node.value });
    else
      for (const part of valueParts(node))
        if (isNode(part))
          stack.push([part, node, receiverOf(node, part, receiver)]);
  }
}

function parseScript(code: string, plugins: ParserPlugin[]): t.Node {
  return parse(code, {
    sourceType: 'unambiguous',
    attachComment: false,
    allowReturnOutsideFunction: true,
    allowAwaitOutsideFunction: true,
    plugins: ['typescript', 'decorators-legacy', ...plugins],
  }).program;
}

/** Every value of a piece of code, `from` where the code starts in its file; none when it does not parse. */
function valuesOf(read: () => t.Node, from = 0): Site[] {
  const sites: Site[] = [];
  try {
    collect(read(), sites);
  } catch {
    return [];
  }
  return from
    ? sites.map((s) => ({ ...s, start: s.start + from, end: s.end + from }))
    : sites;
}

/** The sites of a file's code. Code that does not parse has none. */
export function codeSites(file: string, text: string): Sites {
  const sites = file.endsWith('.json')
    ? valuesOf(() => parseExpression(text))
    : SCRIPT.test(file)
      ? valuesOf(() =>
          parseScript(text, /\.[cm]?ts$/.test(file) ? [] : ['jsx']),
        )
      : HOLDS_SCRIPTS.test(file)
        ? [...text.matchAll(/(<script\b[^>]*>)([\s\S]*?)<\/script>/gi)].flatMap(
            ({ index, 1: open = '', 2: code = '' }) =>
              valuesOf(
                () =>
                  parseScript(
                    code,
                    /\blang=["'][jt]sx/.test(open) ? ['jsx'] : [],
                  ),
                index + open.length,
              ),
          )
        : [];
  sites.sort((a, b) => a.start - b.start);
  return ({ start, end }) => {
    // sites never overlap: the last one that starts by `start` is the only candidate
    let low = 0;
    let high = sites.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (sites[mid]!.start <= start) low = mid + 1;
      else high = mid;
    }
    const site = sites[low - 1];
    if (!site || end > site.end) return null;
    return site.form !== 'number' || (site.start === start && site.end === end)
      ? site
      : null;
  };
}

/** The sites of a set of sources, each file read once. */
export class SiteIndex {
  private readonly read = new Map<string, Sites>();
  private readonly texts: ReadonlyMap<string, string>;

  constructor(texts: ReadonlyMap<string, string>) {
    this.texts = texts;
  }

  /**
   * The site of a scanned literal. Null when no value stands there, or when the
   * scanner took part of one for a literal of its own (a number in prose).
   */
  of(l: Literal): Site | null {
    let sites = this.read.get(l.file);
    if (!sites) {
      sites = codeSites(l.file, this.texts.get(l.file) ?? '');
      this.read.set(l.file, sites);
    }
    const site = sites(l);
    if (!site) return null;
    switch (site.form) {
      case 'number':
        return l.kind === 'number' ? site : null;
      case 'jsx-text':
        return l.kind === 'string' && l.quote === '' ? site : null;
      case 'template':
        return site;
      default:
        // one number of a list of measurements, or the whole string
        return l.kind === 'number' ||
          (l.start === site.start + 1 && l.end === site.end - 1)
          ? site
          : null;
    }
  }

  /**
   * What a text is handed to as an argument: `t('Home')`. Beyond the scripts of
   * a Vue, Svelte or HTML file only the text around it says so.
   */
  argumentOf(l: Literal): string | undefined {
    const site = this.of(l);
    if (site || !l.quote || !HOLDS_SCRIPTS.test(l.file))
      return site?.argumentOf;
    const before = (this.texts.get(l.file) ?? '').slice(
      Math.max(0, l.start - 80),
      l.start - 1,
    );
    return /([\w$.]+)\(\s*$/.exec(before)?.[1];
  }
}
