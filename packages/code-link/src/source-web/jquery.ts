// A source reader for initial jQuery DOM mutations. The parsed program never runs.
import { parse as parseScript } from '@babel/parser';
import type * as t from '@babel/types';
import { parse as parseHtml, type DefaultTreeAdapterMap } from 'parse5';
import { isRecord, staticValue, UNKNOWN } from './jsxValues';
import type { SourceRef, StaticValue, WebNode, WebReadContext } from './model';

interface Script {
  text: string;
  file: string;
  offset: number;
  /** The parser has constructed elements up to this position in the HTML. */
  available: number;
  deferred: boolean;
}

function scripts(ctx: WebReadContext): Script[] {
  const document = parseHtml(ctx.text, { sourceCodeLocationInfo: true });
  const result: Script[] = [];
  const pending: DefaultTreeAdapterMap['childNode'][] = [
    ...document.childNodes,
  ].reverse();
  while (pending.length) {
    const node = pending.pop()!;
    if (
      !('tagName' in node) ||
      node.tagName === 'template' ||
      node.tagName === 'noscript'
    )
      continue;
    if (node.tagName !== 'script') {
      for (let i = node.childNodes.length - 1; i >= 0; i--)
        pending.push(node.childNodes[i]!);
      continue;
    }
    const loc = node.sourceCodeLocation;
    if (!loc?.startTag) continue;
    const attrs = Object.fromEntries(node.attrs.map((a) => [a.name, a.value]));
    const type = attrs.type?.trim().toLowerCase();
    if (
      type &&
      ![
        'module',
        'text/javascript',
        'application/javascript',
        'text/ecmascript',
        'application/ecmascript',
      ].includes(type)
    )
      continue;
    if (Object.hasOwn(attrs, 'nomodule')) continue;
    const at = { file: ctx.file, start: loc.startOffset, end: loc.endOffset };
    const src = attrs.src;
    if (
      src &&
      /(?:^|\/)jquery(?:-\d+(?:\.\d+)*)?(?:\.slim)?(?:\.min)?\.js(?:[?#]|$)/i.test(
        src,
      )
    )
      continue;
    if (Object.hasOwn(attrs, 'async') && (src || type === 'module')) {
      ctx.issue(at, 'Asynchronous script timing is unknown');
      continue;
    }
    const deferred =
      type === 'module' || (!!src && Object.hasOwn(attrs, 'defer'));
    if (src) {
      const target = ctx.resolve(
        /^(?:[./]|[a-z]+:)/i.test(src) ? src : './' + src,
      );
      const text = target && ctx.sources.get(target);
      if (target && text !== undefined)
        result.push({
          text,
          file: target,
          offset: 0,
          available: at.start,
          deferred,
        });
      else ctx.issue(at, 'Script source unavailable: ' + src);
    } else {
      const offset = loc.startTag.endOffset;
      result.push({
        text: ctx.text.slice(offset, loc.endTag?.startOffset ?? loc.endOffset),
        file: ctx.file,
        offset,
        available: at.start,
        deferred,
      });
    }
  }
  return result;
}

const isJquery = (node: t.Node) =>
  node.type === 'Identifier' && (node.name === '$' || node.name === 'jQuery');
function method(node: t.CallExpression): string | undefined {
  const callee = node.callee;
  if (
    callee.type === 'MemberExpression' &&
    !callee.computed &&
    callee.property.type === 'Identifier'
  )
    return callee.property.name;
}
function callback(
  node: t.Node | undefined,
): node is t.FunctionExpression | t.ArrowFunctionExpression {
  return (
    node?.type === 'FunctionExpression' ||
    node?.type === 'ArrowFunctionExpression'
  );
}
function ready(
  node: t.CallExpression,
): t.FunctionExpression | t.ArrowFunctionExpression | undefined {
  const fn = node.arguments[0];
  if (!callback(fn)) return;
  if (isJquery(node.callee)) return fn;
  if (method(node) !== 'ready' || node.callee.type !== 'MemberExpression')
    return;
  const owner = node.callee.object;
  if (
    owner.type === 'CallExpression' &&
    isJquery(owner.callee) &&
    owner.arguments[0]?.type === 'Identifier' &&
    owner.arguments[0].name === 'document'
  )
    return fn;
}

function matches(node: WebNode, selector: string): boolean {
  if (selector.startsWith('#')) return node.attrs?.id === selector.slice(1);
  if (selector.startsWith('.'))
    return node.attrs?.class?.split(/\s+/).includes(selector.slice(1)) ?? false;
  return node.tag === selector.toLowerCase();
}

type Action =
  | { type: 'text'; value: string; source: SourceRef }
  | { type: 'addClass'; names: string[] }
  | { type: 'css'; declarations: string };
function apply(node: WebNode, action: Action) {
  if (action.type === 'text') {
    delete node.text;
    node.children = [
      { tag: '#text', text: action.value, source: action.source },
    ];
  } else {
    const attrs = (node.attrs ??= {});
    if (action.type === 'addClass') {
      attrs.class = [
        ...new Set([
          ...(attrs.class ?? '').split(/\s+/).filter(Boolean),
          ...action.names,
        ]),
      ].join(' ');
    } else
      attrs.style = [attrs.style, action.declarations]
        .filter(Boolean)
        .join(';');
  }
}

// jQuery appends px to numeric lengths. Restrict the numeric subset to properties with known units.
function declaration(name: string, value: StaticValue): string | undefined {
  if (!/^(?:--[\w-]+|[a-zA-Z][\w-]*)$/.test(name)) return;
  const key = name.replace(/[A-Z]/g, (char) => '-' + char.toLowerCase());
  if (typeof value === 'string') return key + ':' + value;
  if (typeof value !== 'number') return;
  if (
    /^(opacity|line-height|font-weight|z-index|order|flex-grow|flex-shrink|scale)$/.test(
      key,
    ) ||
    key.startsWith('--') ||
    value === 0
  )
    return key + ':' + value;
  if (
    /^(?:width|height|(?:min|max)-(?:width|height)|(?:margin|padding)(?:-(?:top|right|bottom|left))?|top|right|bottom|left|font-size|(?:row-|column-)?gap|border-radius)$/.test(
      key,
    )
  )
    return key + ':' + value + 'px';
}

export function readJquery(ctx: WebReadContext, nodes: WebNode[]): void {
  let work = 150000;
  let scriptBytes = 0;
  const afterReady: (() => void)[] = [];
  const step = () => {
    if (--work < 0)
      throw new RangeError('jQuery source expansion limit reached');
  };
  function inspect(script: Script) {
    const at = (node: t.Node): SourceRef => ({
      file: script.file,
      start: script.offset + (node.start ?? 0),
      end: script.offset + (node.end ?? 0),
    });
    const dynamic = (node: t.Node, detail: string) =>
      ctx.issue(at(node), detail);
    const literal = (node?: t.Node) => staticValue(node, () => UNKNOWN, step);

    function action(call: t.CallExpression): Action | undefined {
      const name = method(call);
      const arg = call.arguments[0];
      const first = literal(arg);
      if (
        name === 'text' &&
        arg &&
        (typeof first === 'string' ||
          typeof first === 'number' ||
          typeof first === 'boolean')
      ) {
        return { type: 'text', value: String(first), source: at(arg) };
      }
      if (name === 'addClass' && typeof first === 'string')
        return { type: 'addClass', names: first.split(/\s+/).filter(Boolean) };
      if (name === 'css') {
        const second = literal(call.arguments[1]);
        const pairs =
          typeof first === 'string' &&
          second !== UNKNOWN &&
          second !== undefined
            ? [[first, second] as const]
            : isRecord(first)
              ? Object.entries(first)
              : [];
        const declarations = pairs.map(([name, v]) => declaration(name, v));
        if (declarations.length && declarations.every(Boolean))
          return { type: 'css', declarations: declarations.join(';') };
      }
    }

    function expression(expr: t.Node, available: number) {
      step();
      if (expr.type !== 'CallExpression') {
        dynamic(expr, 'Dynamic script expression');
        return;
      }
      const fn = ready(expr);
      if (fn) {
        afterReady.push(() => {
          if (fn.body.type === 'BlockStatement')
            statements(fn.body.body, Infinity);
          else expression(fn.body, Infinity);
        });
        return;
      }
      const chain: t.CallExpression[] = [];
      let base: t.Node = expr;
      while (
        base.type === 'CallExpression' &&
        base.callee.type === 'MemberExpression'
      ) {
        step();
        chain.push(base);
        base = base.callee.object;
      }
      if (base.type !== 'CallExpression' || !isJquery(base.callee)) {
        dynamic(expr, 'Script call requires runtime execution');
        return;
      }
      const selector = literal(base.arguments[0]);
      if (
        typeof selector !== 'string' ||
        !/^[.#]?[a-zA-Z_][\w-]*$/.test(selector)
      ) {
        dynamic(base, 'Dynamic or unsupported jQuery selector');
        return;
      }
      const targets: WebNode[] = [];
      const pending = [...nodes].reverse();
      while (pending.length) {
        step();
        const n = pending.pop()!;
        if (
          n.tag !== '#text' &&
          n.source.start < available &&
          matches(n, selector)
        ) {
          targets.push(n);
          if (selector.startsWith('#')) break;
        }
        const children = n.children ?? [];
        for (let i = children.length - 1; i >= 0; i--)
          pending.push(children[i]!);
      }
      for (const call of chain.reverse()) {
        step();
        const op = action(call);
        if (!op) {
          dynamic(
            call,
            'Dynamic or unsupported jQuery operation: ' +
              (method(call) ?? 'computed method'),
          );
          break;
        }
        for (const n of targets) {
          step();
          apply(n, op);
        }
      }
    }
    function statements(body: readonly t.Statement[], available: number) {
      for (const stmt of body) {
        step();
        if (stmt.type === 'ExpressionStatement')
          expression(stmt.expression, available);
        else if (stmt.type !== 'EmptyStatement')
          dynamic(
            stmt,
            'Script statement requires runtime execution: ' + stmt.type,
          );
      }
    }
    scriptBytes += script.text.length;
    if (scriptBytes > 1024 * 1024)
      throw new RangeError('Script source size limit reached');
    try {
      const program = parseScript(script.text, {
        sourceType: 'unambiguous',
        attachComment: false,
      });
      statements(
        program.program.body,
        script.deferred ? Infinity : script.available,
      );
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      ctx.issue(
        {
          file: script.file,
          start: script.offset,
          end: script.offset + script.text.length,
        },
        'Unable to parse script: ' + error.message,
      );
    }
  }
  try {
    const readable = scripts(ctx);
    for (const script of readable.filter((s) => !s.deferred)) inspect(script);
    for (const script of readable.filter((s) => s.deferred)) inspect(script);
    for (const run of afterReady) {
      step();
      run();
    }
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    ctx.issue(
      { file: ctx.file, start: 0, end: ctx.text.length },
      error.message,
    );
  }
}
