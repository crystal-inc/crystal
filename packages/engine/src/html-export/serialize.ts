import type { BaseNode } from '../nodes/types';
import type { SceneGraphLike } from '../scene/SceneGraphLike';
import {
  resolveEffectiveInstanceBody,
  resolveInstanceAppearanceWrapper,
} from '../scene/instanceAppearance';
import { resolveInstanceTreeWithWalkControl } from '../scene/resolvedInstanceTree';
import {
  concatAffine,
  invertAffine,
  mapAffinePoint,
  nodeLocalAffine,
  nodeWorldAffine,
  translateAffine,
  IDENTITY_AFFINE,
  type Affine2D,
} from '../geometry/affine';
import { createIdGen } from '../svg-export/context';
import { getExportConfig } from '../nodes/typeConfig/accessors';
import { HtmlExportLimitError } from './limits';
import { orderHtmlRoots } from './paintOrder';
import {
  autoLayoutPaintOrder,
  getAutoLayoutStacking,
} from '../layout/stacking';
import { emitHtmlText } from './emitText';
import {
  captureResponsiveNode,
  type ResponsiveDocument,
  type ResponsiveNode,
  type ResponsiveItem,
} from './responsiveModel';
import { emitHtmlPaint, innerShadowMarkup } from './emitPaint';
import { lookRules } from './emitLook';
import {
  createBehaviorCollector,
  serializeBehaviorManifest,
  BEHAVIOR_OWNER_ATTRIBUTE,
} from './emitBehavior';
import {
  assembleHtmlDocument,
  type HtmlDocumentParts,
  type HtmlPageParts,
} from './document';
import {
  cssString,
  escapeHtml,
  inlineImage,
  matrixCss,
  number,
} from './format';
import type { TwinBehaviorEntry } from './twin/types';
import type { ExportError } from '../export';
import type {
  HtmlExportWarning,
  HtmlFontTuple,
  HtmlSerializationResult,
  SerializeHtmlOptions,
} from './types';

interface Occurrence {
  readonly key: string;
  readonly node: BaseNode;
  readonly transform: Affine2D;
  readonly wrapper?: BaseNode;
  readonly initialVariantId?: string;
  readonly mutedBehavior?: boolean;
  readonly variant?: { readonly id: string; readonly hidden: boolean };
  /**
   * The node whose behavior this occurrence runs when it is not `node`'s own:
   * the active variant of an instance occurrence that carries no behavior of
   * its own and so inherits the variant's.
   */
  readonly behaviorOwner?: BaseNode;
  children(): readonly Occurrence[];
}

export type HtmlDocumentBuild =
  | {
      readonly ok: true;
      readonly parts: HtmlDocumentParts;
      readonly viewport: { readonly width: number; readonly height: number };
      /** Every admitted behavior entry, disabled ones included; empty when behavior is off. */
      readonly entries: readonly TwinBehaviorEntry[];
      readonly warnings: readonly HtmlExportWarning[];
    }
  | {
      readonly ok: false;
      readonly error: ExportError;
      readonly warnings: readonly HtmlExportWarning[];
    };

/** Pure local snapshot export. No DOM, renderer, network or document writes. */
export function serializeNodesToHtml(
  graph: SceneGraphLike,
  rootIds: readonly string[],
  options: SerializeHtmlOptions = {},
): HtmlSerializationResult {
  const build = buildHtmlDocument(graph, rootIds, options);
  return build.ok
    ? {
        ok: true,
        html: assembleHtmlDocument(build.parts),
        viewport: build.viewport,
        warnings: build.warnings,
      }
    : { ok: false, html: '', error: build.error, warnings: build.warnings };
}

/**
 * Build every piece of the exported document without assembling it. The
 * assembled document's encoded size is charged exactly against `maxBytes`.
 */
export function buildHtmlDocument(
  graph: SceneGraphLike,
  rootIds: readonly string[],
  options: SerializeHtmlOptions = {},
): HtmlDocumentBuild {
  const warnings: HtmlExportWarning[] = [];
  const responsive = options.layout === 'responsive';
  const maxBytes = options.maxBytes ?? 32 * 1024 * 1024;
  const maxNodes = options.maxNodes ?? 100_000;
  const encoder = new TextEncoder();
  let bytes = 0,
    work = 0,
    nodes = 0;
  const fontCss: string[] = [],
    lookCss: string[] = [],
    behaviorCss: string[] = [],
    manifestTokens: string[] = [];
  const behaviorOptions = options.behavior ?? { host: 'standalone' };
  const behaviorOn = behaviorOptions.enabled !== false;
  const append = (value: string, target: string[]): void => {
    bytes += encoder.encode(value).byteLength;
    if (bytes > maxBytes) throw new HtmlExportLimitError('bytes');
    target.push(value);
  };
  const charge = (units: number): void => {
    work += units;
    if (work > maxNodes * 16 + 16) throw new HtmlExportLimitError('scene');
  };
  const warn = (nodeId: string, code: string, detail: string): void => {
    warnings.push({ nodeId, code, detail });
  };
  const behavior = createBehaviorCollector(warn);
  const usedFonts = new Set<string>();
  const imageUrls = new Map<string, string | null>();
  const image = (nodeId: string, source: string): string | null => {
    if (!imageUrls.has(source)) {
      const resolved = inlineImage(source)
        ? source
        : options.resources?.image?.(source);
      imageUrls.set(
        source,
        resolved && inlineImage(resolved) ? resolved : null,
      );
    }
    const url = imageUrls.get(source) ?? null;
    if (!url)
      warn(
        nodeId,
        'image-unavailable',
        `Image ${source.slice(0, 100)} is unavailable locally`,
      );
    return url;
  };
  const programFill = (nodeId: string, fillIndex: number): string | null => {
    const url = options.resources?.programFill?.(nodeId, fillIndex) ?? null;
    return url && inlineImage(url) ? url : null;
  };
  const useFont = (nodeId: string, tuple: HtmlFontTuple): void => {
    const key = JSON.stringify(tuple);
    if (usedFonts.has(key)) return;
    usedFonts.add(key);
    const sources = options.resources?.font?.(tuple) ?? [];
    const valid = sources.filter((source) =>
      /^data:(?:font\/[a-z\d.+-]+|application\/(?:octet-stream|x-font-ttf|font-woff));base64,[a-z\d+/=]+$/i.test(
        source.dataUrl,
      ),
    );
    if (!valid.length) {
      warn(
        nodeId,
        'font-unavailable',
        `Font ${tuple.family} ${tuple.weight}${tuple.italic ? ' italic' : ''} uses a browser fallback`,
      );
      return;
    }
    for (const source of valid) {
      const range =
        source.unicodeRange &&
        /^U\+[a-f\d?]+(?:-[a-f\d]+)?(?:\s*,\s*U\+[a-f\d?]+(?:-[a-f\d]+)?)*$/i.test(
          source.unicodeRange,
        )
          ? `unicode-range:${source.unicodeRange};`
          : '';
      append(
        `@font-face{font-family:${cssString(tuple.family)};font-weight:${number(tuple.weight)};font-style:${tuple.italic ? 'italic' : 'normal'};src:url(${cssString(source.dataUrl)});${range}}`,
        fontCss,
      );
    }
  };
  try {
    if (
      !Number.isFinite(maxNodes) ||
      maxNodes < 0 ||
      !Number.isFinite(maxBytes) ||
      maxBytes < 0
    )
      throw new Error('Invalid HTML export limits');
    const selected = new Set(rootIds);
    if (!selected.size) throw new Error('No nodes selected for HTML export');
    const roots: BaseNode[] = [];
    for (const id of selected) {
      charge(1);
      const node = graph.getNode(id);
      if (!node) throw new Error(`HTML export node ${id} was not found`);
      if (node.type === 'slice')
        throw new Error(
          'Slice region HTML export is unavailable; select a frame instead',
        );
      const ancestors = new Set<string>([id]);
      let parent = node.parentId,
        nested = false;
      while (parent !== null) {
        charge(1);
        if (ancestors.has(parent))
          throw new Error('HTML export scene contains a cycle');
        ancestors.add(parent);
        if (selected.has(parent)) nested = true;
        const parentNode = graph.getNode(parent);
        if (!parentNode)
          throw new Error(`HTML export parent ${parent} was not found`);
        parent = parentNode.parentId;
      }
      if (!nested) roots.push(node);
    }
    if (roots.length > 1) orderHtmlRoots(graph, roots, charge);
    /**
     * The additional standalone pages, in the given order: only for a
     * standalone document with behavior and one selected root. Each must be
     * an existing node-subtree frame that is not selected, not an ancestor of
     * the selection, and not nested in another page root; anything else warns
     * `behavior-root-unavailable` and is skipped.
     */
    const standalonePageRoots = (pageOf: readonly BaseNode[]): BaseNode[] => {
      const requested = behaviorOptions.additionalRoots ?? [];
      if (!behaviorOn || behaviorOptions.host !== 'standalone') return [];
      if (requested.length === 0) return [];
      const unavailable = (nodeId: string, detail: string): void =>
        warn(nodeId, 'behavior-root-unavailable', detail);
      if (pageOf.length !== 1) {
        unavailable(
          pageOf[0]!.id,
          'Additional pages need exactly one selected root and were ignored',
        );
        return [];
      }
      const ancestorsOf = (id: string): string[] => {
        const out: string[] = [];
        const seen = new Set<string>([id]);
        let parent = graph.getNode(id)?.parentId ?? null;
        while (parent !== null && !seen.has(parent)) {
          charge(1);
          seen.add(parent);
          out.push(parent);
          parent = graph.getNode(parent)?.parentId ?? null;
        }
        return out;
      };
      const selectionAncestors = new Set(ancestorsOf(pageOf[0]!.id));
      const candidates: BaseNode[] = [];
      const seen = new Set<string>();
      for (const id of requested) {
        charge(1);
        if (seen.has(id)) continue;
        seen.add(id);
        const node = graph.getNode(id);
        if (!node) unavailable(id, `Page ${id} was not found`);
        else if (getExportConfig(node).framing !== 'node-subtree')
          unavailable(id, `Page ${id} frames a region, not a node subtree`);
        else if (selected.has(id))
          unavailable(id, `Page ${id} is already a selected root`);
        else if (selectionAncestors.has(id))
          unavailable(id, `Page ${id} contains the selected root`);
        else candidates.push(node);
      }
      const pageIds = new Set([...selected, ...candidates.map((n) => n.id)]);
      return candidates.filter((node) => {
        const nested = ancestorsOf(node.id).some((id) => pageIds.has(id));
        if (nested)
          unavailable(node.id, `Page ${node.id} is inside another page root`);
        return !nested;
      });
    };
    let width = 0,
      height = 0,
      minX = 0,
      minY = 0;
    const rootMatrices = new Map<string, Affine2D>();
    if (roots.length === 1) {
      const root = roots[0]!;
      width = root.components.transform.width;
      height = root.components.transform.height;
      rootMatrices.set(root.id, IDENTITY_AFFINE);
    } else {
      let maxX = -Infinity,
        maxY = -Infinity;
      minX = Infinity;
      minY = Infinity;
      for (const root of roots) {
        const matrix = nodeWorldAffine(graph, root.id);
        rootMatrices.set(root.id, matrix);
        const t = root.components.transform;
        for (const point of [
          { x: 0, y: 0 },
          { x: t.width, y: 0 },
          { x: t.width, y: t.height },
          { x: 0, y: t.height },
        ]) {
          const p = mapAffinePoint(matrix, point);
          minX = Math.min(minX, p.x);
          minY = Math.min(minY, p.y);
          maxX = Math.max(maxX, p.x);
          maxY = Math.max(maxY, p.y);
        }
      }
      width = maxX - minX;
      height = maxY - minY;
    }
    let hasInteractiveVariants = false;
    const physical = (
      node: BaseNode,
      transform = nodeLocalAffine(node),
    ): Occurrence => {
      if (node.components.instance && node.components.appearance.visible) {
        const scene = options.scene;
        const resolveVariant = (variantId?: string) =>
          scene
            ? resolveInstanceTreeWithWalkControl(
                {
                  graph,
                  pageId: scene.pageId,
                  components: scene.components,
                  instanceId: node.id,
                  ...(variantId === undefined
                    ? {}
                    : { projection: { rootVariantId: variantId } }),
                },
                {
                  visit: () => charge(1),
                  preflight: (pending) => {
                    if (pending > maxNodes * 16 + 16 - work)
                      throw new HtmlExportLimitError('scene');
                  },
                  allocate: charge,
                  cycle: () => {
                    throw new Error(
                      'HTML export component tree contains a cycle',
                    );
                  },
                },
              )
            : undefined;
        const tree = resolveVariant();
        const interactive =
          node.components.instance.interactiveVariants === true;
        const occurrenceOf = (
          tree: NonNullable<ReturnType<typeof resolveVariant>>,
          variantId?: string,
        ): Occurrence | undefined => {
          const children = new Map<number, Occurrence[]>();
          const world = new Map<number, Affine2D>([
            [tree.root.key, tree.root.worldAffine],
            ...tree.layers.map(
              (target) => [target.key, target.worldAffine] as const,
            ),
          ]);
          let root: Occurrence | undefined;
          for (const target of [tree.root, ...tree.layers]) {
            const parent =
              target.parentKey === null
                ? undefined
                : world.get(target.parentKey);
            const variant = target.activeVariant;
            const occurrence: Occurrence = {
              key: JSON.stringify(
                variantId === undefined
                  ? [node.id, target.key]
                  : [node.id, variantId, target.key],
              ),
              ...(variant &&
              target.node.components.behavior === undefined &&
              variant.components.behavior !== undefined
                ? { behaviorOwner: variant }
                : {}),
              node: resolveEffectiveInstanceBody(
                target.node,
                target.activeVariant,
              ),
              transform:
                target.parentKey === null
                  ? transform
                  : parent
                    ? concatAffine(invertAffine(parent), target.worldAffine)
                    : target.worldAffine,
              wrapper: target.activeVariant
                ? resolveInstanceAppearanceWrapper(target.node)
                : undefined,
              children: () =>
                getAutoLayoutStacking(occurrence.node) === 'first-on-top'
                  ? [...(children.get(target.key) ?? [])].reverse()
                  : (children.get(target.key) ?? []),
            };
            if (target.node.components.instance && !target.activeVariant)
              warn(
                target.node.id,
                'instance-unavailable',
                'Nested component source is unavailable',
              );
            if (target.parentKey === null) root = occurrence;
            else {
              const siblings = children.get(target.parentKey) ?? [];
              siblings.push(occurrence);
              children.set(target.parentKey, siblings);
            }
          }
          return root;
        };
        if (tree?.root.activeVariant) {
          if (!interactive) {
            const root = occurrenceOf(tree);
            if (root) return root;
          } else if (scene) {
            const source = scene.components.resolveComponentSet({
              pageId: scene.pageId,
              nodeId: node.components.instance.componentSetId,
            });
            if (source) {
              const initialId = tree.root.activeVariant.id;
              const size = tree.root.node.components.transform;
              const alternatives: Occurrence[] = [];
              const ids = source.scene.getChildIds(source.node.id);
              charge(ids.length);
              for (const id of ids) {
                const variant = scene.components.getVariant({
                  pageId: source.address.pageId,
                  componentSetId: source.address.nodeId,
                  variantId: id,
                });
                if (!variant) continue;
                const projected = id === initialId ? tree : resolveVariant(id);
                if (!projected?.root.activeVariant) continue;
                const root = occurrenceOf(projected, id);
                if (!root) continue;
                alternatives.push({
                  ...root,
                  node: {
                    ...root.node,
                    id,
                    components: {
                      ...root.node.components,
                      transform: {
                        ...root.node.components.transform,
                        x: 0,
                        y: 0,
                        width: size.width,
                        height: size.height,
                        rotation: 0,
                      },
                      // The physical instance owns its behavior and outer appearance once.
                      behavior: node.components.behavior
                        ? undefined
                        : root.node.components.behavior,
                      constraints: {
                        horizontal: 'stretch',
                        vertical: 'stretch',
                      },
                    },
                  },
                  behaviorOwner: undefined,
                  mutedBehavior: node.components.behavior !== undefined,
                  wrapper: undefined,
                  transform: IDENTITY_AFFINE,
                  variant: { id, hidden: id !== initialId },
                });
              }
              if (
                alternatives.some((entry) => entry.variant?.id === initialId)
              ) {
                hasInteractiveVariants = true;
                return {
                  key: JSON.stringify([node.id, 0]),
                  node: {
                    ...resolveInstanceAppearanceWrapper(tree.root.node),
                    components: {
                      ...resolveInstanceAppearanceWrapper(tree.root.node)
                        .components,
                      children: { clipContent: false },
                      layoutChild: node.components.layoutChild,
                      constraints: node.components.constraints,
                      behavior: node.components.behavior,
                    },
                  },
                  transform,
                  initialVariantId: initialId,
                  children: () => alternatives,
                };
              }
            }
          }
        }
        warn(
          node.id,
          'instance-unavailable',
          'Component source is unavailable',
        );
      }
      return {
        key: node.id,
        node,
        transform,
        children: () => {
          const ids = autoLayoutPaintOrder(node, graph.getChildIds(node.id));
          charge(ids.length);
          return ids.map((id) => {
            const child = graph.getNode(id);
            if (!child)
              throw new Error(`HTML export child ${id} was not found`);
            return physical(child);
          });
        },
      };
    };
    if (responsive && roots.length > 1)
      warn(
        roots[0]!.id,
        'responsive-selection-unsupported',
        'Multiple selected roots retain their captured arrangement; export one frame for viewport reflow',
      );
    const single = roots.length === 1;
    const reflows = responsive && single;
    const nextId = createIdGen();
    /**
     * Emit one page: the given root occurrences, traversed with their own
     * cycle guards and, when the page reflows, their own layout model. Fonts,
     * images, warnings, look/behavior output and the byte/work budget are the
     * document's and shared by every page.
     */
    const renderPage = (
      pageRoots: readonly Occurrence[],
      page: {
        nodeId: string;
        width: number;
        height: number;
        hidden: boolean;
      },
    ): HtmlPageParts => {
      const tokens: string[] = [];
      const responsiveNodes: ResponsiveNode[] = [];
      const responsiveItems = new Map<string, ResponsiveItem>();
      const active = new Set<string>();
      const visited = new Set<string>();
      const stack: Array<{ occurrence: Occurrence; close?: string }> = [
        ...pageRoots,
      ]
        .reverse()
        .map((occurrence) => ({ occurrence }));
      const rootKeys = pageRoots.map((occurrence) => occurrence.key);
      while (stack.length) {
        const entry = stack.pop()!;
        const occurrence = entry.occurrence;
        if (entry.close !== undefined) {
          append(entry.close, tokens);
          active.delete(occurrence.key);
          continue;
        }
        charge(1);
        if (++nodes > maxNodes) throw new HtmlExportLimitError('scene');
        if (active.has(occurrence.key) || visited.has(occurrence.key))
          throw new Error(
            'HTML export scene contains a cycle or duplicate child',
          );
        visited.add(occurrence.key);
        const node = occurrence.node;
        if (
          !node.components.appearance.visible ||
          occurrence.wrapper?.components.appearance.visible === false
        )
          continue;
        active.add(occurrence.key);
        const warnNode = (code: string, detail: string): void =>
          warn(node.id, code, detail);
        const t = node.components.transform;
        const behaviorOwner =
          behaviorOn && occurrence.behaviorOwner?.id !== node.id
            ? occurrence.behaviorOwner
            : undefined;
        append(
          `<div class="crystal-node" data-crystal-id="${escapeHtml(node.id)}"${behaviorOwner ? ` ${BEHAVIOR_OWNER_ATTRIBUTE}="${escapeHtml(behaviorOwner.id)}"` : ''} data-crystal-name="${escapeHtml(node.name)}"${occurrence.mutedBehavior ? ' data-crystal-behavior-muted' : ''}${occurrence.initialVariantId ? ` data-crystal-initial-variant="${escapeHtml(occurrence.initialVariantId)}"` : ''}${occurrence.variant ? ` data-crystal-variant-id="${escapeHtml(occurrence.variant.id)}"${occurrence.variant.hidden ? ' hidden' : ''}` : ''} data-crystal-key="${escapeHtml(occurrence.key)}" style="width:${number(t.width)}px;height:${number(t.height)}px;transform:${matrixCss(occurrence.transform)}"><div class="crystal-body">${occurrence.wrapper ? '<div class="crystal-variant">' : ''}`,
          tokens,
        );
        append(
          lookRules(occurrence.key, node, occurrence.wrapper, warnNode),
          lookCss,
        );
        append(
          emitHtmlPaint(
            graph,
            node,
            nextId,
            (src) => image(node.id, src),
            warnNode,
            (fillIndex) => programFill(node.id, fillIndex),
          ),
          tokens,
        );
        if (node.components.text?.leadingTrim === 'cap-height')
          warnNode('text-trim-unsupported', 'Cap-height text trim is omitted');
        if (
          node.components.text?.hangingList ||
          node.components.text?.hangingPunctuation
        )
          warnNode(
            'text-hanging-unsupported',
            'Hanging lists and punctuation are omitted',
          );
        if (node.components.text)
          append(
            emitHtmlText(node, (tuple) => useFont(node.id, tuple), {
              nextId,
              image: (source) => image(node.id, source),
              warn: warnNode,
              width: t.width,
              height: t.height,
              imageSize: options.resources?.imageSize,
            }),
            tokens,
          );
        append('<div class="crystal-children">', tokens);
        const behaviorHtml = behaviorOn
          ? behavior.occurrenceHtml(
              node,
              behaviorOwner,
              occurrence.mutedBehavior,
            )
          : '';
        stack.push({
          occurrence,
          close: `${behaviorHtml}</div>${innerShadowMarkup(node)}${occurrence.wrapper ? '</div>' : ''}</div></div>`,
        });
        const children = occurrence.children();
        if (responsive) {
          const layoutChildren =
            getAutoLayoutStacking(node) === 'first-on-top'
              ? [...children].reverse()
              : children;
          const captured = captureResponsiveNode(
            occurrence.key,
            node,
            occurrence.transform,
            layoutChildren,
          );
          responsiveNodes.push(captured.node);
          warnings.push(...captured.warnings);
          captured.items.forEach((item, index) =>
            responsiveItems.set(layoutChildren[index]!.key, item),
          );
        }
        for (let i = children.length - 1; i >= 0; i--)
          stack.push({ occurrence: children[i]! });
      }
      // A multi-root selection keeps its captured arrangement, so it needs no
      // layout model and no runtime: <main> is sized like a snapshot.
      const model: ResponsiveDocument | null = reflows
        ? {
            roots: rootKeys,
            width: page.width,
            height: page.height,
            nodes: responsiveNodes.map((node) => ({
              ...node,
              ...(responsiveItems.has(node.key)
                ? { item: responsiveItems.get(node.key)! }
                : {}),
            })),
          }
        : null;
      return {
        rootKey: rootKeys[0]!,
        nodeId: page.nodeId,
        mainStyle: `width:${reflows ? '100%' : `${number(page.width)}px`};height:${number(page.height)}px;overflow:${reflows ? 'visible' : 'clip'}`,
        bodyHtml: tokens.join(''),
        model,
        hidden: page.hidden,
      };
    };
    const pages: HtmlPageParts[] = [
      renderPage(
        roots.map((root) =>
          physical(
            root,
            concatAffine(
              translateAffine(-minX, -minY),
              rootMatrices.get(root.id)!,
            ),
          ),
        ),
        { nodeId: roots[0]!.id, width, height, hidden: false },
      ),
    ];
    for (const page of standalonePageRoots(roots))
      pages.push(
        renderPage([physical(page, IDENTITY_AFFINE)], {
          nodeId: page.id,
          width: page.components.transform.width,
          height: page.components.transform.height,
          hidden: true,
        }),
      );
    for (const rule of behavior.rules()) append(rule, behaviorCss);
    // A live twin always carries its runtime and a manifest naming the twin
    // host — with no entries when behavior is off — so it can take patches.
    const twin = behaviorOptions.host === 'twin';
    const runtime =
      reflows ||
      twin ||
      (behaviorOn && hasInteractiveVariants) ||
      (behaviorOn && behavior.hasScript()) ||
      pages.length > 1;
    if (
      twin ||
      (behaviorOn &&
        runtime &&
        (behavior.entries.length > 0 ||
          pages.length > 1 ||
          hasInteractiveVariants))
    )
      append(
        serializeBehaviorManifest({
          host: behaviorOptions.host,
          entries: behaviorOn ? behavior.entries : [],
          roots: pages.map((entry) => entry.rootKey),
          pageNodes: pages.map((entry) => entry.nodeId),
        }),
        manifestTokens,
      );
    const parts: HtmlDocumentParts = {
      title: options.title ?? roots[0]!.name,
      fontCss: fontCss.join(''),
      lookCss: lookCss.join(''),
      behaviorCss:
        behaviorCss.length > 0 || (twin && behaviorOn)
          ? behaviorCss.join('')
          : null,
      behaviorManifest: manifestTokens.length ? manifestTokens.join('') : null,
      pages,
      runtime,
    };
    // Exact charge: the pieces were counted as they were appended; the shell
    // is everything else the assembled document contains.
    const shell = assembleHtmlDocument({
      ...parts,
      fontCss: '',
      lookCss: '',
      behaviorCss: parts.behaviorCss === null ? null : '',
      behaviorManifest: parts.behaviorManifest === null ? null : '',
      pages: parts.pages.map((entry) => ({ ...entry, bodyHtml: '' })),
    });
    if (bytes + encoder.encode(shell).byteLength > maxBytes)
      throw new HtmlExportLimitError('bytes');
    return {
      ok: true,
      parts,
      viewport: { width, height },
      entries: behaviorOn ? [...behavior.entries] : [],
      warnings,
    };
  } catch (error) {
    return {
      ok: false,
      warnings,
      error:
        error instanceof HtmlExportLimitError
          ? {
              kind: 'resource-limit',
              limit: error.limit,
              detail: error.message,
            }
          : {
              kind: 'failed',
              detail:
                error instanceof Error ? error.message : 'HTML export failed',
            },
    };
  }
}
