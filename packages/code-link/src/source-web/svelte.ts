import { emitScopedStyle, markScoped, scopeId } from './scopedStyles';
import { parse, type AST } from 'svelte/compiler';
import { isRecord, UNKNOWN, type ReadValue } from './jsxValues';
import type { StaticValue, WebNode, WebReadContext } from './model';
import {
  classNames,
  componentScript,
  elementAttributes,
  expressionValue,
  repeatBudget,
  sourceRef,
  textValue,
  unresolved,
  type ComponentImport,
  type TemplateScope,
} from './templates';

/** Svelte extends its ESTree script and expression nodes with absolute source offsets. */
function rangeOf(node: object) {
  return 'start' in node &&
    typeof node.start === 'number' &&
    'end' in node &&
    typeof node.end === 'number'
    ? { start: node.start, end: node.end }
    : undefined;
}

export function readSvelte(ctx: WebReadContext): WebNode[] {
  const root = parse(ctx.text, { modern: true, filename: ctx.file });
  const imports = new Map<string, ComponentImport>();
  const scope = new Map<string, ReadValue>();
  const reserve = repeatBudget();
  const source = (node: { start: number; end: number }) =>
    sourceRef(ctx.file, node.start, node.end);
  for (const script of [root.module, root.instance]) {
    const range = script && rangeOf(script.content);
    if (range)
      componentScript(
        ctx,
        ctx.text.slice(range.start, range.end),
        source(range),
        'svelte',
        scope,
        imports,
      );
  }
  const id = root.css ? scopeId(ctx.file) : undefined;
  if (root.css && id)
    emitScopedStyle(
      ctx,
      root.css.content.styles,
      source(root.css),
      id,
      'svelte',
    );

  function expr(expression: object, env: TemplateScope): ReadValue {
    const range = rangeOf(expression);
    return range
      ? expressionValue(ctx.text.slice(range.start, range.end), env)
      : UNKNOWN;
  }
  function attributeValue(
    raw: AST.Attribute['value'],
    env: TemplateScope,
  ): ReadValue {
    if (raw === true) return true;
    if (!Array.isArray(raw)) return expr(raw.expression, env);
    const parts = raw.map((p) =>
      p.type === 'Text' ? p.data : expr(p.expression, env),
    );
    if (
      parts.some((p) => p === UNKNOWN || (p !== null && typeof p === 'object'))
    )
      return UNKNOWN;
    return parts.join('');
  }
  function fragment(
    f: AST.Fragment | null | undefined,
    env: TemplateScope,
  ): WebNode[] {
    return f?.nodes.flatMap((node) => visit(node, env)) ?? [];
  }
  function visit(
    node: AST.Fragment['nodes'][number],
    env: TemplateScope,
  ): WebNode[] {
    const at = source(node);
    switch (node.type) {
      case 'Text':
        return textValue(ctx, at, node.data);
      case 'ExpressionTag':
        return textValue(ctx, at, expr(node.expression, env));
      case 'IfBlock': {
        const test = expr(node.test, env);
        if (test === UNKNOWN) return unresolved(ctx, at, 'Dynamic Svelte if');
        return fragment(test ? node.consequent : node.alternate, env);
      }
      case 'EachBlock': {
        const items = expr(node.expression, env);
        const binding = node.context;
        if (
          !Array.isArray(items) ||
          (binding && binding.type !== 'Identifier') ||
          !reserve(items.length)
        ) {
          return unresolved(ctx, at, 'Dynamic Svelte each');
        }
        if (!items.length) return fragment(node.fallback, env);
        return items.flatMap((item, i) => {
          const local = new Map(env);
          if (binding) local.set(binding.name, item);
          if (node.index) local.set(node.index, i);
          return fragment(node.body, local);
        });
      }
      case 'Comment':
      case 'SvelteHead':
      case 'SvelteOptions':
      case 'SvelteWindow':
      case 'SvelteDocument':
      case 'DebugTag':
      case 'SnippetBlock':
        return [];
      case 'KeyBlock':
      case 'SvelteFragment':
        return fragment(node.fragment, env);
      case 'RenderTag': {
        const call =
          node.expression.type === 'ChainExpression'
            ? node.expression.expression
            : node.expression;
        if (
          call.callee.type === 'Identifier' &&
          call.callee.name === 'children' &&
          !call.arguments.length
        )
          return ctx.slots;
        return unresolved(ctx, at, 'Dynamic Svelte snippet');
      }
      case 'SlotElement':
        if (node.attributes.length)
          return unresolved(ctx, at, 'Named or scoped Svelte slot');
        return ctx.slots.length ? ctx.slots : fragment(node.fragment, env);
      case 'Component':
      case 'RegularElement': {
        if (node.name === 'script' || node.name === 'style') return [];
        const props: Record<string, StaticValue> = Object.create(null);
        const classes: string[] = [];
        const styles: string[] = [];
        for (const attr of node.attributes) {
          if (attr.type === 'Attribute') {
            if (/^on/i.test(attr.name)) continue;
            const v = attributeValue(attr.value, env);
            if (v === UNKNOWN)
              ctx.issue(source(attr), 'Dynamic Svelte attribute: ' + attr.name);
            else if (v !== undefined) props[attr.name] = v;
          } else if (attr.type === 'SpreadAttribute') {
            const v = expr(attr.expression, env);
            if (isRecord(v)) Object.assign(props, v);
            else ctx.issue(source(attr), 'Dynamic Svelte spread');
          } else if (attr.type === 'ClassDirective') {
            const v = expr(attr.expression, env);
            if (v === UNKNOWN)
              ctx.issue(source(attr), 'Dynamic Svelte class: ' + attr.name);
            else if (v) classes.push(attr.name);
          } else if (attr.type === 'StyleDirective') {
            const v =
              attr.value === true
                ? expressionValue(attr.name, env)
                : attributeValue(attr.value, env);
            if (typeof v === 'string' || typeof v === 'number')
              styles.push(
                attr.name +
                  ':' +
                  v +
                  (attr.modifiers.length ? '!important' : ''),
              );
            else ctx.issue(source(attr), 'Dynamic Svelte style: ' + attr.name);
          } else if (attr.type !== 'OnDirective')
            ctx.issue(source(attr), 'Dynamic Svelte directive: ' + attr.type);
        }
        if (classes.length)
          props.class = [classNames(props.class ?? ''), ...classes]
            .filter(Boolean)
            .join(' ');
        if (styles.length)
          props.style = [props.style ?? '', ...styles]
            .filter(Boolean)
            .join(';');
        const children = fragment(node.fragment, env);
        if (node.type === 'Component') {
          const ref = imports.get(node.name);
          return ref
            ? ctx.render(ref.specifier, ref.name, props, children, at)
            : unresolved(
                ctx,
                at,
                'Unresolved Svelte component: ' + node.name,
                children,
              );
        }
        return [
          {
            tag: node.name,
            attrs: markScoped(elementAttributes(props), id),
            children,
            source: at,
          },
        ];
      }
      default:
        return unresolved(ctx, at, 'Dynamic Svelte ' + node.type);
    }
  }
  return fragment(root.fragment, scope);
}
