export interface FrameProperties {
  clipContent: boolean;
  layout: null;
}

export interface RectProperties {}

export interface EllipseProperties {}

export interface TextProperties {
  content: string;
  fontSize: number;
  fontFamily: string;
  fontWeight: number;
  lineHeight: number | 'auto';
  textAlign: 'left' | 'center' | 'right';
  verticalAlign: 'top' | 'center' | 'bottom';
}

export interface LineProperties {
  points: [number, number][];
}

export interface ArrowProperties {
  points: [number, number][];
  startArrowhead: 'none' | 'arrow' | 'circle';
  endArrowhead: 'none' | 'arrow' | 'circle';
}

export interface ImageProperties {
  src: string;
  fit: 'fill' | 'contain' | 'cover';
}

export type NodeProperties =
  | FrameProperties
  | RectProperties
  | EllipseProperties
  | TextProperties
  | LineProperties
  | ArrowProperties
  | ImageProperties;
