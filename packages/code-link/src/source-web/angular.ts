import {
  emitScopedStyle,
  hostMarker,
  markScoped,
  scopeId,
} from './scopedStyles';
import {
  encapsulateStyle,
  ASTWithSource,
  BindingType,
  Interpolation,
  parseTemplate,
  TmplAstBoundAttribute,
  TmplAstBoundText,
  TmplAstContent,
  TmplAstElement,
  TmplAstForLoopBlock,
  TmplAstIfBlock,
  TmplAstTemplate,
  TmplAstText,
  type AST,
  type ParseSourceSpan,
  type TmplAstNode,
} from '@angular/compiler';
import type * as t from '@babel/types';
import { isRecord, UNKNOWN, type ReadValue } from './jsxValues';
import type { SourceRef, StaticValue, WebNode, WebReadContext } from './model';
import {
  classNames,
  elementAttributes,
  expressionValue,
  importsOf,
  parseScript,
  readStyleFile,
  readValue,
  repeatBudget,
  sourceRef,
  textValue,
  unresolved,
  type ComponentImport,
  type TemplateScope,
} from './templates';

function property(object: t.ObjectExpression, name: string) {
  for (const prop of object.properties) {
    if (prop.type !== 'ObjectProperty' || prop.computed) continue;
    if (
      (prop.key.type === 'Identifier' && prop.key.name === name) ||
      (prop.key.type === 'StringLiteral' && prop.key.value === name)
    )
      return prop.value;
  }
}

function inspectComponents(
  program: t.Program,
  imports: ReadonlyMap<string, ComponentImport>,
) {
  return program.body.flatMap((statement) => {
    const isDefault = statement.type === 'ExportDefaultDeclaration';
    const cls =
      isDefault || statement.type === 'ExportNamedDeclaration'
        ? statement.declaration
        : statement;
    if (cls?.type !== 'ClassDeclaration' || !cls.id) return [];
    for (const decorator of cls.decorators ?? []) {
      const call = decorator.expression;
      if (call.type !== 'CallExpression' || call.callee.type !== 'Identifier')
        continue;
      const ref = imports.get(call.callee.name);
      if (ref?.specifier !== '@angular/core' || ref.name !== 'Component')
        continue;
      const meta = call.arguments[0];
      if (meta?.type !== 'ObjectExpression') continue;
      const selector = property(meta, 'selector');
      return [
        {
          name: cls.id.name,
          isDefault,
          selector: selector?.type === 'StringLiteral' ? selector.value : '',
          cls,
          meta,
        },
      ];
    }
    return [];
  });
}

export function angularComponents(
  text: string,
): { name: string; selector: string; isDefault: boolean }[] {
  if (!text.includes('@angular/core')) return [];
  try {
    const program = parseScript(text);
    return inspectComponents(program, importsOf(program)).map(
      ({ name, selector, isDefault }) => ({ name, selector, isDefault }),
    );
  } catch {
    return [];
  }
}

export function readAngular(ctx: WebReadContext): WebNode[] {
  const program = parseScript(ctx.text);
  const imports = importsOf(program);
  const components = inspectComponents(program, imports);
  const component =
    components.find(
      (c) =>
        c.name === ctx.exportName ||
        (ctx.exportName === 'default' && c.isDefault),
    ) ??
    (ctx.exportName === 'default' && components.length === 1
      ? components[0]
      : undefined);
  const whole = sourceRef(ctx.file, 0, ctx.text.length);
  if (!component)
    return unresolved(
      ctx,
      whole,
      'Angular component unavailable: ' + ctx.exportName,
    );
  const scope = new Map<string, ReadValue>();
  const reserve = repeatBudget();
  for (const statement of program.body) {
    const declaration =
      statement.type === 'ExportNamedDeclaration'
        ? statement.declaration
        : statement;
    if (
      declaration?.type !== 'VariableDeclaration' ||
      declaration.kind !== 'const'
    )
      continue;
    for (const d of declaration.declarations) {
      if (d.id.type === 'Identifier')
        scope.set(d.id.name, readValue(d.init, scope));
    }
  }
  for (const field of component.cls.body.body) {
    if (
      field.type !== 'ClassProperty' ||
      field.computed ||
      field.static ||
      field.key.type !== 'Identifier'
    )
      continue;
    const name = field.key.name;
    const init = field.value;
    let inputName = name;
    for (const d of field.decorators ?? []) {
      const call = d.expression;
      if (call.type !== 'CallExpression' || call.callee.type !== 'Identifier')
        continue;
      const ref = imports.get(call.callee.name);
      if (
        ref?.specifier === '@angular/core' &&
        ref.name === 'Input' &&
        call.arguments[0]?.type === 'StringLiteral'
      ) {
        inputName = call.arguments[0].value;
      }
    }
    const call = init?.type === 'CallExpression' ? init : undefined;
    const callee = call?.callee;
    const id =
      callee?.type === 'MemberExpression' &&
      !callee.computed &&
      callee.property.type === 'Identifier' &&
      callee.property.name === 'required'
        ? callee.object
        : callee;
    const ref = id?.type === 'Identifier' ? imports.get(id.name) : undefined;
    const signal =
      ref?.specifier === '@angular/core' &&
      (ref.name === 'input' || ref.name === 'signal');
    const value = Object.hasOwn(ctx.props, inputName)
      ? ctx.props[inputName]
      : signal
        ? readValue(call?.arguments[0], scope)
        : readValue(init, scope);
    scope.set(signal ? name + '()' : name, value);
  }
  const target = (node: t.Node): SourceRef =>
    sourceRef(ctx.file, node.start ?? 0, node.end ?? ctx.text.length);
  const { meta } = component;
  const flag = property(meta, 'encapsulation');
  const flagName =
    flag?.type === 'MemberExpression' && flag.property.type === 'Identifier'
      ? flag.property.name
      : undefined;
  const global =
    flagName === 'None' ||
    (flag?.type === 'NumericLiteral' && flag.value === 2);
  if (
    flag &&
    !global &&
    flagName !== 'Emulated' &&
    !(flag.type === 'NumericLiteral' && flag.value === 0)
  ) {
    ctx.issue(
      target(flag),
      'Angular encapsulation represented with emulated component styles',
    );
  }
  const owner = scopeId(ctx.file, component.name);
  let id: string | undefined;
  const styleCtx: WebReadContext = global
    ? ctx
    : {
        ...ctx,
        stylesheet(css, path) {
          id = owner;
          emitScopedStyle(
            ctx,
            encapsulateStyle(css, owner),
            sourceRef(path, 0, css.length),
            owner,
            'angular',
          );
        },
      };
  for (const key of ['styles', 'styleUrl', 'styleUrls']) {
    const field = property(meta, key);
    if (!field) continue;
    const v = readValue(field, scope);
    const paths = typeof v === 'string' ? [v] : Array.isArray(v) ? v : [];
    if (!paths.length && !Array.isArray(v))
      ctx.issue(target(field), 'Dynamic Angular ' + key);
    for (const style of paths) {
      if (typeof style !== 'string') {
        ctx.issue(target(field), 'Dynamic Angular ' + key);
        continue;
      }
      if (key === 'styles') styleCtx.stylesheet(style, ctx.file);
      else readStyleFile(styleCtx, style, target(field));
    }
  }
  const refs = new Map<string, ComponentImport & { host: string }>();
  const declared = property(meta, 'imports');
  if (declared?.type === 'ArrayExpression') {
    for (const item of declared.elements) {
      if (item?.type !== 'Identifier') continue;
      const ref = imports.get(item.name);
      if (ref) {
        const path = ctx.resolve(ref.specifier);
        const source = path && ctx.sources.get(path);
        if (!source) continue;
        const child = angularComponents(source).find(
          (c) => c.name === ref.name || (ref.name === 'default' && c.isDefault),
        );
        if (path && child?.selector)
          refs.set(child.selector, {
            ...ref,
            host: hostMarker(scopeId(path, child.name)),
          });
      } else {
        const child = components.find((c) => c.name === item.name);
        if (child?.selector)
          refs.set(child.selector, {
            specifier: './' + ctx.file.split('/').at(-1),
            name: child.name,
            host: hostMarker(scopeId(ctx.file, child.name)),
          });
      }
    }
  }
  const inline = property(meta, 'template');
  const url = property(meta, 'templateUrl');
  let file = ctx.file;
  let text = ctx.text;
  let options: NonNullable<Parameters<typeof parseTemplate>[2]> = {};
  if (
    inline?.loc &&
    inline.start != null &&
    inline.end != null &&
    (inline.type === 'StringLiteral' ||
      (inline.type === 'TemplateLiteral' && !inline.expressions.length))
  ) {
    options = {
      escapedString: true,
      range: {
        startPos: inline.start + 1,
        endPos: inline.end - 1,
        startLine: inline.loc.start.line - 1,
        startCol: inline.loc.start.column + 1,
      },
    };
  } else if (url?.type === 'StringLiteral') {
    const spec = /^[./]/.test(url.value) ? url.value : './' + url.value;
    const external = ctx.resolve(spec);
    const html = external && ctx.sources.get(external);
    if (!external || html === undefined)
      return unresolved(
        ctx,
        target(url),
        'Angular template unavailable: ' + url.value,
      );
    file = external;
    text = html;
  } else
    return unresolved(ctx, target(inline ?? meta), 'Dynamic Angular template');
  const tree = parseTemplate(text, file, options);
  const span = (s: ParseSourceSpan) =>
    sourceRef(file, s.start.offset, s.end.offset);
  if (tree.errors?.[0])
    return unresolved(
      ctx,
      span(tree.errors[0].span),
      'Angular template parse error: ' + tree.errors[0].msg,
    );
  for (const css of tree.styles) styleCtx.stylesheet(css, file);
  for (const ref of tree.styleUrls) {
    // Angular resolves style resources against the containing component.
    readStyleFile(styleCtx, ref, target(meta));
  }
  function value(ast: AST, env: TemplateScope): ReadValue {
    if (ast instanceof ASTWithSource && ast.ast instanceof Interpolation) {
      const parts: string[] = [];
      for (const [i, literal] of ast.ast.strings.entries()) {
        parts.push(literal);
        const part = ast.ast.expressions[i];
        if (!part) continue;
        const v = value(part, env);
        if (v === UNKNOWN || (typeof v === 'object' && v !== null))
          return UNKNOWN;
        parts.push(String(v ?? ''));
      }
      return parts.join('');
    }
    const expression =
      ast instanceof ASTWithSource
        ? (ast.source ?? '')
        : text.slice(ast.sourceSpan.start, ast.sourceSpan.end);
    const call = /^([$\w]+)\s*\(\s*\)$/.exec(expression.trim());
    if (call && env.has(call[1] + '()')) return env.get(call[1] + '()');
    return expressionValue(expression, env);
  }
  function children(nodes: TmplAstNode[], env: TemplateScope): WebNode[] {
    return nodes.flatMap((n) => visit(n, env));
  }
  function visit(n: TmplAstNode, env: TemplateScope): WebNode[] {
    const at = span(n.sourceSpan);
    if (n instanceof TmplAstText) return textValue(ctx, at, n.value);
    if (n instanceof TmplAstBoundText) {
      const expression =
        n.value instanceof ASTWithSource ? n.value.ast : n.value;
      if (!(expression instanceof Interpolation))
        return textValue(ctx, at, value(n.value, env));
      const result: WebNode[] = [];
      for (const [i, literal] of expression.strings.entries()) {
        if (literal) result.push(...textValue(ctx, at, literal));
        const part = expression.expressions[i];
        if (part)
          result.push(
            ...textValue(
              ctx,
              sourceRef(file, part.sourceSpan.start, part.sourceSpan.end),
              value(part, env),
            ),
          );
      }
      return result;
    }
    if (n instanceof TmplAstContent) {
      if (n.selector !== '*')
        return unresolved(ctx, at, 'Selected Angular projection');
      return ctx.slots.length ? ctx.slots : children(n.children, env);
    }
    if (n instanceof TmplAstIfBlock) {
      for (const b of n.branches) {
        const v = b.expression ? value(b.expression, env) : true;
        if (v === UNKNOWN) return unresolved(ctx, at, 'Dynamic Angular @if');
        if (v)
          return children(
            b.children,
            b.expressionAlias
              ? new Map(env).set(b.expressionAlias.name, v)
              : env,
          );
      }
      return [];
    }
    if (n instanceof TmplAstForLoopBlock) {
      const items = value(n.expression, env);
      if (!Array.isArray(items) || !reserve(items.length))
        return unresolved(ctx, at, 'Dynamic Angular @for');
      if (!items.length) return children(n.empty?.children ?? [], env);
      return items.flatMap((item, i) => {
        const local = new Map(env).set(n.item.name, item);
        const vars: Record<string, StaticValue> = {
          $index: i,
          $count: items.length,
          $first: i === 0,
          $last: i === items.length - 1,
          $even: i % 2 === 0,
          $odd: i % 2 === 1,
        };
        for (const v of n.contextVariables) local.set(v.name, vars[v.value]);
        return children(n.children, local);
      });
    }
    if (n instanceof TmplAstTemplate) {
      const cond = n.templateAttrs.find((p) => p.name === 'ngIf');
      if (
        cond instanceof TmplAstBoundAttribute &&
        n.templateAttrs.length === 1
      ) {
        const v = value(cond.value, env);
        if (v !== UNKNOWN) return v ? children(n.children, env) : [];
      }
      const loop = n.templateAttrs.find((p) => p.name === 'ngForOf');
      if (loop instanceof TmplAstBoundAttribute) {
        const items = value(loop.value, env);
        if (Array.isArray(items) && reserve(items.length)) {
          return items.flatMap((item, i) => {
            const local = new Map(env);
            for (const v of n.variables)
              local.set(
                v.name,
                v.value === '$implicit'
                  ? item
                  : v.value === 'index'
                    ? i
                    : UNKNOWN,
              );
            return children(n.children, local);
          });
        }
      }
      return n.templateAttrs.length
        ? unresolved(ctx, at, 'Dynamic Angular structural directive')
        : [];
    }
    if (!(n instanceof TmplAstElement))
      return unresolved(ctx, at, 'Dynamic Angular template block');
    const props: Record<string, StaticValue> = Object.create(null);
    for (const attr of n.attributes) props[attr.name] = attr.value;
    for (const a of n.inputs) {
      const v = value(a.value, env);
      if (v === UNKNOWN)
        ctx.issue(span(a.sourceSpan), 'Dynamic Angular binding: ' + a.name);
      else if (v != null) {
        if (a.type === BindingType.Class) {
          if (v)
            props.class = [classNames(props.class ?? ''), a.name]
              .filter(Boolean)
              .join(' ');
        } else if (a.type === BindingType.Style)
          props.style =
            String(props.style ?? '') + ';' + a.name + ':' + v + (a.unit ?? '');
        else if (a.name === 'ngClass')
          props.class = [classNames(props.class ?? ''), classNames(v)]
            .filter(Boolean)
            .join(' ');
        else if (a.name === 'ngStyle' && isRecord(v)) props.style = v;
        else props[a.name] = v;
      }
    }
    const content = children(n.children, env);
    if (n.name === 'ng-container') return content;
    if (n.name === 'router-outlet') return ctx.slots;
    const ref = refs.get(n.name);
    if (!ref && n.name.includes('-'))
      return unresolved(
        ctx,
        at,
        'Unresolved Angular component: ' + n.name,
        content,
      );
    const attrs = markScoped(elementAttributes(props), id);
    if (ref) attrs[ref.host] = '';
    return [
      {
        tag: n.name,
        attrs,
        source: at,
        children: ref
          ? ctx.render(ref.specifier, ref.name, props, content, at)
          : content,
      },
    ];
  }
  return children(tree.nodes, scope);
}
