import {
  emitScopedStyle,
  markScoped,
  markVueChild,
  scopeId,
} from './scopedStyles';
import type {
  DirectiveNode,
  ElementNode,
  TemplateChildNode,
} from '@vue/compiler-dom';
import { parse, NodeTypes, ElementTypes } from './vue-compiler.js';
import { decodeHTML, decodeHTMLAttribute } from 'entities/decode';
import type * as t from '@babel/types';

import { isRecord, UNKNOWN, type ReadValue } from './jsxValues';
import type { StaticValue, WebNode, WebReadContext } from './model';
import {
  classNames,
  componentScript,
  elementAttributes,
  expressionValue,
  readStyleFile,
  readValue,
  relativeFile,
  repeatBudget,
  sourceRef,
  textValue,
  unresolved,
  type ComponentImport,
  type TemplateScope,
} from './templates';

// Use the same standalone parser on both hosts, with pure string entity decoding.
const decoding = {
  decodeEntities: (raw: string, attr: boolean) =>
    attr ? decodeHTMLAttribute(raw) : decodeHTML(raw),
};

function directive(node: TemplateChildNode, name: string) {
  return node.type === NodeTypes.ELEMENT
    ? node.props.find(
        (p): p is DirectiveNode =>
          p.type === NodeTypes.DIRECTIVE && p.name === name,
      )
    : undefined;
}

function attr(block: ElementNode, name: string) {
  const prop = block.props.find(
    (p) => p.type === NodeTypes.ATTRIBUTE && p.name === name,
  );
  return prop?.type === NodeTypes.ATTRIBUTE
    ? (prop.value?.content ?? '')
    : undefined;
}

const pascal = (name: string) =>
  name.replace(/(?:^|[-_/])(\w)/g, (_, c: string) => c.toUpperCase());

/** Only the declarative return of a Vue Options API data function contributes static state. */
function readVueOptions(
  program: t.Program,
  env: Map<string, ReadValue>,
  imports: Map<string, ComponentImport>,
) {
  const exported = program.body.find(
    (s) => s.type === 'ExportDefaultDeclaration',
  );
  if (!exported || exported.type !== 'ExportDefaultDeclaration') return;
  const d = exported.declaration;
  const ref =
    d.type === 'CallExpression' && d.callee.type === 'Identifier'
      ? imports.get(d.callee.name)
      : undefined;
  const options =
    d.type === 'CallExpression' &&
    ref?.specifier === 'vue' &&
    ref.name === 'defineComponent'
      ? d.arguments[0]
      : d;
  if (options?.type !== 'ObjectExpression') return;
  for (const prop of options.properties) {
    if (
      prop.type === 'SpreadElement' ||
      prop.computed ||
      prop.key.type !== 'Identifier'
    )
      continue;
    if (
      prop.key.name === 'components' &&
      prop.type === 'ObjectProperty' &&
      prop.value.type === 'ObjectExpression'
    ) {
      for (const mapping of prop.value.properties) {
        if (
          mapping.type !== 'ObjectProperty' ||
          mapping.computed ||
          mapping.value.type !== 'Identifier'
        )
          continue;
        const name =
          mapping.key.type === 'Identifier'
            ? mapping.key.name
            : mapping.key.type === 'StringLiteral'
              ? mapping.key.value
              : undefined;
        const ref = imports.get(mapping.value.name);
        if (name && ref) imports.set(name, ref);
      }
    } else if (prop.key.name === 'data') {
      const fn = prop.type === 'ObjectMethod' ? prop : prop.value;
      if (
        fn.type !== 'ObjectMethod' &&
        fn.type !== 'FunctionExpression' &&
        fn.type !== 'ArrowFunctionExpression'
      )
        continue;
      const body = fn.body;
      const ret =
        body.type === 'BlockStatement'
          ? body.body.length === 1 && body.body[0]?.type === 'ReturnStatement'
            ? body.body[0].argument
            : undefined
          : body;
      if (ret?.type !== 'ObjectExpression') continue;
      const outer = new Map(env);
      for (const field of ret.properties) {
        if (
          field.type === 'ObjectProperty' &&
          !field.computed &&
          field.key.type === 'Identifier'
        )
          env.set(field.key.name, readValue(field.value, outer));
      }
    }
  }
}

export function readVue(ctx: WebReadContext): WebNode[] {
  const imports = new Map<string, ComponentImport>();
  const scope = new Map<string, ReadValue>(Object.entries(ctx.props));
  const reserve = repeatBudget();
  let file = ctx.file;
  const at = (node: {
    loc: { start: { offset: number }; end: { offset: number } };
  }) => sourceRef(file, node.loc.start.offset, node.loc.end.offset);
  const blocks = parse(ctx.text, {
    ...decoding,
    parseMode: 'sfc',
  }).children.filter((n) => n.type === NodeTypes.ELEMENT);
  let id: string | undefined;
  let template: ElementNode | undefined;
  for (const block of blocks) {
    const content = block.innerLoc?.source ?? '';
    const src = attr(block, 'src');
    const lang = attr(block, 'lang');
    if (block.tag === 'template') template = block;
    if (block.tag === 'script') {
      if (src) ctx.issue(at(block), 'External Vue script');
      else {
        const program = componentScript(
          ctx,
          content,
          at(block),
          'vue',
          scope,
          imports,
        );
        if (program && attr(block, 'setup') === undefined)
          readVueOptions(program, scope, imports);
      }
    }
    if (block.tag === 'style') {
      if (lang && lang !== 'css')
        ctx.issue(at(block), 'Style preprocessor: ' + lang);
      else if (
        block.props.some(
          (prop) => prop.type === NodeTypes.ATTRIBUTE && prop.name === 'scoped',
        )
      ) {
        id = scopeId(ctx.file);
        const owner = id;
        if (src)
          readStyleFile(
            {
              ...ctx,
              stylesheet(css, path) {
                emitScopedStyle(
                  ctx,
                  css,
                  sourceRef(path, 0, css.length),
                  owner,
                  'vue',
                );
              },
            },
            src,
            at(block),
          );
        else emitScopedStyle(ctx, content, at(block), owner, 'vue');
      } else if (src) readStyleFile(ctx, src, at(block));
      else ctx.stylesheet(content, file);
    }
  }
  if (!template)
    return unresolved(
      ctx,
      sourceRef(file, 0, ctx.text.length),
      'Vue template unavailable',
    );
  if (attr(template, 'lang') && attr(template, 'lang') !== 'html')
    return unresolved(ctx, at(template), 'Vue template preprocessor');
  let roots = template.children;
  const src = attr(template, 'src');
  if (src) {
    const external = ctx.resolve(src);
    const text = external && ctx.sources.get(external);
    if (!external || text === undefined)
      return unresolved(ctx, at(template), 'Vue template unavailable: ' + src);
    file = external;
    roots = parse(text, decoding).children;
  }

  // Nuxt's default components directory supplies implicit local component imports.
  const auto = new Map<string, ComponentImport | null>();
  const dirs = ctx.file.split('/').slice(0, -1);
  while (dirs.length && !ctx.sources.has([...dirs, 'package.json'].join('/')))
    dirs.pop();
  const prefixDir = dirs.length ? dirs.join('/') + '/' : '';
  const nuxt =
    /"nuxt"\s*:/.test(ctx.sources.get(prefixDir + 'package.json') ?? '') ||
    [...ctx.sources.keys()].some(
      (path) =>
        path.startsWith(prefixDir) &&
        /^nuxt\.config\./.test(path.slice(prefixDir.length)),
    );
  for (const candidate of nuxt ? ctx.sources.keys() : []) {
    if (!candidate.startsWith(prefixDir)) continue;
    const match = /(?:^|\/)components\/(.+)\.vue$/.exec(candidate);
    if (!match?.[1]) continue;
    const parts = match[1].split('/');
    const base = parts.pop()!;
    const prefix = pascal(parts.join('/'));
    const name = base.startsWith(prefix) ? pascal(base) : prefix + pascal(base);
    auto.set(
      name,
      auto.has(name)
        ? null
        : { specifier: relativeFile(ctx.file, candidate), name: 'default' },
    );
  }
  function siblings(nodes: TemplateChildNode[], env: TemplateScope): WebNode[] {
    const out: WebNode[] = [];
    for (let index = 0; index < nodes.length; index++) {
      const node = nodes[index]!;
      const branch = directive(node, 'if');
      if (!branch) {
        out.push(...visit(node, env));
        continue;
      }
      const group = [{ node, test: branch.exp?.loc.source }];
      let i = index + 1;
      while (i < nodes.length) {
        const n = nodes[i]!;
        if (
          n.type === NodeTypes.COMMENT ||
          (n.type === NodeTypes.TEXT && !n.content.trim())
        ) {
          i++;
          continue;
        }
        const otherwise = directive(n, 'else-if') ?? directive(n, 'else');
        if (!otherwise) break;
        group.push({
          node: n,
          test:
            otherwise.name === 'else' ? undefined : otherwise.exp?.loc.source,
        });
        index = i++;
        if (otherwise.name === 'else') break;
      }
      for (const entry of group) {
        const known =
          entry.test === undefined ? true : expressionValue(entry.test, env);
        if (known === UNKNOWN) {
          out.push(...unresolved(ctx, at(entry.node), 'Dynamic v-if'));
          break;
        }
        if (known) {
          out.push(...visit(entry.node, env));
          break;
        }
      }
    }
    return out;
  }
  function visit(
    node: TemplateChildNode,
    env: TemplateScope,
    repeated = false,
  ): WebNode[] {
    const source = at(node);
    if (node.type === NodeTypes.TEXT)
      return textValue(ctx, source, node.content);
    if (node.type === NodeTypes.INTERPOLATION)
      return textValue(
        ctx,
        source,
        expressionValue(node.content.loc.source, env),
      );
    if (node.type !== NodeTypes.ELEMENT) return [];
    const loop = directive(node, 'for')?.forParseResult;
    if (!repeated && directive(node, 'for')) {
      const values = expressionValue(loop?.source.loc.source, env);
      const item = loop?.value?.loc.source;
      if (
        !Array.isArray(values) ||
        !item ||
        !/^[$\w]+$/.test(item) ||
        !reserve(values.length)
      ) {
        return unresolved(ctx, source, 'Dynamic v-for');
      }
      return values.flatMap((v, i) => {
        const local = new Map(env).set(item, v);
        if (loop?.key) local.set(loop.key.loc.source, i);
        return visit(node, local, true);
      });
    }
    if (['RouterView', 'NuxtPage'].includes(pascal(node.tag))) return ctx.slots;
    if (pascal(node.tag) === 'NuxtLayout') return siblings(node.children, env);
    if (node.tag === 'slot') {
      if (node.props.length)
        return unresolved(ctx, source, 'Named or scoped Vue slot');
      return ctx.slots.length ? ctx.slots : siblings(node.children, env);
    }
    if (directive(node, 'slot'))
      return unresolved(ctx, source, 'Named or scoped Vue slot');
    if (node.tag === 'template') return siblings(node.children, env);
    if (['script', 'style'].includes(node.tag)) return [];
    if (directive(node, 'html'))
      return unresolved(ctx, source, 'Dynamic v-html');
    const props: Record<string, StaticValue> = Object.create(null);
    for (const prop of node.props) {
      if (prop.type === NodeTypes.ATTRIBUTE) {
        props[prop.name] = prop.value?.content ?? '';
        continue;
      }
      if (['if', 'else-if', 'else', 'for', 'on', 'text'].includes(prop.name))
        continue;
      const key =
        prop.arg?.type === NodeTypes.SIMPLE_EXPRESSION && prop.arg.isStatic
          ? prop.arg.content
          : undefined;
      const v = expressionValue(prop.exp?.loc.source ?? key, env);
      if (prop.name === 'show' && v !== UNKNOWN) {
        if (!v) props.style = String(props.style ?? '') + ';display:none';
      } else if (prop.name === 'bind' && !prop.arg && isRecord(v))
        Object.assign(props, v);
      else if (
        prop.name === 'bind' &&
        key &&
        v !== UNKNOWN &&
        v !== undefined
      ) {
        if (key === 'class' && props.class)
          props.class = classNames(props.class) + ' ' + classNames(v);
        else props[key] = v;
      } else
        ctx.issue(
          at(prop),
          'Dynamic Vue attribute: ' + (prop.rawName ?? prop.name),
        );
    }
    const text = directive(node, 'text');
    const children = text
      ? textValue(ctx, at(text), expressionValue(text.exp?.loc.source, env))
      : siblings(node.children, env);
    if (node.tagType === ElementTypes.COMPONENT) {
      const target =
        imports.get(node.tag) ??
        imports.get(pascal(node.tag)) ??
        auto.get(pascal(node.tag));
      if (target) {
        const data = Object.fromEntries(
          Object.entries(props).map(([k, v]) => [
            k.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase()),
            v,
          ]),
        );
        return markVueChild(
          ctx.render(target.specifier, target.name, data, children, source),
          id,
        );
      }
      if (['NuxtLink', 'RouterLink'].includes(pascal(node.tag))) {
        if (typeof props.to === 'string') props.href = props.to;
        return [
          {
            tag: 'a',
            attrs: markScoped(elementAttributes(props), id),
            children,
            source,
          },
        ];
      }
      return unresolved(
        ctx,
        source,
        'Unresolved Vue component: ' + node.tag,
        children,
      );
    }
    return [
      {
        tag: node.tag,
        attrs: markScoped(elementAttributes(props), id),
        children,
        source,
      },
    ];
  }
  return siblings(roots, scope);
}
