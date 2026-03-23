import type { NodeStyles } from './styles';
import type {
  FrameProperties,
  RectProperties,
  EllipseProperties,
  TextProperties,
  LineProperties,
  ArrowProperties,
  ImageProperties,
  NodeProperties,
} from './properties';

export type NodeType = 'frame' | 'rect' | 'ellipse' | 'text' | 'line' | 'arrow' | 'image';

export interface BaseNode {
  id: string;
  type: NodeType;
  name: string;

  parentId: string | null;
  childrenIds: string[];

  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;

  opacity: number;
  visible: boolean;
  locked: boolean;

  styles: NodeStyles;
  properties: NodeProperties;
}

export type FrameNode = BaseNode & { type: 'frame'; properties: FrameProperties };
export type RectNode = BaseNode & { type: 'rect'; properties: RectProperties };
export type EllipseNode = BaseNode & { type: 'ellipse'; properties: EllipseProperties };
export type TextNode = BaseNode & { type: 'text'; properties: TextProperties };
export type LineNode = BaseNode & { type: 'line'; properties: LineProperties };
export type ArrowNode = BaseNode & { type: 'arrow'; properties: ArrowProperties };
export type ImageNode = BaseNode & { type: 'image'; properties: ImageProperties };

export type SceneNode = FrameNode | RectNode | EllipseNode | TextNode | LineNode | ArrowNode | ImageNode;
