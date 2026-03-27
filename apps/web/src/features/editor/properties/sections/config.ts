// apps/web/src/features/editor/properties/sections/config.ts
import type { NodeType } from '@repo/engine/nodes';

export type SectionType =
  | 'transform'
  | 'fill'
  | 'stroke'
  | 'cornerRadius'
  | 'effects'
  | 'appearance'
  | 'text'
  | 'arrowheads'
  | 'image';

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
};
