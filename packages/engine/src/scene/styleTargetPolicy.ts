import type { BaseNode, NodeComponents } from '../nodes/types';
import { canNodeTypeCarryComponent } from '../nodes/typeConfig/accessors';

export type StyleTargetProperty =
  | 'fill'
  | 'stroke'
  | 'perSideStroke'
  | 'cornerRadius'
  | 'effect'
  | 'opacity'
  | 'blend'
  | 'explicit';

export type StyleTargetGroupRoute =
  | 'self'
  | 'compatible-descendants'
  | 'unavailable';

export interface StyleTargetPolicy {
  readonly groupRoute: StyleTargetGroupRoute;
  supports(node: BaseNode): boolean;
}

/**
 * Which types carry a component is the component registry's answer, never a second list.
 *
 * These four policies used to hold their own `Set<NodeType>` beside `ALLOWED_NODE_TYPES`, and two of
 * them had drifted: `fill` had lost `image` and `effect` had lost `section`. Because a node the
 * policy rejects is dropped from the resolved target list, the properties panel simply operated on
 * nothing — editing an image's fill, or a section's effects, silently did nothing.
 */
function supports(
  component: keyof NodeComponents,
): (node: BaseNode) => boolean {
  return (node) => canNodeTypeCarryComponent(node.type, component);
}

export function supportsPerSideStroke(node: BaseNode): boolean {
  // Frames share the same rectangular border contour as rects. Components and
  // instances are frame-typed nodes with identity components, so this single
  // policy also exposes the Figma-compatible control for both of them.
  return node.type === 'rect' || node.type === 'frame';
}

const STYLE_TARGET_POLICIES = {
  fill: { groupRoute: 'compatible-descendants', supports: supports('fills') },
  stroke: {
    groupRoute: 'compatible-descendants',
    supports: supports('strokes'),
  },
  perSideStroke: {
    groupRoute: 'compatible-descendants',
    supports: supportsPerSideStroke,
  },
  cornerRadius: {
    groupRoute: 'compatible-descendants',
    supports: supports('cornerRadius'),
  },
  effect: { groupRoute: 'self', supports: supports('effects') },
  opacity: { groupRoute: 'self', supports: () => true },
  blend: { groupRoute: 'self', supports: () => true },
  explicit: { groupRoute: 'self', supports: () => true },
} as const satisfies Record<StyleTargetProperty, StyleTargetPolicy>;

export function getStyleTargetPolicy(
  property: StyleTargetProperty,
): StyleTargetPolicy {
  return STYLE_TARGET_POLICIES[property];
}
