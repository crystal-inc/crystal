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
import { HtmlExportLimitError } from './limits';
import { orderHtmlRoots } from './paintOrder';
import {
  autoLayoutPaintOrder,
  getAutoLayoutStacking,
} from '../layout/stacking';
import { emitHtmlText } from './emitText';
import {
  captureResponsiveNode,
  type ResponsiveNode,
  type ResponsiveItem,
} from './responsiveModel';
import { RESPONSIVE_HTML_RUNTIME } from './responsiveRuntime.generated';
import {
  blendCss,
  cornerCss,
  effectsCss,
  emitHtmlPaint,
  innerShadowMarkup,
} from './emitPaint';
import {
  cssString,
  escapeHtml,
  inlineImage,
  matrixCss,
  number,
} from './format';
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
  children(): readonly Occurrence[];
}

/** Pure local snapshot export. No DOM, renderer, network or document writes. */
export function serializeNodesToHtml(
  graph: SceneGraphLike,
  rootIds: readonly string[],
  options: SerializeHtmlOptions = {},
): HtmlSerializationResult {
  const warnings: HtmlExportWarning[] = [];
  const responsive = options.layout === 'responsive';
  const responsiveNodes: ResponsiveNode[] = [];
  const responsiveItems = new Map<string, ResponsiveItem>();
  const responsiveRoots: string[] = [];
  const maxBytes = options.maxBytes ?? 32 * 1024 * 1024;
  const maxNodes = options.maxNodes ?? 100_000;
  const encoder = new TextEncoder();
  let bytes = 0,
    work = 0,
    nodes = 0;
  const tokens: string[] = [],
    fontCss: string[] = [];
  const append = (value: string, target = tokens): void => {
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
    const physical = (
      node: BaseNode,
      transform = nodeLocalAffine(node),
    ): Occurrence => {
      if (node.components.instance && node.components.appearance.visible) {
        const scene = options.scene;
        const tree = scene
          ? resolveInstanceTreeWithWalkControl(
              {
                graph,
                pageId: scene.pageId,
                components: scene.components,
                instanceId: node.id,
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
        if (tree?.root.activeVariant) {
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
            const occurrence: Occurrence = {
              key: JSON.stringify([node.id, target.key]),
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
          if (root) return root;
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
    const css =
      '*{box-sizing:border-box}html,body{margin:0;padding:0}body{background:transparent}main{position:relative;isolation:isolate}.crystal-node{position:absolute;left:0;top:0;transform-origin:0 0}.crystal-paint{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}.crystal-children{position:absolute;inset:0;pointer-events:none}.crystal-node,.crystal-text{pointer-events:auto}.crystal-text{position:absolute;inset:0;display:flex;flex-direction:column;font-size:16px;line-height:normal;color:#000;font-optical-sizing:none}.crystal-text p{margin:0}.crystal-text ul,.crystal-text ol{margin:0;padding-left:1.5em}.crystal-text a{color:inherit;text-decoration:none}';
    append(
      `<!doctype html>\n<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="generator" content="Crystal"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'${responsive ? "; script-src 'unsafe-inline'" : ''}; base-uri 'none'; form-action 'none'"><title>${escapeHtml(options.title ?? roots[0]!.name)}</title><style>${css}`,
    );
    const fontInsert = tokens.length;
    append(
      `</style></head><body><main style="width:${responsive ? '100%' : `${number(width)}px`};height:${number(height)}px;overflow:${responsive ? 'visible' : 'hidden'}">`,
    );
    const active = new Set<string>();
    const visited = new Set<string>();
    const nextId = createIdGen();
    const stack: Array<{ occurrence: Occurrence; close?: string }> = roots
      .map((root) => ({
        occurrence: physical(
          root,
          concatAffine(
            translateAffine(-minX, -minY),
            rootMatrices.get(root.id)!,
          ),
        ),
      }))
      .reverse();
    if (responsive)
      responsiveRoots.push(
        ...stack.map((entry) => entry.occurrence.key).reverse(),
      );
    while (stack.length) {
      const entry = stack.pop()!;
      const occurrence = entry.occurrence;
      if (entry.close !== undefined) {
        append(entry.close);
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
      const appearanceCss = (target: BaseNode): string =>
        `opacity:${number(target.components.appearance.opacity)};${blendCss(target.components.appearance.blendMode, warnNode)}`;
      const t = node.components.transform;
      append(
        `<div class="crystal-node" data-crystal-id="${escapeHtml(node.id)}" data-crystal-name="${escapeHtml(node.name)}"${responsive ? ` data-crystal-key="${escapeHtml(occurrence.key)}"` : ''} style="width:${number(t.width)}px;height:${number(t.height)}px;transform:${matrixCss(occurrence.transform)};${appearanceCss(occurrence.wrapper ?? node)}border-radius:${cornerCss(node)};${occurrence.wrapper ? '' : effectsCss(node, warnNode)}">`,
      );
      if (occurrence.wrapper)
        append(
          `<div class="crystal-node" style="width:100%;height:100%;${appearanceCss(node)}border-radius:${cornerCss(node)};${effectsCss(node, warnNode)}">`,
        );
      append(
        emitHtmlPaint(
          graph,
          node,
          nextId,
          (src) => image(node.id, src),
          warnNode,
        ),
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
        append(emitHtmlText(node, (tuple) => useFont(node.id, tuple)));
      append(
        `<div class="crystal-children" style="${node.components.children?.clipContent ? `overflow:hidden;border-radius:${cornerCss(node)}` : ''}">`,
      );
      stack.push({
        occurrence,
        close: `</div>${innerShadowMarkup(node)}${occurrence.wrapper ? '</div></div>' : '</div>'}`,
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
    append('</main>');
    if (responsive) {
      const model = {
        roots: responsiveRoots,
        width,
        height,
        nodes: responsiveNodes.map((node) => ({
          ...node,
          ...(responsiveItems.has(node.key)
            ? { item: responsiveItems.get(node.key)! }
            : {}),
        })),
      };
      const json = JSON.stringify(model)
        .replace(/</g, '\\u003c')
        .replace(/\u2028/g, '\\u2028')
        .replace(/\u2029/g, '\\u2029');
      append(
        `<script type="application/json" id="crystal-layout">${json}</script><script>${RESPONSIVE_HTML_RUNTIME}</script>`,
      );
    }
    append('</body></html>');
    tokens.splice(fontInsert, 0, ...fontCss);
    return { ok: true, html: tokens.join(''), warnings };
  } catch (error) {
    return {
      ok: false,
      html: '',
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
