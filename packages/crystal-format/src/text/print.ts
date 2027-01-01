import {
  createAgentReferenceView,
  type AgentReferenceView,
} from './agentReferenceView';
import { ATTR_BY_NAME, ATTR_SPECS } from '../model/attrs';
import { childrenOf, documentPrograms, parentKey } from '../model/document';
import { tagForNode } from '../model/tags';
import type { CrystalDocument, CrystalNode, CrystalPage } from '../model/types';
import {
  agentTypographyAttrs,
  liftTextTypography,
  printRichText,
} from './richText';
import { TEXT_LITERAL_ATTRS } from './agentDialect/typography';
import {
  paragraphSpacingBound,
  TEXT_PARAGRAPH_SPACING_ATTR,
  textParagraphSpacing,
} from './agentDialect/paragraphSpacing';
import { compactInlineReferences } from './inlineReferences';
import { printPrograms } from './programsSection';
import { printThemes, printTokenSets } from './tokensSection';
import { inertJson, printAttrValue, type TextDialect } from './values';
import { printAgentAttrs } from './agentDialect/agentAttrs';
import { AGENT_STROKE_ATTRS } from './agentDialect/paints/strokes';
import { wrappedCrossAxis, type SizeAxis } from './agentDialect/geometry';
import {
  printDefaultVariant,
  printInstanceAttrs,
  type ComponentLookup,
  type InstanceAttr,
} from './agentDialect/components';
import { showPropertyOverrides } from './agentDialect/propertyOverrides';

// Only the window builder opts into reuse. Its reference view always comes
// from this exact source and its elision/dialect are fixed for the table.
export const windowTags = Symbol('windowTags');
export type WindowTags = { bytes: number; values: Map<string, string> };
export interface PrintOptions {
  readonly [windowTags]?: WindowTags;
  /** @internal Shared by the window budget calculation and its final render. */
  readonly agentReferences?: AgentReferenceView;
  /** Short agent view; parse with sourceDocuments to retain hidden identities and fallback values. */
  readonly inlineReferences?: boolean;
  /**
   * Spell node values in the agent dialect (`text/agentDialect/`): `'…'` strings,
   * `fill="none"` / `stroke="none"`, and attributes equal to their `AGENT_DEFAULTS` left out.
   * Only `parse` with `dialect: 'agent'` reads it back; a file and every shipped reader get
   * the canonical v1 text, which leaving this unset prints byte for byte.
   */
  readonly agentSyntax?: 'css';
  /** Print this node collapsed: attributes with a `collapsedSummary` print their summary, and a container prints as a self-closing tag followed by a "n children" JSX comment instead of its subtree. */
  readonly collapse?: (node: CrystalNode) => boolean;
  /** Restrict to these pages, printed in the given order (default: all, in document order). */
  readonly pageIds?: readonly string[];
  /** Leave out the `<Tokens>` and `<Themes>` sections (a reader that already holds them). */
  readonly omitTokens?: boolean;
  /**
   * Print only these program definitions (in document order; an id the document does
   * not hold is skipped). Default: every program, the full text a file round-trips.
   */
  readonly programIds?: readonly string[];
}

const ATTR_ORDER: ReadonlyMap<string, number> = new Map([
  ...ATTR_SPECS.map((spec, index) => [spec.attr, index] as const),
  // The agent dialect's own stroke attributes print beside the stroke they shape.
  ...AGENT_STROKE_ATTRS.map(
    (attr, index) =>
      [
        attr,
        ATTR_SPECS.findIndex((spec) => spec.attr === 'strokeAlign') +
          (index + 1) / (AGENT_STROKE_ATTRS.length + 1),
      ] as const,
  ),
]);

function orderedAttrKeys(node: CrystalNode): string[] {
  const keys = Object.keys(node.attrs).filter((key) => key !== 'name');
  const known = keys
    .filter((key) => ATTR_ORDER.has(key))
    .sort((a, b) => ATTR_ORDER.get(a)! - ATTR_ORDER.get(b)!);
  const unknown = keys.filter((key) => !ATTR_ORDER.has(key)).sort();
  return [...known, ...unknown];
}

/**
 * `<Tag id="…" name="…" x={…} …`: no closing `>`; attribute order is `ATTR_SPECS` order.
 * `collapsed`: an attribute with a `collapsedSummary` prints its summary in the same position.
 */
export function printOpenTag(
  node: CrystalNode,
  options: {
    readonly collapsed?: boolean;
    readonly inlineReferences?: boolean;
    readonly agentSyntax?: 'css';
    /**
     * The agent syntax only: whether the node's parent has a layout (a flow child leaves
     * out `x y`, a hug / fill size prints as its keyword), and the document the node is
     * printed from (an instance's derived `ofSet`, properties and text layers, a set's
     * derived default variant). Without them those print as v1.
     */
    readonly parentLayout?: boolean;
    /** The axis the parent's wrapped layout gives no Fill (`wrappedCrossAxis`). */
    readonly parentCrossAxis?: SizeAxis;
    readonly components?: ComponentLookup;
  } = {},
): string {
  // The tag is decided by the stored markers, before any spelling changes the attributes.
  const tag = tagForNode(node);
  if (options.inlineReferences)
    node = { ...node, attrs: compactInlineReferences(node.attrs) };
  const dialect = dialectOf(options);
  let extra: readonly InstanceAttr[] = [];
  if (dialect === 'agent') {
    let attrs = node.attrs;
    if (options.components) {
      if (tag === 'Instance') {
        const spelled = printInstanceAttrs(
          // Only the agent view is read back against the instance it came from.
          options.inlineReferences ? showPropertyOverrides(attrs) : attrs,
          options.components,
        );
        attrs = spelled.attrs;
        extra = spelled.extra;
      } else if (tag === 'ComponentSet')
        attrs = printDefaultVariant(node, attrs, options.components);
    }
    attrs = printAgentAttrs(node.type, attrs, {
      id: node.id,
      inlineReferences: options.inlineReferences === true,
      tag,
      parentLayout: options.parentLayout === true,
      ...(options.parentCrossAxis
        ? { parentCrossAxis: options.parentCrossAxis }
        : {}),
    });
    node = { ...node, attrs };
  }
  const parts = [`<${tag} id=${printAttrValue(node.id, dialect)}`];
  if (node.attrs.name !== undefined)
    parts.push(`name=${printAttrValue(node.attrs.name, dialect)}`);
  for (const key of orderedAttrKeys(node)) {
    const spec = ATTR_BY_NAME.get(key);
    const summary = options.collapsed ? spec?.collapsedSummary : undefined;
    if (summary) {
      parts.push(
        `${summary.attr}=${printAttrValue(summary.summarize(node.attrs[key]!), dialect)}`,
      );
      continue;
    }
    const value = printAttrValue(node.attrs[key]!, dialect);
    parts.push(`${key}=${spec?.printInert ? inertJson(value) : value}`);
  }
  // An instance's properties and text layers, in the order parsing applies them.
  for (const [key, value] of extra)
    parts.push(`${key}=${printAttrValue(value, dialect)}`);
  return parts.join(' ');
}

/** The printed document as a `ComponentLookup`. */
export function documentComponents(doc: CrystalDocument): ComponentLookup {
  return {
    node: (id) => doc.nodes.get(id),
    children: (node) =>
      childrenOf(doc, parentKey(node.pageId, node.id)).flatMap((id) => {
        const child = doc.nodes.get(id);
        return child ? [child] : [];
      }),
  };
}

function dialectOf(options: { readonly agentSyntax?: 'css' }): TextDialect {
  return options.agentSyntax === undefined ? 'v1' : 'agent';
}

function withAgentReferences<T>(
  doc: CrystalDocument,
  options: PrintOptions,
  render: (options: PrintOptions) => T,
): T {
  if (!options.inlineReferences || options.agentReferences)
    return render(options);
  const view = createAgentReferenceView(doc);
  try {
    return render({ ...options, agentReferences: view });
  } finally {
    view.dispose();
  }
}

/** One node's subtree at `indent`. Exported for the window builder and the projection cache. */
export function printSubtree(
  doc: CrystalDocument,
  id: string,
  indent: string,
  options: PrintOptions = {},
): string {
  return withAgentReferences(doc, options, (prepared) =>
    printSubtreeWithReferences(doc, id, indent, prepared),
  );
}

/** Exact while the subtree fits. A value above the budget suffices to reject it. */
export function printedSubtreeLength(
  doc: CrystalDocument,
  id: string,
  indent: string,
  options: PrintOptions,
  budget: number,
): number {
  return withAgentReferences(
    doc,
    options,
    (prepared) =>
      printSubtreeWithReferences(doc, id, indent, prepared, budget).length,
  );
}

function printSubtreeWithReferences(
  doc: CrystalDocument,
  id: string,
  indent: string,
  options: PrintOptions,
  budget = Infinity,
): string {
  type Entry = { id: string; indent: string } | { closing: string };
  const stack: Entry[] = [{ id, indent }];
  const components =
    options.agentSyntax === undefined ? undefined : documentComponents(doc);
  let out = '';
  while (stack.length) {
    if (out.length > budget) break;
    const entry = stack.pop()!;
    if ('closing' in entry) {
      out += entry.closing;
      continue;
    }
    const original = doc.nodes.get(entry.id);
    if (!original) continue;
    const cache = options[windowTags];
    const collapsed = options.collapse?.(original) === true;
    const cacheKey = (collapsed ? '-' : '+') + entry.id;
    const cached = cache?.values.get(cacheKey);
    if (cached !== undefined) {
      out += entry.indent + cached;
      continue;
    }
    let node = options.inlineReferences
      ? (options.agentReferences?.node(original) ?? original)
      : original;
    if (options.agentSyntax !== undefined) node = withLiftedTypography(node);
    const paragraphSpacing =
      options.agentSyntax === undefined ? null : textSpacingOf(node);
    if (paragraphSpacing !== null)
      node = {
        ...node,
        attrs: {
          ...node.attrs,
          [TEXT_PARAGRAPH_SPACING_ATTR]: paragraphSpacing,
        },
      };
    const parent =
      original.parentId === null ? undefined : doc.nodes.get(original.parentId);
    const open = `${entry.indent}${printOpenTag(node, {
      collapsed,
      inlineReferences: options.inlineReferences,
      agentSyntax: options.agentSyntax,
      ...(options.agentSyntax === undefined
        ? {}
        : {
            parentLayout: parent?.attrs.layout !== undefined,
            parentCrossAxis: wrappedCrossAxis(parent?.attrs),
            components,
          }),
    })}`;
    const tag = tagForNode(node);
    if (node.type === 'text') {
      out += `${open}>${node.text ? printRichText(node.text, dialectOf(options), paragraphSpacing ?? 0) : ''}</${tag}>\n`;
      continue;
    }
    const children = childrenOf(doc, parentKey(node.pageId, node.id));
    if (!children.length || collapsed) {
      const line =
        collapsed && children.length
          ? `${open} />{/* ${children.length} children */}\n`
          : `${open} />\n`;
      out += line;
      if (cache && cache.bytes + line.length <= 1_000_000) {
        cache.bytes += line.length;
        cache.values.set(cacheKey, line.slice(entry.indent.length));
      }
      continue;
    }
    out += `${open}>\n`;
    stack.push({ closing: `${entry.indent}</${tag}>\n` });
    const childIndent = `${entry.indent}  `;
    for (let i = children.length - 1; i >= 0; i--)
      stack.push({ id: children[i]!, indent: childIndent });
  }
  return out;
}

/**
 * The agent syntax's Text: typography common to all its runs stated on the Text (see
 * `liftTextTypography`), unless its typography is bound to Tokens: a property overriding its
 * Text style prints beside the style through the agent reference view instead.
 */
function withLiftedTypography(node: CrystalNode): CrystalNode {
  if (node.type !== 'text' || !node.text) return node;
  const bind = node.attrs.bind;
  if (
    node.attrs.typography !== undefined ||
    TEXT_LITERAL_ATTRS.some((attr) => node.attrs[attr] !== undefined) ||
    (bind !== null &&
      typeof bind === 'object' &&
      !Array.isArray(bind) &&
      Object.keys(bind).some((key) => key.startsWith('text:')))
  )
    return node;
  const lifted = liftTextTypography(node.text);
  if (Object.keys(lifted.attrs).length === 0) return node;
  return {
    ...node,
    attrs: { ...node.attrs, ...agentTypographyAttrs(lifted.attrs) },
    text: lifted.doc,
  };
}

/**
 * The agent syntax's Text: the paragraph spacing it states once for all its paragraphs
 * (`agentDialect/paragraphSpacing.ts`), or `null` when it states none.
 */
function textSpacingOf(node: CrystalNode): number | null {
  if (node.type !== 'text' || !node.text || paragraphSpacingBound(node.attrs))
    return null;
  return textParagraphSpacing(node.text);
}

/** `pageIds`' own order, deduplicated, skipping any id absent from `pages`. */
function pagesInOrder(
  pages: CrystalDocument['pages'],
  pageIds: readonly string[],
): CrystalPage[] {
  const byId = new Map(pages.map((page) => [page.id, page]));
  const seen = new Set<string>();
  const ordered: CrystalPage[] = [];
  for (const id of pageIds) {
    const page = byId.get(id);
    if (page && !seen.has(id)) {
      seen.add(id);
      ordered.push(page);
    }
  }
  return ordered;
}

export function print(
  doc: CrystalDocument,
  options: PrintOptions = {},
): string {
  return withAgentReferences(doc, options, (prepared) =>
    printWithReferences(doc, prepared),
  );
}

/**
 * A page's opening tag (without its `>`) and its closing line. The agent view
 * (`inlineReferences`) shows the document's library page as `<Components id>`: the
 * component sets instances draw from, with no page around them, since nobody works
 * on that page. Files keep `<Page role="library">`.
 */
export function pageWrapper(
  page: CrystalPage,
  options: Pick<PrintOptions, 'inlineReferences' | 'agentSyntax'>,
): { head: string; close: string } {
  const dialect = dialectOf(options);
  if (options.inlineReferences && page.role === 'library')
    return {
      head: `  <Components id=${printAttrValue(page.id, dialect)}`,
      close: '  </Components>\n',
    };
  const role = page.role ? ` role=${printAttrValue(page.role, dialect)}` : '';
  return {
    head: `  <Page id=${printAttrValue(page.id, dialect)} name=${printAttrValue(page.name, dialect)}${role}`,
    close: '  </Page>\n',
  };
}

function printWithReferences(
  doc: CrystalDocument,
  options: PrintOptions,
): string {
  let out = `<Crystal version="1" baseFontSize=${printAttrValue(doc.baseFontSize)}>\n`;
  if (!options.omitTokens) {
    out += printTokenSets(doc.tokenSets, '  ', dialectOf(options));
    out += printThemes(doc.themeGroups, '  ');
  }
  const programIds =
    options.programIds === undefined ? null : new Set(options.programIds);
  out += printPrograms(
    [...documentPrograms(doc).values()].filter(
      (def) => programIds === null || programIds.has(def.id),
    ),
    '  ',
  );
  const pages = options.pageIds
    ? pagesInOrder(doc.pages, options.pageIds)
    : doc.pages;
  for (const page of pages) {
    const { head, close } = pageWrapper(page, options);
    const roots = childrenOf(doc, parentKey(page.id, null));
    if (roots.length === 0) {
      out += `${head} />\n`;
      continue;
    }
    out += `${head}>\n`;
    for (const root of roots)
      out += printSubtreeWithReferences(doc, root, '    ', options);
    out += close;
  }
  out += '</Crystal>\n';
  return out;
}
