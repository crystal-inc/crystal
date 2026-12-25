import type * as t from '@babel/types';
import { unresolvedNode } from './unresolved';
import {
  parseJsxModule,
  walkJsxAst,
  type JsxImport,
  type JsxModule,
} from './jsxModule';
import { importedAssetPath } from './routes';
import { readTanStackDeclaration } from './tanStackDeclaration';
import { collectTanStackHeadStyles } from './tanStackHeadStyles';
import {
  isRecord,
  recordValue,
  staticValue,
  UNKNOWN,
  unwrap,
  type ReadValue,
} from './jsxValues';
import type { SourceRef, StaticValue, WebNode, WebReadContext } from './model';

type Props = Readonly<Record<string, StaticValue>>;
type Fn =
  | t.FunctionDeclaration
  | t.FunctionExpression
  | t.ArrowFunctionExpression
  | t.ObjectMethod;
type Binding =
  | { kind: 'value'; value: ReadValue; children?: WebNode[] }
  | { kind: 'slot'; nodes: WebNode[] }
  | { kind: 'ast'; node: t.Node; scope: Scope }
  | { kind: 'import'; ref: JsxImport };
interface Scope {
  names: Map<string, Binding>;
  parent?: Scope;
}

class ReadLimit extends Error {}
const MAX_FILE = 768 * 1024;
const MAX_MAP = 128;

function scope(parent?: Scope): Scope {
  return { names: new Map(), parent };
}
function binding(env: Scope, name: string): Binding | undefined {
  for (let at: Scope | undefined = env; at; at = at.parent) {
    const hit = at.names.get(name);
    if (hit) return hit;
  }
}

function reactImportName(callee: t.Node, env: Scope): string | undefined {
  if (callee.type === 'Identifier') {
    const ref = binding(env, callee.name);
    if (ref?.kind === 'import' && ref.ref.from === 'react') return ref.ref.name;
  }
  if (
    callee.type === 'MemberExpression' &&
    !callee.computed &&
    callee.object.type === 'Identifier' &&
    callee.property.type === 'Identifier'
  ) {
    const ref = binding(env, callee.object.name);
    if (
      ref?.kind === 'import' &&
      ref.ref.from === 'react' &&
      (ref.ref.name === 'default' || ref.ref.name === '*')
    )
      return callee.property.name;
  }
}

function isFunction(node: t.Node): node is Fn {
  return (
    node.type === 'FunctionDeclaration' ||
    node.type === 'FunctionExpression' ||
    node.type === 'ArrowFunctionExpression' ||
    node.type === 'ObjectMethod'
  );
}

function alwaysExits(statement: t.Statement): boolean {
  if (
    statement.type === 'ReturnStatement' ||
    statement.type === 'ThrowStatement'
  )
    return true;
  if (statement.type === 'BlockStatement')
    return statement.body.some(alwaysExits);
  return (
    statement.type === 'IfStatement' &&
    !!statement.alternate &&
    alwaysExits(statement.consequent) &&
    alwaysExits(statement.alternate)
  );
}

function jsxName(
  node: t.JSXIdentifier | t.JSXNamespacedName | t.JSXMemberExpression,
): string {
  if (node.type === 'JSXIdentifier') return node.name;
  if (node.type === 'JSXNamespacedName')
    return node.namespace.name + ':' + node.name.name;
  return jsxName(node.object) + '.' + node.property.name;
}

// React removes indentation around multiline JSX text and retains spaces on single lines.
function jsxText(text: string): string {
  const lines = text.split(/\r\n?|\n/);
  return lines
    .map((line, i) => {
      let trimmed = line.replace(/\t/g, ' ');
      if (i > 0) trimmed = trimmed.replace(/^ +/, '');
      if (i < lines.length - 1) trimmed = trimmed.replace(/ +$/, '');
      return trimmed;
    })
    .filter(Boolean)
    .join(' ');
}

const unitless = new Set(
  'aspectRatio flex flexGrow flexShrink order gridRow gridColumn gridRowStart gridRowEnd gridColumnStart gridColumnEnd opacity lineHeight fontWeight zIndex scale fillOpacity strokeOpacity strokeWidth animationIterationCount columnCount'.split(
    ' ',
  ),
);
function styleText(value: ReadValue): string {
  if (!isRecord(value)) return '';
  return Object.entries(value)
    .flatMap(([name, v]) => {
      if (typeof v !== 'number' && typeof v !== 'string') return [];
      const key = name.startsWith('--')
        ? name
        : name.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase());
      const unit =
        typeof v === 'number' &&
        v !== 0 &&
        !name.startsWith('--') &&
        !unitless.has(name)
          ? 'px'
          : '';
      return key + ':' + v + unit;
    })
    .join(';');
}

function htmlAttrs(props: Props): Record<string, string> {
  const attrs: Record<string, string> = Object.create(null);
  for (const [key, v] of Object.entries(props)) {
    if (key === 'style') attrs.style = styleText(v);
    else if (
      key === 'key' ||
      key === 'ref' ||
      key === 'children' ||
      /^on[A-Z]/.test(key)
    )
      continue;
    else if (
      typeof v === 'string' ||
      typeof v === 'number' ||
      v === true ||
      (v === false && /^(aria-|data-)/.test(key))
    ) {
      attrs[key === 'className' ? 'class' : key === 'htmlFor' ? 'for' : key] =
        String(v);
    }
  }
  return attrs;
}

type ModuleReader = (text: string, file: string) => JsxModule;

function renderModule(
  ctx: WebReadContext,
  parse: ModuleReader,
  work: { remaining: number },
): WebNode[] {
  const root = scope();
  const active = new Set<t.Node>();
  const reading = new Set<Binding>();
  const importedValues = new Map<JsxImport, ReadValue>();
  let depth = 0;
  const step = () => {
    if (--work.remaining < 0) throw new ReadLimit();
  };
  function source(node?: t.Node): SourceRef {
    return {
      file: ctx.file,
      start: node?.start ?? 0,
      end: node?.end ?? ctx.text.length,
    };
  }
  function missing(
    node: t.Node | undefined,
    message: string,
    children?: WebNode[],
  ): WebNode[] {
    return unresolvedNode(ctx.issue, source(node), message, children);
  }
  function snippet(node: t.Node): string {
    return ctx.text
      .slice(node.start ?? 0, Math.min(node.end ?? 0, (node.start ?? 0) + 72))
      .replace(/\s+/g, ' ')
      .trim();
  }
  function value(node: t.Node | null | undefined, env: Scope): ReadValue {
    return staticValue(
      node,
      (name) => {
        const found = binding(env, name);
        if (found?.kind === 'value') return found.value;
        if (found?.kind === 'import') return importedValue(found.ref);
        if (found?.kind !== 'ast' || reading.has(found) || reading.size >= 80)
          return UNKNOWN;
        reading.add(found);
        try {
          return value(found.node, found.scope);
        } finally {
          reading.delete(found);
        }
      },
      step,
    );
  }
  function importedValue(ref: JsxImport): ReadValue {
    if (importedValues.has(ref)) return importedValues.get(ref);
    let result: ReadValue = UNKNOWN;
    const file = ctx.resolve(ref.from);
    const asset = ref.name === 'default' && importedAssetPath(ctx, ref.from);
    if (asset) return asset;
    const text = file && ctx.sources.get(file);
    if (file && text && text.length <= MAX_FILE) {
      if (/\.json$/i.test(file)) {
        try {
          const json: StaticValue = JSON.parse(text);
          result = ref.name === 'default' ? json : recordValue(json, ref.name);
        } catch {
          /* Malformed JSON has no static value. */
        }
      } else if (/\.[cm]?[jt]sx?$/i.test(file)) {
        const module = parse(text, file);
        const exported = module.exports.get(ref.name);
        if (exported && !('from' in exported)) {
          const importedScope = scope();
          for (const stmt of module.body) {
            step();
            const declaration =
              stmt.type === 'ExportNamedDeclaration' ? stmt.declaration : stmt;
            if (
              declaration?.type === 'VariableDeclaration' &&
              declaration.kind === 'const'
            )
              declare(declaration, importedScope);
          }
          result = value(exported, importedScope);
        }
      }
    }
    importedValues.set(ref, result);
    return result;
  }
  function bind(
    pattern: t.Node | undefined,
    v: ReadValue,
    env: Scope,
    children?: WebNode[],
  ): void {
    if (!pattern) return;
    step();
    switch (pattern.type) {
      case 'Identifier':
        env.names.set(pattern.name, { kind: 'value', value: v, children });
        break;
      case 'AssignmentPattern':
        bind(
          pattern.left,
          v === undefined ? value(pattern.right, env) : v,
          env,
          children,
        );
        break;
      case 'ObjectPattern': {
        const consumed = new Set<string>();
        for (const prop of pattern.properties) {
          if (prop.type === 'RestElement') {
            const rest = isRecord(v)
              ? Object.fromEntries(
                  Object.entries(v).filter(([key]) => !consumed.has(key)),
                )
              : UNKNOWN;
            bind(
              prop.argument,
              rest,
              env,
              consumed.has('children') ? undefined : children,
            );
          } else {
            const key =
              !prop.computed && prop.key.type === 'Identifier'
                ? prop.key.name
                : value(prop.key, env);
            if (typeof key !== 'string' && typeof key !== 'number') continue;
            consumed.add(String(key));
            if (
              children?.length &&
              key === 'children' &&
              prop.value.type === 'Identifier'
            ) {
              env.names.set(prop.value.name, { kind: 'slot', nodes: children });
            } else bind(prop.value, recordValue(v, String(key)), env);
          }
        }
        break;
      }
      case 'ArrayPattern':
        pattern.elements.forEach((item, index) => {
          if (item) bind(item, recordValue(v, String(index)), env);
        });
        break;
    }
  }
  function declare(node: t.Node | null | undefined, env: Scope): void {
    if (node?.type === 'FunctionDeclaration' && node.id)
      env.names.set(node.id.name, { kind: 'ast', node, scope: env });
    if (node?.type !== 'VariableDeclaration') return;
    for (const item of node.declarations) {
      if (item.id.type === 'Identifier' && item.init && node.kind === 'const') {
        env.names.set(item.id.name, {
          kind: 'ast',
          node: item.init,
          scope: env,
        });
      } else if (
        node.kind === 'const' &&
        item.id.type === 'ArrayPattern' &&
        item.init?.type === 'CallExpression' &&
        reactImportName(item.init.callee, env) === 'useState'
      ) {
        const initial = item.init.arguments[0];
        item.id.elements.forEach((pattern, index) => {
          if (pattern)
            bind(pattern, index === 0 ? value(initial, env) : UNKNOWN, env);
        });
      } else
        bind(
          item.id,
          node.kind === 'const' ? value(item.init, env) : UNKNOWN,
          env,
        );
    }
  }
  function runStatements(
    statements: readonly t.Statement[],
    env: Scope,
  ): WebNode[] | undefined {
    for (const statement of statements)
      if (statement.type === 'FunctionDeclaration') declare(statement, env);
    const fallback = statements.findIndex((s) => s.type === 'ReturnStatement');
    for (const [index, statement] of statements.entries()) {
      step();
      if (statement.type === 'ReturnStatement')
        return statement.argument ? render(statement.argument, env) : [];
      if (statement.type === 'IfStatement') {
        const condition = value(statement.test, env);
        if (condition === UNKNOWN) {
          const why = 'Dynamic condition: ' + snippet(statement.test);
          if (index >= fallback || alwaysExits(statement))
            return missing(statement.test, why);
          // The later return is a reachable authored view (e.g. below an auth
          // or loading guard). Record the other possible state for the editor.
          ctx.issue(
            source(statement.test),
            why + ' (showing the fallthrough view)',
          );
          continue;
        }
        const branch = condition ? statement.consequent : statement.alternate;
        if (branch) {
          const result = runStatements(
            branch.type === 'BlockStatement' ? branch.body : [branch],
            scope(env),
          );
          if (result) return result;
        }
      } else if (statement.type === 'BlockStatement') {
        const result = runStatements(statement.body, scope(env));
        if (result) return result;
      } else if (
        /^(?:For|While|Switch|Try|DoWhile|Throw)/.test(statement.type)
      ) {
        return missing(
          statement,
          'Dynamic component control flow: ' + statement.type,
        );
      } else declare(statement, env);
    }
  }
  function invoke(
    fn: Fn,
    parent: Scope,
    args: ReadValue[],
    children?: WebNode[],
  ): WebNode[] {
    if (active.has(fn)) return missing(fn, 'Recursive JSX component');
    active.add(fn);
    try {
      const env = scope(parent);
      fn.params.forEach((param, i) =>
        bind(param, args[i], env, i === 0 ? children : undefined),
      );
      if (fn.body.type === 'BlockStatement')
        return runStatements(fn.body.body, env) ?? [];
      return render(fn.body, env);
    } finally {
      active.delete(fn);
    }
  }
  function imported(
    ref: JsxImport,
    props: Props,
    children: WebNode[],
    at: t.Node,
  ): WebNode[] {
    if (
      ref.from === 'react' &&
      (ref.name === 'Fragment' || ref.name === 'StrictMode')
    )
      return children;
    if (
      ref.from === '@tanstack/react-router' &&
      (ref.name === 'HeadContent' || ref.name === 'Scripts')
    )
      return [];
    if (
      /^react-router(?:-dom)?$/.test(ref.from) ||
      ref.from === '@tanstack/react-router'
    ) {
      if (
        ref.name === 'Outlet' ||
        ref.name === 'Routes' ||
        ref.name === 'RouterProvider'
      )
        return slot(ctx.slots);
      if (['BrowserRouter', 'HashRouter', 'MemoryRouter'].includes(ref.name))
        return children;
      if (ref.name === 'Link' || ref.name === 'NavLink')
        return [
          {
            tag: 'a',
            attrs: htmlAttrs({ ...props, href: props.to ?? '' }),
            children,
            source: source(at),
          },
        ];
    }
    if (ref.from === 'next/link' || ref.from === 'next/image') {
      return [
        {
          tag: ref.from === 'next/link' ? 'a' : 'img',
          attrs: htmlAttrs(props),
          children,
          source: source(at),
        },
      ];
    }
    if (ref.from === 'next/head' || ref.from === 'next/script') return [];
    return ctx.render(ref.from, ref.name, props, children, source(at));
  }
  function component(
    target: t.Node,
    env: Scope,
    props: Props,
    children: WebNode[],
    at: t.Node,
    aliases = 0,
  ): WebNode[] {
    step();
    if (aliases >= 80) return missing(at, 'JSX component alias cycle');
    if (isFunction(target)) return invoke(target, env, [props], children);
    if (target.type === 'CallExpression') {
      const name = reactImportName(target.callee, env);
      if ((name === 'memo' || name === 'forwardRef') && target.arguments[0]) {
        return component(
          target.arguments[0],
          env,
          props,
          children,
          at,
          aliases + 1,
        );
      }
    }
    if (target.type === 'Identifier') {
      const found = binding(env, target.name);
      if (found?.kind === 'import')
        return imported(found.ref, props, children, at);
      if (found?.kind === 'ast')
        return component(
          found.node,
          found.scope,
          props,
          children,
          at,
          aliases + 1,
        );
    }
    const plain = unwrap(target);
    if (plain !== target)
      return component(plain, env, props, children, at, aliases + 1);
    const tag = value(target, env);
    if (typeof tag === 'string' && /^[a-z][\w-]*$/.test(tag))
      return intrinsic(tag, props, children, at);
    return missing(
      at,
      'Unresolved JSX component: ' +
        (target.type === 'Identifier' ? target.name : snippet(target)),
      children,
    );
  }
  function intrinsic(
    tag: string,
    props: Props,
    children: WebNode[],
    at: t.Node,
  ): WebNode[] {
    if (tag === 'script') return [];
    if (tag === 'style') {
      for (const child of children)
        if (child.tag === '#text' && child.text)
          ctx.stylesheet(child.text, ctx.file);
      return [];
    }
    return [{ tag, attrs: htmlAttrs(props), children, source: source(at) }];
  }
  function element(node: t.JSXElement, env: Scope): WebNode[] {
    const tag = jsxName(node.openingElement.name);
    const ref = binding(env, tag);
    if (
      ref?.kind === 'import' &&
      /^react-router(?:-dom)?$/.test(ref.ref.from) &&
      ['Routes', 'RouterProvider', 'Outlet'].includes(ref.ref.name)
    )
      return slot(ctx.slots);
    if (
      ctx.exportName === '<next-app>' &&
      (tag === 'Component' || tag.endsWith('.Component'))
    )
      return slot(ctx.slots);
    const props: Record<string, StaticValue> = Object.create(null);
    let forwarded: WebNode[] | undefined;
    for (const attr of node.openingElement.attributes) {
      step();
      if (attr.type === 'JSXSpreadAttribute') {
        const v = value(attr.argument, env);
        if (isRecord(v)) {
          Object.assign(props, v);
          if (Object.hasOwn(v, 'children')) forwarded = undefined;
          const from =
            attr.argument.type === 'Identifier' &&
            binding(env, attr.argument.name);
          if (from && from.kind === 'value' && from.children?.length)
            forwarded = from.children;
        } else ctx.issue(source(attr), 'Dynamic JSX attribute spread');
        continue;
      }
      const key = jsxName(attr.name);
      if (/^on[A-Z]/.test(key) || key === 'ref' || key === 'key') continue;
      if (key === 'children') forwarded = undefined;
      const expr =
        attr.value?.type === 'JSXExpressionContainer'
          ? attr.value.expression
          : attr.value;
      const v = expr ? value(expr, env) : true;
      if (v === UNKNOWN)
        ctx.issue(source(attr), 'Dynamic JSX attribute: ' + key);
      else if (v !== undefined) props[key] = v;
    }
    const children = node.children.flatMap((child) => render(child, env));
    if (!children.length) {
      if (forwarded) children.push(...slot(forwarded));
      else if (Object.hasOwn(props, 'children'))
        children.push(...staticChildren(props.children, node));
    }
    if (/^[a-z]/.test(tag) && !tag.includes('.'))
      return intrinsic(tag, props, children, node);
    const [first, member] = tag.split('.');
    const found = binding(env, first!);
    if (found?.kind === 'import')
      return imported(
        member ? { ...found.ref, name: member } : found.ref,
        props,
        children,
        node,
      );
    if (!member && found?.kind === 'ast')
      return component(found.node, found.scope, props, children, node);
    return missing(node, 'Unresolved JSX component: ' + tag, children);
  }
  function staticChildren(v: ReadValue, node: t.Node): WebNode[] {
    step();
    if (v === UNKNOWN || isRecord(v))
      return missing(node, 'Dynamic JSX content: ' + snippet(node));
    if (Array.isArray(v))
      return v.flatMap((item) => staticChildren(item, node));
    if (typeof v === 'string' || typeof v === 'number')
      return [{ tag: '#text', text: String(v), source: source(node) }];
    return [];
  }
  // Account for every reuse of a slot tree: nested components can duplicate children exponentially.
  function slot(nodes: WebNode[]): WebNode[] {
    const rest = [...nodes];
    while (rest.length) {
      step();
      const children = rest.pop()?.children;
      if (children) for (const child of children) rest.push(child);
    }
    return nodes;
  }
  function render(node: t.Node, env: Scope): WebNode[] {
    step();
    if (++depth > 96) throw new ReadLimit();
    try {
      switch (node.type) {
        case 'JSXElement':
          return element(node, env);
        case 'JSXFragment':
          return node.children.flatMap((child) => render(child, env));
        case 'JSXText': {
          const text = jsxText(node.value);
          return text ? [{ tag: '#text', text, source: source(node) }] : [];
        }
        case 'JSXEmptyExpression':
          return [];
        case 'JSXExpressionContainer':
          return render(node.expression, env);
        case 'Identifier': {
          const found = binding(env, node.name);
          if (found?.kind === 'slot') return slot(found.nodes);
          if (found?.kind === 'ast') return render(found.node, found.scope);
          break;
        }
        case 'MemberExpression':
          if (
            !node.computed &&
            node.property.type === 'Identifier' &&
            node.property.name === 'children' &&
            node.object.type === 'Identifier'
          ) {
            const found = binding(env, node.object.name);
            if (found?.kind === 'value' && found.children?.length)
              return slot(found.children);
          }
          break;
        case 'ConditionalExpression': {
          const condition = value(node.test, env);
          return condition === UNKNOWN
            ? missing(node, 'Dynamic condition: ' + snippet(node.test))
            : render(condition ? node.consequent : node.alternate, env);
        }
        case 'LogicalExpression': {
          const left = value(node.left, env);
          if (left === UNKNOWN)
            return missing(node, 'Dynamic condition: ' + snippet(node.left));
          const takeRight =
            node.operator === '&&'
              ? !!left
              : node.operator === '||'
                ? !left
                : left == null;
          return takeRight
            ? render(node.right, env)
            : staticChildren(left, node.left);
        }
        case 'ArrayExpression':
          return node.elements.flatMap((item) =>
            item ? render(item, env) : [],
          );
        case 'CallExpression': {
          const callee = node.callee;
          if (
            callee.type !== 'MemberExpression' ||
            callee.computed ||
            callee.property.type !== 'Identifier' ||
            callee.property.name !== 'map'
          )
            break;
          const list = value(callee.object, env);
          const callback = node.arguments[0];
          if (!Array.isArray(list) || !callback || !isFunction(callback)) break;
          const children = list
            .slice(0, MAX_MAP)
            .flatMap((item, index) =>
              invoke(callback, env, [item, index, list]),
            );
          if (list.length > MAX_MAP)
            children.push(
              ...missing(
                node,
                'Static JSX list limited to ' + MAX_MAP + ' items',
              ),
            );
          return children;
        }
      }
      const plain = unwrap(node);
      return plain === node
        ? staticChildren(value(node, env), node)
        : render(plain, env);
    } finally {
      depth--;
    }
  }

  try {
    if (ctx.text.length > MAX_FILE)
      return missing(
        undefined,
        'JSX file exceeds the static reader size limit',
      );
    const module = parse(ctx.text, ctx.file);
    for (const [name, ref] of module.imports)
      root.names.set(name, { kind: 'import', ref });
    for (const spec of module.styles) {
      const file = ctx.resolve(spec);
      const css = file && ctx.sources.get(file);
      if (file && css !== undefined) {
        ctx.stylesheet(css, file);
        // CSS Modules retain their source class spelling in the reconstructed tree.
        if (/\.module\.css$/i.test(file)) {
          const classes: Record<string, StaticValue> = Object.create(null);
          for (const match of css.matchAll(/\.(-?[_a-zA-Z][_a-zA-Z\d-]*)/g)) {
            step();
            classes[match[1]!] = match[1]!;
          }
          for (const [name, ref] of module.imports)
            if (ref.from === spec)
              root.names.set(name, { kind: 'value', value: classes });
        }
      } else ctx.issue(source(), 'Stylesheet unavailable: ' + spec);
    }
    for (const stmt of module.body) {
      step();
      declare(
        stmt.type === 'ExportNamedDeclaration' ||
          stmt.type === 'ExportDefaultDeclaration'
          ? stmt.declaration
          : stmt,
        root,
      );
    }
    const routeElement = /^<(jsx|component):(\d+)>$/.exec(ctx.exportName);
    if (
      ctx.exportName.startsWith('<local:') ||
      routeElement?.[1] === 'component'
    ) {
      const options = readTanStackDeclaration(module)?.options;
      if (options)
        collectTanStackHeadStyles(
          options,
          (node) => value(node, root),
          (css) => ctx.stylesheet(css, ctx.file),
        );
    }
    if (routeElement) {
      let hit: t.Node | undefined;
      walkJsxAst(module.body, (node) => {
        if (
          node.start === Number(routeElement[2]) &&
          (routeElement[1] === 'component'
            ? isFunction(node)
            : node.type === 'JSXElement' || node.type === 'JSXFragment')
        )
          hit = node;
        return !hit;
      });
      if (!hit) return missing(undefined, 'JSX route component unavailable');
      return routeElement[1] === 'component'
        ? component(hit, root, ctx.props, ctx.slots, hit)
        : render(hit, root);
    }
    const local = /^<local:([\w$]+)>$/.exec(ctx.exportName);
    const target = local
      ? { type: 'Identifier' as const, name: local[1]! }
      : module.exports.get(
          ctx.exportName === '<next-app>' || ctx.exportName === '<router-shell>'
            ? 'default'
            : ctx.exportName,
        );
    if (!target) {
      if (
        module.root &&
        (ctx.exportName === 'default' ||
          ctx.exportName === '<entry>' ||
          ctx.exportName === '<router-shell>')
      )
        return render(module.root, root);
      if (ctx.exportName !== 'default' && module.exportAll.length === 1) {
        return ctx.render(
          module.exportAll[0]!,
          ctx.exportName,
          ctx.props,
          ctx.slots,
          source(),
        );
      }
      return missing(undefined, 'JSX export unavailable: ' + ctx.exportName);
    }
    if ('from' in target)
      return ctx.render(
        target.from,
        target.name,
        ctx.props,
        ctx.slots,
        source(),
      );
    return component(target, root, ctx.props, ctx.slots, target);
  } catch (error) {
    if (error instanceof ReadLimit || error instanceof RangeError)
      return missing(undefined, 'Static JSX expansion limit reached');
    if (error instanceof SyntaxError)
      return missing(undefined, 'Unable to parse JSX: ' + error.message);
    throw error;
  }
}

/** A single screen's immutable source snapshot owns its parse index and expansion budget. */
export function createJsxReader(): (ctx: WebReadContext) => WebNode[] {
  const modules = new Map<string, { text: string; parsed: JsxModule }>();
  const work = { remaining: 100000 };
  let bytes = 0;
  const parse: ModuleReader = (text, file) => {
    const previous = modules.get(file);
    if (previous?.text === text) return previous.parsed;
    bytes += text.length;
    if (modules.size >= 256 || bytes > 4 * 1024 * 1024) throw new ReadLimit();
    const parsed = parseJsxModule(text, file);
    modules.set(file, { text, parsed });
    return parsed;
  };
  return (ctx) => renderModule(ctx, parse, work);
}

export function readJsx(ctx: WebReadContext): WebNode[] {
  return createJsxReader()(ctx);
}
