import {
  MousePointer2,
  Hand,
  Frame,
  Scissors,
  Square,
  Circle,
  Minus,
  ArrowUpRight,
  Pen,
  Pencil,
  Type,
  ImageIcon,
  MessageCircle,
  LayoutGrid,
} from 'lucide-react';
import { openImagePicker } from '@/features/editor/shared/utils/imagePicker';
import type { ToolGroup } from '@/features/editor/shared/types/tools';

export const TOOL_GROUPS: ToolGroup[] = [
  {
    tools: [
      {
        id: 'move',
        label: 'Move',
        icon: MousePointer2,
        shortcut: 'V',
        subTools: [
          { id: 'move', label: 'Move', icon: MousePointer2, shortcut: ['V'] },
          { id: 'hand', label: 'Hand', icon: Hand, shortcut: ['H'] },
        ],
      },
    ],
  },
  {
    tools: [
      {
        id: 'frame',
        label: 'Frame',
        icon: Frame,
        shortcut: 'F',
        subTools: [
          { id: 'frame', label: 'Frame', icon: Frame },
          { id: 'slice', label: 'Slice', icon: Scissors },
        ],
      },
      {
        id: 'shapes',
        label: 'Shapes',
        icon: Square,
        shortcut: 'R',
        subTools: [
          { id: 'rectangle', label: 'Rectangle', icon: Square, shortcut: ['R'] },
          { id: 'ellipse', label: 'Ellipse', icon: Circle, shortcut: ['O'] },
          { id: 'line', label: 'Line', icon: Minus, shortcut: ['L'] },
          { id: 'arrow', label: 'Arrow', icon: ArrowUpRight },
          { id: 'image', label: 'Image', icon: ImageIcon, shortcut: ['ctrl', 'shift', 'K'], onSelect: openImagePicker, action: true },
        ],
      },
      {
        id: 'pen',
        label: 'Pen',
        icon: Pen,
        shortcut: 'P',
        subTools: [
          { id: 'pen', label: 'Pen', icon: Pen, shortcut: ['P'] },
          { id: 'pencil', label: 'Pencil', icon: Pencil, shortcut: ['shift', 'P'] },
        ],
      },
      { id: 'text', label: 'Text', icon: Type, shortcut: 'T' },
    ],
  },
  {
    tools: [
      { id: 'comment', label: 'Comment', icon: MessageCircle, shortcut: 'C' },
      { id: 'components', label: 'Components', icon: LayoutGrid, shortcut: '' },
    ],
  },
];
