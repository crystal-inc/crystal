import type { BaseNode, NodeType } from '@repo/engine/nodes';

export type SectionType =
  | 'transform'
  | 'constraints'
  | 'layoutGrid'
  | 'fill'
  | 'stroke'
  | 'cornerRadius'
  | 'effects'
  | 'appearance'
  | 'text'
  | 'arrowheads'
  | 'image'
  | 'autoLayout';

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
  ],
  ellipse: [
    { type: 'transform' },
    { type: 'constraints' },
    { type: 'fill' },
    { type: 'stroke' },
    { type: 'effects' },
    { type: 'appearance' },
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
  ],
  text: [
    { type: 'transform' },
    { type: 'constraints' },
    { type: 'text' },
    { type: 'fill' },
    { type: 'stroke' },
    { type: 'effects' },
    { type: 'appearance' },
  ],
  line: [
    { type: 'transform' },
    { type: 'constraints' },
    { type: 'stroke' },
    { type: 'appearance' },
  ],
  arrow: [
    { type: 'transform' },
    { type: 'constraints' },
    { type: 'stroke' },
    { type: 'arrowheads' },
    { type: 'appearance' },
  ],
  path: [
    { type: 'transform' },
    { type: 'constraints' },
    { type: 'fill' },
    { type: 'stroke' },
    { type: 'effects' },
    { type: 'appearance' },
  ],
  image: [
    { type: 'transform' },
    { type: 'constraints' },
    { type: 'image' },
    { type: 'appearance' },
  ],
  slice: [
    { type: 'transform' },
    { type: 'appearance' },
  ],
  section: [
    { type: 'transform' },
    { type: 'constraints' },
    { type: 'fill' },
    { type: 'appearance' },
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

