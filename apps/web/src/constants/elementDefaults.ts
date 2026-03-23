import type { NodeStyles } from '@/types/nodes';
import type {
  RectProperties,
  EllipseProperties,
  TextProperties,
  LineProperties,
  ArrowProperties,
  ImageProperties,
} from '@/types/nodes/properties';

// Re-export existing frame defaults
export { DEFAULT_FRAME_STYLES, DEFAULT_FRAME_PROPERTIES } from './nodes';

export const DEFAULT_RECT_STYLES: NodeStyles = {
  fills: [{ type: 'solid', color: '#D9D9D9', opacity: 1, visible: true }],
  strokes: [],
  cornerRadius: 0,
  blendMode: 'normal',
  effects: [],
};

export const DEFAULT_RECT_PROPERTIES: RectProperties = {};

export const DEFAULT_ELLIPSE_STYLES: NodeStyles = {
  fills: [{ type: 'solid', color: '#D9D9D9', opacity: 1, visible: true }],
  strokes: [],
  cornerRadius: 0,
  blendMode: 'normal',
  effects: [],
};

export const DEFAULT_ELLIPSE_PROPERTIES: EllipseProperties = {};

export const DEFAULT_TEXT_STYLES: NodeStyles = {
  fills: [],
  strokes: [],
  cornerRadius: 0,
  blendMode: 'normal',
  effects: [],
};

export const DEFAULT_TEXT_PROPERTIES: TextProperties = {
  content: 'Lorem ipsum',
  fontSize: 16,
  fontFamily: 'Inter',
  fontWeight: 400,
  lineHeight: 'auto',
  textAlign: 'left',
  verticalAlign: 'top',
};

export const DEFAULT_LINE_STYLES: NodeStyles = {
  fills: [],
  strokes: [{ color: '#000000', width: 1, opacity: 1, position: 'center', visible: true }],
  cornerRadius: 0,
  blendMode: 'normal',
  effects: [],
};

export const DEFAULT_LINE_PROPERTIES: LineProperties = {
  points: [[0, 0], [100, 0]],
};

export const DEFAULT_ARROW_STYLES: NodeStyles = {
  fills: [],
  strokes: [{ color: '#000000', width: 1, opacity: 1, position: 'center', visible: true }],
  cornerRadius: 0,
  blendMode: 'normal',
  effects: [],
};

export const DEFAULT_ARROW_PROPERTIES: ArrowProperties = {
  points: [[0, 0], [100, 0]],
  startArrowhead: 'none',
  endArrowhead: 'arrow',
};

export const DEFAULT_IMAGE_STYLES: NodeStyles = {
  fills: [],
  strokes: [],
  cornerRadius: 0,
  blendMode: 'normal',
  effects: [],
};

export const DEFAULT_IMAGE_PROPERTIES: ImageProperties = {
  src: '',
  fit: 'fill',
};
