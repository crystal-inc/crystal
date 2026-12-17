import type * as t from '@babel/types';
import type { JsxModule } from './jsxModule';
import { unwrap } from './jsxValues';

const ROUTER = '@tanstack/react-router';

export function objectMember(
  options: t.ObjectExpression,
  name: string,
): t.Node | undefined {
  for (const member of options.properties) {
    if (member.type === 'SpreadElement' || member.computed) continue;
    const matches =
      member.key.type === 'Identifier'
        ? member.key.name === name
        : member.key.type === 'StringLiteral' && member.key.value === name;
    if (matches)
      return member.type === 'ObjectMethod' ? member : unwrap(member.value);
  }
}

function importedFactory(module: JsxModule, node: t.Node) {
  if (node.type === 'Identifier') {
    const ref = module.imports.get(node.name);
    if (ref?.from === ROUTER) return ref.name;
  }
  if (
    node.type === 'MemberExpression' &&
    !node.computed &&
    node.object.type === 'Identifier' &&
    node.property.type === 'Identifier'
  ) {
    const ref = module.imports.get(node.object.name);
    if (ref?.from === ROUTER && ref.name === '*') return node.property.name;
  }
}

export function readTanStackDeclaration(module: JsxModule) {
  // The TanStack plugin binds the named Route export, even when the factory is aliased.
  const exported = module.exports.get('Route');
  if (!exported || 'from' in exported || exported.type !== 'Identifier') return;
  for (const stmt of module.body) {
    const decl =
      stmt.type === 'ExportNamedDeclaration' ? stmt.declaration : stmt;
    if (decl?.type !== 'VariableDeclaration') continue;
    for (const item of decl.declarations) {
      if (
        item.id.type !== 'Identifier' ||
        item.id.name !== exported.name ||
        !item.init
      )
        continue;
      let call = unwrap(item.init);
      if (call.type !== 'CallExpression') return;
      if (
        call.callee.type === 'MemberExpression' &&
        call.callee.property.type === 'Identifier' &&
        call.callee.property.name === 'lazy' &&
        call.callee.object.type === 'CallExpression'
      ) {
        call = call.callee.object;
      }
      const factory =
        call.callee.type === 'CallExpression' ? call.callee : undefined;
      const name = importedFactory(
        module,
        factory ? factory.callee : call.callee,
      );
      const root =
        name === 'createRootRoute' || name === 'createRootRouteWithContext';
      if (!root && name !== 'createFileRoute' && name !== 'createLazyFileRoute')
        return;
      const path = factory?.arguments[0];
      const arg = call.arguments[0];
      const options = arg && unwrap(arg);
      return {
        root,
        id: path?.type === 'StringLiteral' ? path.value : undefined,
        lazy: name === 'createLazyFileRoute',
        options: options?.type === 'ObjectExpression' ? options : undefined,
      };
    }
  }
}
