import type { BaseNode, NodeType } from '../nodes/types';

export type StyleTargetProperty =
  | 'fill'
  | 'stroke'
  | 'perSideStroke'
  | 'cornerRadius'
  | 'effect'
  | 'opacity'
  | 'blend'
  | 'explicit';

export type StyleTargetGroupRoute = 'self' | 'compatible-descendants' | 'unavailable';

export interface StyleTargetPolicy {
  readonly groupRoute: StyleTargetGroupRoute;
  supports(node: BaseNode): boolean;
}

const FILL_TYPES = new Set<NodeType>(['rect', 'ellipse', 'polygon', 'star', 'frame', 'text', 'path', 'section']);
const STROKE_TYPES = new Set<NodeType>([
  'rect',
  'ellipse',
  'polygon',
  'star',
  'frame',
  'text',
  'line',
  'arrow',
  'image',
  'path',
  'section',
]);
const CORNER_RADIUS_TYPES = new Set<NodeType>(['rect', 'polygon', 'star', 'frame', 'image']);
const EFFECT_TYPES = new Set<NodeType>([
  'rect',
  'ellipse',
  'polygon',
  'star',
  'frame',
  'group',
  'text',
  'line',
  'arrow',
  'image',
  'path',
]);

function supports(types: ReadonlySet<NodeType>): (node: BaseNode) => boolean {
  return (node) => types.has(node.type);
}

export function supportsPerSideStroke(node: BaseNode): boolean {
  // TODO: Add per-side strokes to non-rect nodes after their border geometry contract is approved.
  return node.type === 'rect';
}

const STYLE_TARGET_POLICIES = {
  fill: { groupRoute: 'compatible-descendants', supports: supports(FILL_TYPES) },
  stroke: { groupRoute: 'compatible-descendants', supports: supports(STROKE_TYPES) },
  perSideStroke: { groupRoute: 'compatible-descendants', supports: supportsPerSideStroke },
  cornerRadius: { groupRoute: 'compatible-descendants', supports: supports(CORNER_RADIUS_TYPES) },
  effect: { groupRoute: 'self', supports: supports(EFFECT_TYPES) },
  opacity: { groupRoute: 'self', supports: () => true },
  blend: { groupRoute: 'self', supports: () => true },
  explicit: { groupRoute: 'self', supports: () => true },
} as const satisfies Record<StyleTargetProperty, StyleTargetPolicy>;

export function getStyleTargetPolicy(property: StyleTargetProperty): StyleTargetPolicy {
  return STYLE_TARGET_POLICIES[property];
}
