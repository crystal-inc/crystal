import type { BaseNode, NodeType } from '@repo/engine/nodes';

export type SectionType =
  | 'transform'
  | 'constraints'
  | 'layoutGrid'
  | 'radialShape'
  | 'fill'
  | 'stroke'
  | 'cornerRadius'
  | 'effects'
  | 'appearance'
  | 'text'
  | 'arrowheads'
  | 'image'
  | 'autoLayout'
  | 'export';

export interface SectionConfig {
  type: SectionType;
}

// `constraints` is added to every type EXCEPT slice (slice is rootOnly — it has
// no resizable parent to pin against). The section further self-gates at render:
// it hides unless the node's parent is a resizable, NON-auto-layout container.
export const ELEMENT_SECTIONS: Record<NodeType, SectionConfig[]> = {
  rect: [
    { type: 'transform' },
    { type: 'constraints' },
    { type: 'fill' },
    { type: 'stroke' },
    { type: 'cornerRadius' },
    { type: 'effects' },
    { type: 'appearance' },
    { type: 'export' },
  ],
  ellipse: [
    { type: 'transform' },
    { type: 'constraints' },
    { type: 'fill' },
    { type: 'stroke' },
    { type: 'effects' },
    { type: 'appearance' },
    { type: 'export' },
  ],
  frame: [
    { type: 'transform' },
    { type: 'constraints' },
    { type: 'layoutGrid' },
    { type: 'fill' },
    { type: 'stroke' },
    { type: 'cornerRadius' },
    { type: 'effects' },
    { type: 'appearance' },
    { type: 'export' },
  ],
  // Group is box-less: Fill / Stroke / Corner Radius edit compatible
  // descendants. Effects and Appearance are real subtree-composited group
  // properties. `resolveStyleTargetIds` is the policy source of truth.
  group: [
    { type: 'transform' },
    { type: 'constraints' },
    { type: 'fill' },
    { type: 'stroke' },
    { type: 'cornerRadius' },
    { type: 'effects' },
    { type: 'appearance' },
    { type: 'export' },
  ],
  text: [
    { type: 'transform' },
    { type: 'constraints' },
    { type: 'text' },
    { type: 'fill' },
    { type: 'stroke' },
    { type: 'effects' },
    { type: 'appearance' },
    { type: 'export' },
  ],
  line: [
    { type: 'transform' },
    { type: 'constraints' },
    { type: 'stroke' },
    { type: 'appearance' },
    { type: 'export' },
  ],
  arrow: [
    { type: 'transform' },
    { type: 'constraints' },
    { type: 'stroke' },
    { type: 'arrowheads' },
    { type: 'appearance' },
    { type: 'export' },
  ],
  path: [
    { type: 'transform' },
    { type: 'constraints' },
    { type: 'fill' },
    { type: 'stroke' },
    { type: 'effects' },
    { type: 'appearance' },
    { type: 'export' },
  ],
  image: [
    { type: 'transform' },
    { type: 'constraints' },
    { type: 'image' },
    { type: 'appearance' },
    { type: 'export' },
  ],
  slice: [
    { type: 'transform' },
    { type: 'appearance' },
    { type: 'export' },
  ],
  section: [
    { type: 'transform' },
    { type: 'constraints' },
    { type: 'fill' },
    { type: 'appearance' },
    { type: 'export' },
  ],
  // Polygon and star are parametric radial shapes with the same paintable
  // surface as rect (fill / stroke / scalar corner radius / effects), plus the
  // `radialShape` params section (point count, and star inner ratio).
  polygon: [
    { type: 'transform' },
    { type: 'constraints' },
    { type: 'radialShape' },
    { type: 'fill' },
    { type: 'stroke' },
    { type: 'cornerRadius' },
    { type: 'effects' },
    { type: 'appearance' },
    { type: 'export' },
  ],
  star: [
    { type: 'transform' },
    { type: 'constraints' },
    { type: 'radialShape' },
    { type: 'fill' },
    { type: 'stroke' },
    { type: 'cornerRadius' },
    { type: 'effects' },
    { type: 'appearance' },
    { type: 'export' },
  ],
};

function hasSection(node: BaseNode, section: SectionType): boolean {
  return ELEMENT_SECTIONS[node.type]?.some((s) => s.type === section) ?? false;
}

export function hasFill(node: BaseNode): boolean {
  return hasSection(node, 'fill');
}

export function hasStroke(node: BaseNode): boolean {
  return hasSection(node, 'stroke');
}

export function hasCornerRadius(node: BaseNode): boolean {
  return hasSection(node, 'cornerRadius');
}

export function hasText(node: BaseNode): boolean {
  return hasSection(node, 'text');
}

export function hasEffects(node: BaseNode): boolean {
  return hasSection(node, 'effects');
}

export function hasArrowheads(node: BaseNode): boolean {
  return hasSection(node, 'arrowheads');
}

export function hasImage(node: BaseNode): boolean {
  return hasSection(node, 'image');
}
