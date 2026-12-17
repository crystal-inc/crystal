import { parse, parseExpression } from '@babel/parser';
import { unresolvedNode } from './unresolved';
import { importedAssetPath } from './routes';
import type * as t from '@babel/types';
import {
  isRecord,
  recordValue,
  staticValue,
  UNKNOWN,
  type ReadValue,
} from './jsxValues';
import type { SourceRef, StaticValue, WebNode, WebReadContext } from './model';

export type TemplateScope = ReadonlyMap<string, ReadValue>;
export type ComponentImport = { specifier: string; name: string };

export function sourceRef(file: string, start: number, end: number): SourceRef {
  return { file, start, end };
}

export function unresolved(
  ctx: WebReadContext,
  source: SourceRef,
  message: string,
  children?: WebNode[],
): WebNode[] {
  return unresolvedNode(ctx.issue, source, message, children);
}

export function textValue(
  ctx: WebReadContext,
  source: SourceRef,
  value: ReadValue,
): WebNode[] {
  if (value === UNKNOWN || (value !== null && typeof value === 'object')) {
    return unresolved(ctx, source, 'Dynamic text');
  }
  return [{ tag: '#text', text: String(value ?? ''), source }];
}

export function classNames(value: StaticValue): string {
  if (Array.isArray(value))
    return value.map(classNames).filter(Boolean).join(' ');
  if (isRecord(value))
    return Object.keys(value)
      .filter((key) => value[key])
      .join(' ');
  return typeof value === 'string' ? value : '';
}

const booleanAttributes = new Set([
  'autofocus',
  'checked',
  'disabled',
  'hidden',
  'inert',
  'multiple',
  'open',
  'readonly',
  'required',
  'reversed',
  'selected',
]);
export function elementAttributes(
  props: Readonly<Record<string, StaticValue>>,
): Record<string, string> {
  const attrs: Record<string, string> = Object.create(null);
  for (const [key, value] of Object.entries(props)) {
    if (
      value == null ||
      /^on/i.test(key) ||
      (value === false && booleanAttributes.has(key.toLowerCase()))
    )
      continue;
    if (key === 'class') attrs[key] = classNames(value);
    else if (key === 'style' && isRecord(value)) {
      attrs.style = Object.entries(value)
        .filter(([, v]) => typeof v === 'string' || typeof v === 'number')
        .map(
          ([k, v]) =>
            k.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase()) + ':' + v,
        )
        .join(';');
    } else if (typeof value !== 'object') attrs[key] = String(value);
  }
  return attrs;
}

export function readStyleFile(
  ctx: WebReadContext,
  specifier: string,
  source: SourceRef,
) {
  const ref = /^(?:[./~@]|[a-z]+:)/i.test(specifier)
    ? specifier
    : './' + specifier;
  const file = ctx.resolve(ref);
  const css = file && ctx.sources.get(file);
  if (file && css !== undefined) ctx.stylesheet(css, file);
  else ctx.issue(source, 'Stylesheet unavailable: ' + specifier);
}

export function expressionValue(
  code: string | undefined,
  scope: TemplateScope,
): ReadValue {
  if (!code) return UNKNOWN;
  try {
    return readValue(parseExpression(code, { plugins: ['typescript'] }), scope);
  } catch {
    return UNKNOWN;
  }
}

export function readValue(
  node: t.Node | undefined | null,
  scope: TemplateScope,
) {
  return staticValue(node, (key) =>
    scope.has(key) ? scope.get(key) : UNKNOWN,
  );
}

export function parseScript(text: string) {
  return parse(text, {
    sourceType: 'module',
    plugins: ['typescript', 'decorators-legacy'],
  }).program;
}

export function importsOf(program: t.Program): Map<string, ComponentImport> {
  const imports = new Map<string, ComponentImport>();
  for (const statement of program.body) {
    if (
      statement.type !== 'ImportDeclaration' ||
      statement.importKind === 'type'
    )
      continue;
    for (const spec of statement.specifiers) {
      if (spec.type === 'ImportDefaultSpecifier') {
        imports.set(spec.local.name, {
          specifier: statement.source.value,
          name: 'default',
        });
      } else if (
        spec.type === 'ImportSpecifier' &&
        spec.importKind !== 'type'
      ) {
        const name =
          spec.imported.type === 'Identifier'
            ? spec.imported.name
            : spec.imported.value;
        imports.set(spec.local.name, {
          specifier: statement.source.value,
          name,
        });
      }
    }
  }
  return imports;
}

function macro(node: t.Node | undefined | null, name: string): boolean {
  return (
    node?.type === 'CallExpression' &&
    node.callee.type === 'Identifier' &&
    node.callee.name === name
  );
}

/** Component script declarations are data only. Calls remain unknown except compiler prop declarations. */
export function componentScript(
  ctx: WebReadContext,
  code: string,
  at: SourceRef,
  dialect: 'vue' | 'svelte',
  scope: Map<string, ReadValue>,
  imports: Map<string, ComponentImport>,
) {
  let program: t.Program;
  try {
    program = parseScript(code);
  } catch {
    ctx.issue(at, 'Component script could not be parsed');
    return;
  }
  for (const [key, ref] of importsOf(program)) {
    imports.set(key, ref);
    if (ref.name === 'default') {
      const asset = importedAssetPath(ctx, ref.specifier);
      if (asset) scope.set(key, asset);
    }
  }
  for (const statement of program.body) {
    if (
      statement.type === 'ImportDeclaration' &&
      /\.css$/i.test(statement.source.value)
    ) {
      readStyleFile(ctx, statement.source.value, at);
    }
    const exported = statement.type === 'ExportNamedDeclaration';
    const decl = exported ? statement.declaration : statement;
    if (decl?.type !== 'VariableDeclaration') continue;
    for (const { id, init } of decl.declarations) {
      const propsMacro = dialect === 'vue' ? 'defineProps' : '$props';
      let data: ReadValue;
      if (macro(init, propsMacro)) data = ctx.props;
      else if (
        dialect === 'vue' &&
        init?.type === 'CallExpression' &&
        macro(init, 'withDefaults') &&
        macro(init.arguments[0], 'defineProps')
      ) {
        const defaults = readValue(init.arguments[1], scope);
        data = Object.assign(
          Object.create(null),
          isRecord(defaults) && defaults,
          ctx.props,
        );
      } else if (
        dialect === 'svelte' &&
        exported &&
        id.type === 'Identifier' &&
        Object.hasOwn(ctx.props, id.name)
      ) {
        data = ctx.props[id.name];
      } else
        data =
          decl.kind === 'const' || (dialect === 'svelte' && exported)
            ? readValue(init, scope)
            : UNKNOWN;
      if (id.type === 'Identifier') scope.set(id.name, data);
      if (id.type === 'ObjectPattern') {
        for (const prop of id.properties) {
          if (prop.type !== 'ObjectProperty' || prop.computed) continue;
          const key =
            prop.key.type === 'Identifier'
              ? prop.key.name
              : prop.key.type === 'StringLiteral'
                ? prop.key.value
                : undefined;
          if (key == null) continue;
          const target = prop.value;
          const v = recordValue(data, key);
          if (target.type === 'Identifier') scope.set(target.name, v);
          if (
            target.type === 'AssignmentPattern' &&
            target.left.type === 'Identifier'
          ) {
            scope.set(
              target.left.name,
              v === undefined ? readValue(target.right, scope) : v,
            );
          }
        }
      }
    }
  }
  return program;
}

/** Reserve all copies before visiting children so nested iterations share a finite budget. */
export function repeatBudget() {
  let remaining = 256;
  return (size: number) => {
    if (size > remaining) return false;
    remaining -= size;
    return true;
  };
}

export function relativeFile(from: string, to: string): string {
  const a = from.split('/').slice(0, -1);
  const b = to.split('/');
  while (a.length && b.length && a[0] === b[0]) {
    a.shift();
    b.shift();
  }
  return (a.length ? '../'.repeat(a.length) : './') + b.join('/');
}
