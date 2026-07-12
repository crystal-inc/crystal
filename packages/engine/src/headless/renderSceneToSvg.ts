import type { Fill, RGBA, Stroke } from '@repo/paint';
import {
  getParentingConfig,
  readPlainText,
  textFragmentToPmJson,
  type BaseNode,
} from '../nodes';
import type { SceneGraph } from '../scene/SceneGraph';
import type { SvgExportIssue, SvgExportResult } from './types';

const SUPPORTED_NODE_TYPES = new Set<BaseNode['type']>([
  'frame',
  'section',
  'rect',
  'ellipse',
  'text',
  'image',
]);

interface RenderContext {
  readonly graph: SceneGraph;
  readonly issues: SvgExportIssue[];
  readonly issueKeys: Set<string>;
  readonly emittedIds: Set<string>;
  readonly activePath: Set<string>;
  nextClipId: number;
}

function sanitizeXml(value: string): string {
  let sanitized = '';
  for (const character of value) {
    const codePoint = character.codePointAt(0)!;
    const invalidControl =
      codePoint === 0 ||
      (codePoint >= 0x1 && codePoint <= 0x8) ||
      codePoint === 0xb ||
      codePoint === 0xc ||
      (codePoint >= 0xe && codePoint <= 0x1f);
    const invalidScalar =
      (codePoint >= 0xd800 && codePoint <= 0xdfff) ||
      (codePoint & 0xffff) === 0xfffe ||
      (codePoint & 0xffff) === 0xffff;
    sanitized += invalidControl || invalidScalar ? '\ufffd' : character;
  }
  return sanitized;
}

function escapeAttribute(value: string): string {
  return sanitizeXml(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function escapeText(value: string): string {
  return sanitizeXml(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

function formatNumber(value: number): string {
  if (!Number.isFinite(value) || Object.is(value, -0)) return '0';
  return Number(value.toFixed(6)).toString();
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function colorToHex(color: RGBA): string {
  const channel = (value: number) => Math.round(clamp01(value) * 255)
    .toString(16)
    .padStart(2, '0');
  return `#${channel(color.r)}${channel(color.g)}${channel(color.b)}`;
}

function addIssue(
  context: RenderContext,
  issue: SvgExportIssue,
  capability = issue.detail,
): void {
  const key = `${issue.nodeId}\u0000${capability}`;
  if (context.issueKeys.has(key)) return;
  context.issueKeys.add(key);
  context.issues.push(issue);
}

function visibleFills(node: BaseNode): Fill[] {
  return node.components.fills?.fills.filter((fill) => fill.visible) ?? [];
}

function visibleStrokes(node: BaseNode): Stroke[] {
  return node.components.strokes?.strokes.filter(
    (stroke) => stroke.visible && stroke.width > 0,
  ) ?? [];
}

interface PmJsonNode {
  readonly type?: string;
  readonly attrs?: Readonly<Record<string, unknown>>;
  readonly marks?: readonly unknown[];
  readonly content?: readonly PmJsonNode[];
}

function hasUnsupportedRichText(node: BaseNode): boolean {
  const text = node.components.text;
  if (!text) return false;
  try {
    const json = textFragmentToPmJson(text.doc) as PmJsonNode;
    const blocks = json.content ?? [];
    if (blocks.length !== 1 || blocks[0]?.type !== 'paragraph') return true;
    const attrs = blocks[0].attrs;
    if (
      attrs &&
      (attrs.textAlign !== 'left' ||
        attrs.paragraphSpacing !== 0 ||
        attrs.paragraphIndent !== 0)
    ) return true;
    const visit = (current: PmJsonNode): boolean =>
      (current.marks?.length ?? 0) > 0 ||
      (current.content?.some(visit) ?? false);
    return visit(blocks[0]);
  } catch {
    return true;
  }
}

function reportUnsupportedCapabilities(node: BaseNode, context: RenderContext): void {
  const { components } = node;
  const fills = visibleFills(node);
  const strokes = visibleStrokes(node);

  if (fills.some((fill) => fill.paint.type !== 'solid')) {
    addIssue(context, {
      code: 'unsupported-component',
      nodeId: node.id,
      detail: 'fills use non-solid paint',
    }, 'fills:non-solid-paint');
  }
  if (fills.length > 1) {
    addIssue(context, {
      code: 'unsupported-component',
      nodeId: node.id,
      detail: 'multiple visible fills are not supported',
    }, 'fills:multiple');
  }
  if (fills.some((fill) => fill.blendMode && fill.blendMode !== 'normal')) {
    addIssue(context, {
      code: 'unsupported-component',
      nodeId: node.id,
      detail: 'fill blend modes are not supported',
    }, 'fills:blend-mode');
  }
  if (strokes.some((stroke) => stroke.paint.type !== 'solid')) {
    addIssue(context, {
      code: 'unsupported-component',
      nodeId: node.id,
      detail: 'strokes use non-solid paint',
    }, 'strokes:non-solid-paint');
  }
  if (strokes.length > 1) {
    addIssue(context, {
      code: 'unsupported-component',
      nodeId: node.id,
      detail: 'multiple visible strokes are not supported',
    }, 'strokes:multiple');
  }
  if (strokes.some((stroke) => stroke.position !== 'center')) {
    addIssue(context, {
      code: 'unsupported-component',
      nodeId: node.id,
      detail: 'inside and outside stroke positions are not supported',
    }, 'strokes:position');
  }
  if (strokes.some((stroke) => stroke.blendMode && stroke.blendMode !== 'normal')) {
    addIssue(context, {
      code: 'unsupported-component',
      nodeId: node.id,
      detail: 'stroke blend modes are not supported',
    }, 'strokes:blend-mode');
  }
  if (components.effects?.effects.some((effect) => effect.visible)) {
    addIssue(context, {
      code: 'unsupported-component',
      nodeId: node.id,
      detail: 'effects are not supported',
    }, 'effects');
  }
  if (components.transform.flipHorizontal) {
    addIssue(context, {
      code: 'unsupported-component',
      nodeId: node.id,
      detail: 'horizontal reflection is not supported',
    }, 'transform:flip-horizontal');
  }
  if (components.appearance.blendMode !== 'normal') {
    addIssue(context, {
      code: 'unsupported-component',
      nodeId: node.id,
      detail: 'node blend mode is not supported',
    }, 'appearance:blend-mode');
  }
  if (components.children?.layout) {
    addIssue(context, {
      code: 'unsupported-component',
      nodeId: node.id,
      detail: 'auto-layout is not supported',
    }, 'children:auto-layout');
  }
  if (components.layoutChild) {
    addIssue(context, {
      code: 'unsupported-component',
      nodeId: node.id,
      detail: 'auto-layout child settings are not supported',
    }, 'layout-child');
  }
  if (components.cornerSmoothing?.cornerSmoothing) {
    addIssue(context, {
      code: 'unsupported-component',
      nodeId: node.id,
      detail: 'corner smoothing is not supported',
    }, 'corner-smoothing');
  }
  const radii = components.cornerRadius?.cornerRadius;
  if (Array.isArray(radii) && !radii.every((radius) => radius === radii[0])) {
    addIssue(context, {
      code: 'unsupported-component',
      nodeId: node.id,
      detail: 'independent corner radii are not supported',
    }, 'corner-radius:independent');
  }
  if (components.component || components.componentSet || components.instance) {
    addIssue(context, {
      code: 'unsupported-component',
      nodeId: node.id,
      detail: 'component-system metadata is not supported',
    }, 'component-system');
  }
  if (components.valueSources || components.variableModeOverrides) {
    addIssue(context, {
      code: 'unsupported-component',
      nodeId: node.id,
      detail: 'unresolved variable metadata is not supported',
    }, 'variables');
  }
  if (node.type === 'image' && components.image?.src) {
    addIssue(context, {
      code: 'unsupported-component',
      nodeId: node.id,
      detail: 'image source is represented by a deterministic placeholder',
    }, 'image:source');
  }
  if (node.type === 'image' && components.image && components.image.fit !== 'fill') {
    addIssue(context, {
      code: 'unsupported-component',
      nodeId: node.id,
      detail: `image fit "${components.image.fit}" is not applied to the deterministic placeholder`,
    }, 'image:fit');
  }
  if (node.type === 'text' && hasUnsupportedRichText(node)) {
    addIssue(context, {
      code: 'unsupported-component',
      nodeId: node.id,
      detail: 'rich text formatting is flattened to plain text',
    }, 'text:rich-content');
  }
  if (
    node.type === 'text' &&
    components.text &&
    (components.text.autoResize !== 'auto-both' ||
      components.text.verticalAlign !== 'top' ||
      components.text.textTruncation !== 'none' ||
      components.text.maxLines !== null ||
      components.text.leadingTrim !== 'none' ||
      components.text.hangingPunctuation ||
      components.text.hangingList)
  ) {
    addIssue(context, {
      code: 'unsupported-component',
      nodeId: node.id,
      detail: 'text container layout is not supported',
    }, 'text:container-layout');
  }
}

function transformAttribute(node: BaseNode): string | null {
  const { x, y, width, height, rotation } = node.components.transform;
  const parts: string[] = [];
  if (x !== 0 || y !== 0) parts.push(`translate(${formatNumber(x)} ${formatNumber(y)})`);
  if (rotation !== 0) {
    parts.push(
      `rotate(${formatNumber(rotation)} ${formatNumber(width / 2)} ${formatNumber(height / 2)})`,
    );
  }
  return parts.length > 0 ? parts.join(' ') : null;
}

function nodeAttributes(node: BaseNode): string {
  const attributes = [
    `data-node-id="${escapeAttribute(node.id)}"`,
    `aria-label="${escapeAttribute(node.name)}"`,
  ];
  const transform = transformAttribute(node);
  if (transform) attributes.push(`transform="${transform}"`);
  if (node.components.appearance.opacity !== 1) {
    attributes.push(`opacity="${formatNumber(node.components.appearance.opacity)}"`);
  }
  if (!node.components.appearance.visible) attributes.push('visibility="hidden"');
  return attributes.join(' ');
}

function shapeStyleAttributes(node: BaseNode): string {
  const attributes: string[] = [];
  const fills = visibleFills(node);
  const fill = fills.length === 1 && fills[0]!.paint.type === 'solid' ? fills[0] : null;
  if (fill?.paint.type === 'solid') {
    attributes.push(`fill="${colorToHex(fill.paint.color)}"`);
    const opacity = clamp01(fill.paint.color.a * fill.opacity);
    if (opacity !== 1) attributes.push(`fill-opacity="${formatNumber(opacity)}"`);
  } else {
    attributes.push('fill="none"');
  }

  const strokes = visibleStrokes(node);
  const stroke = strokes.length === 1 && strokes[0]!.paint.type === 'solid' ? strokes[0] : null;
  if (stroke?.paint.type === 'solid') {
    attributes.push(`stroke="${colorToHex(stroke.paint.color)}"`);
    const opacity = clamp01(stroke.paint.color.a * stroke.opacity);
    if (opacity !== 1) attributes.push(`stroke-opacity="${formatNumber(opacity)}"`);
    attributes.push(`stroke-width="${formatNumber(stroke.width)}"`);
  }
  return attributes.join(' ');
}

function radiusAttributes(node: BaseNode): string {
  const radius = node.components.cornerRadius?.cornerRadius;
  const rawRadius = Array.isArray(radius)
    ? radius.every((value) => value === radius[0]) ? radius[0] : 0
    : radius ?? 0;
  const radiusLimit = Math.max(
    0,
    Math.min(node.components.transform.width, node.components.transform.height) / 2,
  );
  const supportedRadius = Number.isFinite(rawRadius)
    ? Math.max(0, Math.min(rawRadius, radiusLimit))
    : 0;
  return supportedRadius === 0
    ? ''
    : ` rx="${formatNumber(supportedRadius)}" ry="${formatNumber(supportedRadius)}"`;
}

function renderShape(node: BaseNode, context: RenderContext): string {
  const { width, height } = node.components.transform;
  const size = `width="${formatNumber(width)}" height="${formatNumber(height)}"`;
  const style = shapeStyleAttributes(node);
  switch (node.type) {
    case 'frame':
    case 'section':
    case 'rect':
      return `<rect ${size}${radiusAttributes(node)} ${style}/>`;
    case 'ellipse':
      return `<ellipse cx="${formatNumber(width / 2)}" cy="${formatNumber(height / 2)}" rx="${formatNumber(width / 2)}" ry="${formatNumber(height / 2)}" ${style}/>`;
    case 'text': {
      const hasNodePaint =
        (node.components.fills?.fills.length ?? 0) > 0 ||
        (node.components.strokes?.strokes.length ?? 0) > 0;
      const textStyle = hasNodePaint ? ` ${style}` : '';
      return `<text x="0" y="${formatNumber(height)}"${textStyle}>${escapeText(readPlainText(node.components.text?.doc))}</text>`;
    }
    case 'image': {
      const radius = radiusAttributes(node);
      const placeholder = `<rect ${size}${radius} ${style} data-image-placeholder="true"/><path d="M 0 0 L ${formatNumber(width)} ${formatNumber(height)} M ${formatNumber(width)} 0 L 0 ${formatNumber(height)}" fill="none" stroke="#9ca3af" stroke-width="1"/>`;
      if (!radius) return placeholder;
      const clipId = `clip-${context.nextClipId++}`;
      return `<defs><clipPath id="${clipId}"><rect ${size}${radius}/></clipPath></defs><g clip-path="url(#${clipId})">${placeholder}</g>`;
    }
    default:
      return '';
  }
}

type RenderEvent =
  | { readonly kind: 'enter-node'; readonly node: BaseNode; readonly depth: number }
  | { readonly kind: 'exit-node'; readonly nodeId: string; readonly depth: number }
  | { readonly kind: 'close-clip'; readonly depth: number };

function renderSubtree(
  root: BaseNode,
  context: RenderContext,
  lines: string[],
): void {
  const events: RenderEvent[] = [{ kind: 'enter-node', node: root, depth: 1 }];
  while (events.length > 0) {
    const event = events.pop()!;
    if (event.kind === 'exit-node') {
      context.activePath.delete(event.nodeId);
      lines.push(`${'  '.repeat(event.depth)}</g>`);
      continue;
    }
    if (event.kind === 'close-clip') {
      lines.push(`${'  '.repeat(event.depth)}</g>`);
      continue;
    }

    const { node, depth } = event;
    if (context.activePath.has(node.id)) {
      addIssue(context, {
        code: 'unsupported-component',
        nodeId: node.id,
        detail: 'cyclic hierarchy is not supported',
      }, 'hierarchy:cycle');
      continue;
    }
    if (context.emittedIds.has(node.id)) continue;
    context.emittedIds.add(node.id);

    if (!SUPPORTED_NODE_TYPES.has(node.type)) {
      addIssue(context, {
        code: 'unsupported-node',
        nodeId: node.id,
        detail: `node type "${node.type}" is not supported`,
      }, `node-type:${node.type}`);
      continue;
    }

    context.activePath.add(node.id);
    reportUnsupportedCapabilities(node, context);
    const indent = '  '.repeat(depth);
    const childIndent = '  '.repeat(depth + 1);
    lines.push(`${indent}<g ${nodeAttributes(node)}>`);
    lines.push(`${childIndent}${renderShape(node, context)}`);

    const childIds =
      getParentingConfig(node).acceptsChildren && node.components.children
        ? context.graph.getChildIds(node.id)
        : [];
    events.push({ kind: 'exit-node', nodeId: node.id, depth });

    let childDepth = depth + 1;
    if (childIds.length > 0 && node.components.children?.clipContent) {
      const clipId = `clip-${context.nextClipId++}`;
      const { width, height } = node.components.transform;
      lines.push(`${childIndent}<defs><clipPath id="${clipId}"><rect width="${formatNumber(width)}" height="${formatNumber(height)}"${radiusAttributes(node)}/></clipPath></defs>`);
      lines.push(`${childIndent}<g clip-path="url(#${clipId})">`);
      events.push({ kind: 'close-clip', depth: depth + 1 });
      childDepth = depth + 2;
    }

    for (let index = childIds.length - 1; index >= 0; index--) {
      const child = context.graph.getNode(childIds[index]!);
      if (child) events.push({ kind: 'enter-node', node: child, depth: childDepth });
    }
  }
}

/** Serialize selected canonical SceneGraph subtrees into deterministic SVG. */
export function renderSceneToSvg(
  graph: SceneGraph,
  rootIds: readonly string[],
): SvgExportResult {
  const context: RenderContext = {
    graph,
    issues: [],
    issueKeys: new Set(),
    emittedIds: new Set(),
    activePath: new Set(),
    nextClipId: 0,
  };
  const lines: string[] = [];
  for (const rootId of rootIds) {
    const root = graph.getNode(rootId);
    if (!root) {
      addIssue(context, {
        code: 'missing-node',
        nodeId: rootId,
        detail: 'selected root does not exist',
      }, 'missing-root');
      continue;
    }
    renderSubtree(root, context, lines);
  }

  const svg = lines.length === 0
    ? '<svg xmlns="http://www.w3.org/2000/svg"></svg>'
    : `<svg xmlns="http://www.w3.org/2000/svg">\n${lines.join('\n')}\n</svg>`;
  return { svg, issues: context.issues };
}
