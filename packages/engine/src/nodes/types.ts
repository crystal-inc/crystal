import type { Fill, Stroke, Effect, BlendMode } from './styles';

export type NodeType =
  | 'frame'
  | 'rect'
  | 'ellipse'
  | 'text'
  | 'line'
  | 'arrow'
  | 'image';

// --- Component interfaces ---

export interface TransformComponent {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
}

export interface AppearanceComponent {
  opacity: number;
  visible: boolean;
  locked: boolean;
  blendMode: BlendMode;
}

export interface FillComponent {
  fills: Fill[];
}

export interface StrokeComponent {
  strokes: Stroke[];
}

export interface CornerRadiusComponent {
  cornerRadius: number | [number, number, number, number];
}

export interface CornerSmoothingComponent {
  cornerSmoothing: number;
}

export interface ChildrenComponent {
  childrenIds: string[];
  clipContent?: boolean;
  layout?: null;
}

export interface TextComponent {
  content: string;
  fontSize: number;
  fontFamily: string;
  fontWeight: number;
  lineHeight: number | 'auto';
  textAlign: 'left' | 'center' | 'right';
  verticalAlign: 'top' | 'center' | 'bottom';
}

export interface PointsComponent {
  points: [number, number][];
}

export interface ArrowheadComponent {
  startArrowhead: 'none' | 'arrow' | 'circle';
  endArrowhead: 'none' | 'arrow' | 'circle';
}

export interface ImageComponent {
  src: string;
  fit: 'fill' | 'contain' | 'cover';
}

export interface EffectsComponent {
  effects: Effect[];
}

// --- Node component bag ---

export interface NodeComponents {
  transform: TransformComponent;
  appearance: AppearanceComponent;
  fills?: FillComponent;
  strokes?: StrokeComponent;
  cornerRadius?: CornerRadiusComponent;
  cornerSmoothing?: CornerSmoothingComponent;
  children?: ChildrenComponent;
  text?: TextComponent;
  points?: PointsComponent;
  arrowheads?: ArrowheadComponent;
  image?: ImageComponent;
  effects?: EffectsComponent;
}

// --- Base node ---

export interface BaseNode {
  id: string;
  type: NodeType;
  name: string;
  parentId: string | null;
  components: NodeComponents;
}
