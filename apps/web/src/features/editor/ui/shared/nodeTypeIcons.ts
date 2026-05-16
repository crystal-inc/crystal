import { Square, Circle, Type, Minus, ArrowRight, LayoutGrid, Group, Scissors, PenTool, ImageIcon } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { NodeType } from '@repo/engine/nodes';

export const NODE_TYPE_ICONS: Record<NodeType, LucideIcon> = {
  rect: Square,
  ellipse: Circle,
  text: Type,
  line: Minus,
  arrow: ArrowRight,
  frame: LayoutGrid,
  image: ImageIcon,
  path: PenTool,
  slice: Scissors,
  section: Group,
};
