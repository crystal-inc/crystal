import type * as t from '@babel/types';
import { parseJsxModule, walkJsxAst, type JsxModule } from './jsxModule';
import { unwrap } from './jsxValues';
import {
  resolveProjectFile,
  type RouteComponent,
  type SourceRoute,
} from './routes';

type Child = t.Node | undefined | null;
function property(node: t.ObjectExpression, name: string): t.Node | undefined {
  for (const prop of node.properties) {
    if (
      prop.type === 'ObjectProperty' &&
      !prop.computed &&
      ((prop.key.type === 'Identifier' && prop.key.name === name) ||
        (prop.key.type === 'StringLiteral' && prop.key.value === name))
    )
      return prop.value;
  }
}

function jsxAttr(node: t.JSXElement, name: string): t.Node | undefined {
  for (const attr of node.openingElement.attributes) {
    if (
      attr.type !== 'JSXAttribute' ||
      attr.name.type !== 'JSXIdentifier' ||
      attr.name.name !== name
    )
      continue;
    if (!attr.value) return { type: 'BooleanLiteral', value: true };
    return attr.value.type === 'JSXExpressionContainer'
      ? attr.value.expression
      : attr.value;
  }
}

function literalPath(node: Child): string | undefined {
  return node?.type === 'StringLiteral' ? node.value : undefined;
}

function routePath(parent: string, child: string) {
  return (
    (child.startsWith('/') ? child : parent + '/' + child)
      .replace(/\/{2,}/g, '/')
      .replace(/\/$/, '') || '/'
  );
}

function declarations(module: JsxModule) {
  const locals = new Map<string, t.Node>();
  for (const stmt of module.body) {
    const decl =
      stmt.type === 'ExportNamedDeclaration' ||
      stmt.type === 'ExportDefaultDeclaration'
        ? stmt.declaration
        : stmt;
    if (decl?.type === 'VariableDeclaration' && decl.kind === 'const') {
      for (const item of decl.declarations)
        if (item.id.type === 'Identifier' && item.init)
          locals.set(item.id.name, item.init);
    } else if (decl?.type === 'FunctionDeclaration' && decl.id)
      locals.set(decl.id.name, decl);
  }
  return locals;
}

function dynamicImport(node: t.Node): string | undefined {
  if (node.type === 'CallExpression' && node.callee.type === 'Import')
    return literalPath(node.arguments[0]);
  if (node.type === 'ImportExpression') return literalPath(node.source);
}

export function declaredRoutes(
  sources: ReadonlyMap<string, string>,
  file: string,
  issue: (message: string) => void,
): SourceRoute[] {
  const module = parseJsxModule(sources.get(file)!, file);
  const locals = declarations(module);
  const routes = new Map<string, SourceRoute>();
  const visited = new Set<t.Node>();
  function target(
    node: Child,
    fallback = 'default',
  ): RouteComponent | undefined {
    if (!node) return;
    if (
      node.type === 'JSXElement' &&
      node.openingElement.name.type === 'JSXIdentifier'
    ) {
      if (
        node.openingElement.attributes.length ||
        node.children.length ||
        /^[a-z]/.test(node.openingElement.name.name)
      ) {
        return { file, entry: '<jsx:' + node.start + '>' };
      }
      return target({
        type: 'Identifier',
        name: node.openingElement.name.name,
      });
    }
    if (node.type === 'JSXFragment')
      return { file, entry: '<jsx:' + node.start + '>' };
    if (node.type === 'Identifier') {
      const ref = module.imports.get(node.name);
      if (!ref)
        return locals.has(node.name)
          ? { file, entry: '<local:' + node.name + '>' }
          : undefined;
      const resolved = resolveProjectFile(sources, file, ref.from);
      return resolved ? { file: resolved, entry: ref.name } : undefined;
    }
    if (
      node.type !== 'ArrowFunctionExpression' ||
      node.body.type === 'BlockStatement'
    )
      return;
    const body = node.body;
    let path = dynamicImport(body),
      entry = fallback;
    if (
      body.type === 'CallExpression' &&
      body.callee.type === 'MemberExpression' &&
      body.callee.property.type === 'Identifier' &&
      body.callee.property.name === 'then'
    ) {
      path = dynamicImport(body.callee.object);
      const callback = body.arguments[0];
      const result =
        callback?.type === 'ArrowFunctionExpression'
          ? callback.body
          : undefined;
      if (
        result?.type !== 'MemberExpression' ||
        result.property.type !== 'Identifier'
      )
        return;
      entry = result.property.name;
    }
    const resolved = path && resolveProjectFile(sources, file, path);
    return resolved ? { file: resolved, entry } : undefined;
  }
  function record(
    path: string,
    page: RouteComponent,
    layouts: RouteComponent[],
  ) {
    routes.set(path, {
      ...page,
      title: path,
      layouts: [...layouts],
      styles: [],
    });
  }
  function array(
    node: Child,
    parent: string,
    layouts: RouteComponent[],
    depth = 0,
  ) {
    if (!node || depth > 40) return;
    const raw = unwrap(node);
    if (raw.type === 'Identifier')
      return array(locals.get(raw.name), parent, layouts, depth + 1);
    if (raw.type !== 'ArrayExpression' || visited.has(raw)) return;
    visited.add(raw);
    for (const item of raw.elements) {
      if (item?.type !== 'ObjectExpression') continue;
      if (property(item, 'redirectTo') || property(item, 'redirect')) continue;
      const path = property(item, 'path');
      if (path && literalPath(path) === undefined) {
        issue(file + ': Dynamic route path');
        continue;
      }
      const title = routePath(parent, literalPath(path) ?? '');
      const source =
        property(item, 'element') ??
        property(item, 'Component') ??
        property(item, 'component') ??
        property(item, 'loadComponent') ??
        property(item, 'lazy');
      const page = target(
        source,
        property(item, 'lazy') ? 'Component' : 'default',
      );
      const children = property(item, 'children');
      if (source && !page)
        issue(file + ': Unresolved route component for ' + title);
      if (page && (path || !children)) record(title, page, layouts);
      if (children)
        array(children, title, page ? [page, ...layouts] : layouts, depth + 1);
      if (property(item, 'loadChildren'))
        issue(file + ': Lazy child route configuration for ' + title);
    }
    visited.delete(raw);
  }
  function isRoute(node: t.JSXElement, name: string) {
    const tag = node.openingElement.name;
    if (tag.type !== 'JSXIdentifier') return false;
    const ref = module.imports.get(tag.name);
    return ref?.name === name && /^react-router(?:-dom)?$/.test(ref.from);
  }
  function jsx(
    node: t.JSXElement,
    parent: string,
    layouts: RouteComponent[],
    depth = 0,
  ) {
    if (depth > 40) return;
    for (const child of node.children) {
      if (child.type !== 'JSXElement' || !isRoute(child, 'Route')) continue;
      const path = jsxAttr(child, 'path');
      if (path && literalPath(path) === undefined) {
        issue(file + ': Dynamic JSX route path');
        continue;
      }
      const title = routePath(parent, literalPath(path) ?? '');
      const page = target(
        jsxAttr(child, 'element') ?? jsxAttr(child, 'Component'),
      );
      const nested = child.children.some(
        (c) => c.type === 'JSXElement' && isRoute(c, 'Route'),
      );
      if (page && (path || !nested)) record(title, page, layouts);
      if (nested)
        jsx(child, title, page ? [page, ...layouts] : layouts, depth + 1);
    }
  }
  walkJsxAst(module.body, (node) => {
    if (node.type === 'JSXElement' && isRoute(node, 'Routes')) {
      const shell =
        module.exports.has('default') || module.root
          ? [{ file, entry: '<router-shell>' }]
          : [];
      jsx(node, '/', shell);
      return false;
    }
    if (node.type !== 'CallExpression') return;
    const callee = node.callee;
    const name =
      callee.type === 'Identifier'
        ? module.imports.get(callee.name)?.name
        : undefined;
    const arg = node.arguments[0];
    if (name === 'createRouter' && arg?.type === 'ObjectExpression')
      array(property(arg, 'routes'), '/', []);
    if (
      [
        'createBrowserRouter',
        'createHashRouter',
        'createMemoryRouter',
        'provideRouter',
        'useRoutes',
      ].includes(name ?? '')
    )
      array(arg, '/', []);
    if (
      callee.type === 'MemberExpression' &&
      callee.property.type === 'Identifier' &&
      callee.property.name === 'forRoot'
    )
      array(arg, '/', []);
  });
  if (!routes.size)
    for (const [name, node] of locals)
      if (/routes$/i.test(name)) array(node, '/', []);
  return [...routes.values()];
}

/** Prefer UI exports for loose component libraries over a fabricated default export. */
export function componentExports(text: string, file: string): string[] {
  const module = parseJsxModule(text, file);
  const locals = declarations(module);
  const result: string[] = [];
  for (const [name, exported] of module.exports) {
    if ('from' in exported || (name !== 'default' && !/^[A-Z]/.test(name)))
      continue;
    const node =
      exported.type === 'Identifier' ? locals.get(exported.name) : exported;
    if (!node) continue;
    let visible = false;
    walkJsxAst([node], (child) => {
      if (child.type === 'JSXElement' || child.type === 'JSXFragment')
        visible = true;
      return !visible;
    });
    if (visible) result.push(name);
  }
  return result;
}
