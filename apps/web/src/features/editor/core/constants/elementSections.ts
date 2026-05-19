import { hasComponent, type BaseNode, type NodeType } from '@repo/engine/nodes';

export type SectionType =
  | 'transform'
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

export const ELEMENT_SECTIONS: Record<NodeType, SectionConfig[]> = {
  rect: [
    { type: 'transform' },
    { type: 'fill' },
    { type: 'stroke' },
    { type: 'cornerRadius' },
    { type: 'effects' },
    { type: 'appearance' },
  ],
  ellipse: [
    { type: 'transform' },
    { type: 'fill' },
    { type: 'stroke' },
    { type: 'effects' },
    { type: 'appearance' },
  ],
  frame: [
    { type: 'transform' },
    { type: 'fill' },
    { type: 'stroke' },
    { type: 'cornerRadius' },
    { type: 'effects' },
    { type: 'appearance' },
  ],
  text: [
    { type: 'transform' },
    { type: 'text' },
    { type: 'fill' },
    { type: 'stroke' },
    { type: 'effects' },
    { type: 'appearance' },
  ],
  line: [
    { type: 'transform' },
    { type: 'stroke' },
    { type: 'appearance' },
  ],
  arrow: [
    { type: 'transform' },
    { type: 'stroke' },
    { type: 'arrowheads' },
    { type: 'appearance' },
  ],
  path: [
    { type: 'transform' },
    { type: 'fill' },
    { type: 'stroke' },
    { type: 'effects' },
    { type: 'appearance' },
  ],
  image: [
    { type: 'transform' },
    { type: 'image' },
    { type: 'appearance' },
  ],
  slice: [
    { type: 'transform' },
    { type: 'appearance' },
  ],
  section: [
    { type: 'transform' },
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

export function hasAutoLayout(node: BaseNode): boolean {
  return (
    node.type === 'frame' &&
    hasComponent(node, 'children') &&
    !!node.components.children.layout
  );
}
