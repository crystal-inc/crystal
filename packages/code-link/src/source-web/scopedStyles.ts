import { generate, parse, walk, type CssNode, type Selector } from 'css-tree';
import type { SourceRef, WebNode, WebReadContext } from './model';

type Dialect = 'vue' | 'svelte' | 'angular';

// Encoding uppercase and punctuation separately keeps attribute names unique under HTML case folding.
export function scopeId(file: string, component = '') {
  return (
    'c' +
    (file + ':' + component).replace(
      /[^a-z0-9]/gu,
      (char) => '-' + char.codePointAt(0)!.toString(16) + '-',
    )
  );
}
const marker = (id: string) => 'data-crystal-s-' + id;
export const hostMarker = (id: string) => 'data-crystal-h-' + id;

export function markScoped(
  attrs: Record<string, string>,
  id?: string,
): Record<string, string> {
  if (id) attrs[marker(id)] = '';
  return attrs;
}

/** Vue gives a single child component's root the parent's scope as well as its own. */
export function markVueChild(nodes: WebNode[], id?: string): WebNode[] {
  const roots = nodes.filter((n) => n.tag !== '#text' || n.text?.trim());
  if (id && roots.length === 1 && roots[0]!.tag !== '#text')
    markScoped((roots[0]!.attrs ??= {}), id);
  return nodes;
}

function selectorArgument(node: CssNode): string | undefined {
  if (
    node.type !== 'PseudoClassSelector' &&
    node.type !== 'PseudoElementSelector'
  )
    return;
  const inner = node.children
    ?.toArray()
    .map((n) => generate(n))
    .join('');
  if (!inner) return;
  const parsed = parse(inner, { context: 'selectorList' });
  if (parsed.type === 'SelectorList' && parsed.children.size === 1)
    return inner;
}

/** Vue scopes the rightmost local compound. Svelte scopes every local compound, adding specificity once. */
function scopedSelector(
  selector: Selector,
  attr: string,
  dialect: 'vue' | 'svelte',
): string | undefined {
  const segments: {
    parts: string[];
    after: string;
    local: boolean;
    pseudo: number;
    deep: string;
  }[] = [];
  const compound = () => ({
    parts: [] as string[],
    after: '',
    local: false,
    pseudo: -1,
    deep: '',
  });
  let part = compound(),
    pastDeep = false;
  for (const node of selector.children) {
    if (node.type === 'Combinator') {
      part.after = node.name;
      segments.push(part);
      part = compound();
      continue;
    }
    const text = generate(node);
    if (
      node.type === 'PseudoClassSelector' ||
      node.type === 'PseudoElementSelector'
    ) {
      if (node.name === 'global') {
        const inner = selectorArgument(node);
        if (!inner) return;
        part.parts.push(inner);
        continue;
      }
      if (
        dialect === 'vue' &&
        (node.name === 'deep' || node.name === 'v-deep')
      ) {
        const inner = selectorArgument(node);
        if (!inner || pastDeep) return;
        part.deep = ' ' + inner;
        pastDeep = true;
        continue;
      }
      if (/:(?:v-)?(?:slotted|deep|global)\b|::ng-deep/.test(text)) return;
      if (part.pseudo < 0) part.pseudo = part.parts.length;
    }
    if (!pastDeep) part.local = true;
    part.parts.push(text);
  }
  segments.push(part);
  if (pastDeep && !segments.some((s) => s.local)) segments[0]!.local = true;
  const last = segments.reduce((last, s, i) => (s.local ? i : last), -1);
  let scoped = 0;
  return segments
    .map((s, i) => {
      if (s.local && (dialect === 'svelte' || i === last)) {
        const value =
          scoped++ === 0 ? '[' + attr + ']' : ':where([' + attr + '])';
        s.parts.splice(s.pseudo >= 0 ? s.pseudo : s.parts.length, 0, value);
      }
      return s.parts.join('') + s.deep + s.after;
    })
    .join('');
}

/** The input can be Angular's official encapsulateStyle result. */
export function emitScopedStyle(
  ctx: WebReadContext,
  css: string,
  at: SourceRef,
  id: string,
  dialect: Dialect,
) {
  if (!css.trim()) return;
  try {
    const sheet = parse(css);
    const names = new Map<string, string>();
    walk(sheet, {
      visit: 'Atrule',
      enter(rule) {
        if (rule.name.toLowerCase() === 'import') {
          ctx.issue(at, 'Scoped CSS @import requires an expanded stylesheet');
        }
        if (
          dialect === 'angular' ||
          !/^(?:-webkit-)?keyframes$/i.test(rule.name) ||
          rule.prelude?.type !== 'AtrulePrelude'
        )
          return;
        const token = rule.prelude.children.first;
        if (token?.type === 'Identifier') {
          if (dialect === 'svelte' && token.name.startsWith('-global-'))
            token.name = token.name.slice(8);
          else {
            const renamed = token.name + '-' + id;
            names.set(token.name, renamed);
            token.name = renamed;
          }
        }
      },
    });
    walk(sheet, function (node, item, list) {
      if (node.type === 'Atrule' && node.name.toLowerCase() === 'import') {
        list.remove(item);
        return this.skip;
      }
      if (node.type === 'Rule') {
        if (this.atrule && /keyframes$/i.test(this.atrule.name))
          return this.skip;
        if (node.prelude.type !== 'SelectorList') {
          list.remove(item);
          ctx.issue(at, 'Unsupported scoped CSS rule');
          return this.skip;
        }
        if (dialect !== 'angular') {
          const selectors: string[] = [];
          for (const selector of node.prelude.children) {
            const out =
              selector.type === 'Selector'
                ? scopedSelector(selector, marker(id), dialect)
                : undefined;
            if (out) selectors.push(out);
            else
              ctx.issue(
                at,
                'Unsupported scoped CSS selector: ' + generate(selector),
              );
          }
          if (!selectors.length) {
            list.remove(item);
            return this.skip;
          }
          node.prelude = parse(selectors.join(','), {
            context: 'selectorList',
          }) as typeof node.prelude;
        }
      }
      if (dialect === 'angular' && node.type === 'AttributeSelector') {
        if (node.name.name === '_ngcontent-' + id) node.name.name = marker(id);
        else if (node.name.name === '_nghost-' + id)
          node.name.name = hostMarker(id);
      }
      if (
        node.type === 'Declaration' &&
        /^(?:-webkit-)?animation(?:-name)?$/.test(node.property) &&
        names.size
      ) {
        walk(node.value, {
          visit: 'Identifier',
          enter(token) {
            token.name = names.get(token.name) ?? token.name;
          },
        });
      }
    });
    ctx.stylesheet(generate(sheet), at.file, id);
  } catch {
    ctx.issue(at, 'Unable to read scoped ' + dialect + ' CSS');
  }
}
