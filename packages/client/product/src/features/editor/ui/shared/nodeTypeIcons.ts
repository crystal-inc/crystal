import {
  Square,
  Circle,
  Type,
  Minus,
  ArrowRight,
  Frame,
  Group,
  Scissors,
  PenTool,
  ImageIcon,
  SquareDashedBottom,
  Pentagon,
  Star,
} from '@repo/ui-kit/icons';
import type { IconComponent } from '@repo/ui-kit/icons';
import type { NodeType } from '@repo/engine/nodes';

export const NODE_TYPE_ICONS: Record<NodeType, IconComponent> = {
  rect: Square,
  ellipse: Circle,
  text: Type,
  line: Minus,
  arrow: ArrowRight,
  frame: Frame,
  group: Group,
  image: ImageIcon,
  path: PenTool,
  slice: Scissors,
  section: SquareDashedBottom,
  polygon: Pentagon,
  star: Star,
};

/** Key type for the `NODE_TYPE_ICONS` map. Use at call sites that index the
 *  record with a value not already narrowed to `NodeType`. */
export type NodeTypeIconKey = keyof typeof NODE_TYPE_ICONS;
