import { parse } from '@babel/parser';
import type * as t from '@babel/types';
import { unwrap } from './jsxValues';

export interface JsxImport {
  from: string;
  name: string;
}

export interface JsxModule {
  body: readonly t.Statement[];
  imports: Map<string, JsxImport>;
  styles: string[];
  exports: Map<string, t.Node | JsxImport>;
  exportAll: string[];
  root?: t.Node;
}

function nameOf(node: t.Identifier | t.StringLiteral): string {
  return node.type === 'Identifier' ? node.name : node.value;
}

function declaredNames(node: t.Node | null | undefined): string[] {
  if (node?.type === 'FunctionDeclaration' && node.id) return [node.id.name];
  if (node?.type !== 'VariableDeclaration') return [];
  return node.declarations.flatMap((d) =>
    d.id.type === 'Identifier' ? [d.id.name] : [],
  );
}

function calleeName(callee: t.Node): string | undefined {
  if (callee.type === 'Identifier') return callee.name;
  if (
    callee.type === 'MemberExpression' &&
    !callee.computed &&
    callee.property.type === 'Identifier'
  )
    return callee.property.name;
}

function mountExpression(
  node: t.Node,
  imports: ReadonlyMap<string, JsxImport>,
): t.Node | undefined {
  if (node.type !== 'ExpressionStatement') return;
  const call = unwrap(node.expression);
  if (call.type !== 'CallExpression') return;
  let method = calleeName(call.callee);
  if (call.callee.type === 'Identifier') {
    const imported = imports.get(call.callee.name);
    if (!imported || !/^react-dom(?:\/client)?$/.test(imported.from)) return;
    method = imported.name;
  }
  if (method !== 'render' && method !== 'hydrate' && method !== 'hydrateRoot')
    return;
  return call.arguments[method === 'hydrateRoot' ? 1 : 0];
}

/** Index declarations in a reachable module. Function bodies are visited only when rendered. */
export function parseJsxModule(text: string, file: string): JsxModule {
  const { program } = parse(text, {
    sourceFilename: file,
    sourceType: 'unambiguous',
    attachComment: false,
    plugins: /\.[cm]?ts$/i.test(file)
      ? ['typescript', 'decorators-legacy']
      : ['jsx', 'typescript', 'decorators-legacy'],
  });
  const module: JsxModule = {
    body: program.body,
    imports: new Map(),
    exports: new Map(),
    exportAll: [],
    styles: [],
  };
  for (const statement of program.body) {
    switch (statement.type) {
      case 'ImportDeclaration': {
        if (statement.importKind === 'type') break;
        const from = statement.source.value;
        if (/\.css(?:[?#].*)?$/i.test(from)) module.styles.push(from);
        for (const spec of statement.specifiers) {
          if (spec.type === 'ImportSpecifier' && spec.importKind === 'type')
            continue;
          const name =
            spec.type === 'ImportSpecifier'
              ? nameOf(spec.imported)
              : spec.type === 'ImportNamespaceSpecifier'
                ? '*'
                : 'default';
          module.imports.set(spec.local.name, { from, name });
        }
        break;
      }
      case 'ExportDefaultDeclaration':
        module.exports.set('default', statement.declaration);
        break;
      case 'ExportNamedDeclaration':
        if (statement.exportKind === 'type') break;
        for (const name of declaredNames(statement.declaration))
          module.exports.set(name, { type: 'Identifier', name });
        for (const spec of statement.specifiers) {
          if (spec.type !== 'ExportSpecifier' || spec.exportKind === 'type')
            continue;
          module.exports.set(
            nameOf(spec.exported),
            statement.source
              ? { from: statement.source.value, name: spec.local.name }
              : spec.local,
          );
        }
        break;
      case 'ExportAllDeclaration':
        if (statement.exportKind !== 'type')
          module.exportAll.push(statement.source.value);
        break;
    }
  }
  for (const statement of program.body) {
    module.root = mountExpression(statement, module.imports);
    if (module.root) break;
  }
  return module;
}

/** Iterative traversal skips locations/comments and bounds work for malformed or generated route files. */
export function walkJsxAst(
  nodes: readonly t.Node[],
  visit: (node: t.Node) => boolean | void,
) {
  const stack = [...nodes];
  let remaining = 60000;
  while (stack.length) {
    if (--remaining < 0) throw new RangeError('Router syntax limit reached');
    const current = stack.pop()!;
    if (visit(current) === false) continue;
    for (const [key, v] of Object.entries(current)) {
      if (
        key === 'loc' ||
        key === 'extra' ||
        key.endsWith('Comments') ||
        key === 'typeAnnotation'
      )
        continue;
      if (v && typeof v === 'object' && 'type' in v) stack.push(v as t.Node);
      else if (Array.isArray(v))
        for (let i = v.length - 1; i >= 0; i--) {
          const child = v[i];
          if (child && typeof child.type === 'string') stack.push(child);
        }
    }
  }
}
