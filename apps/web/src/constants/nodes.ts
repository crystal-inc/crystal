import type { NodeStyles } from '@/types/nodes';
import type { FrameProperties } from '@/types/nodes';

export const DEFAULT_STYLES: NodeStyles = {
  fills: [],
  strokes: [],
  cornerRadius: 0,
  blendMode: 'normal',
  effects: [],
};

export const DEFAULT_FRAME_STYLES: NodeStyles = {
  fills: [{ type: 'solid', color: '#ffffff', opacity: 1, visible: true }],
  strokes: [],
  cornerRadius: 0,
  blendMode: 'normal',
  effects: [],
};

export const DEFAULT_FRAME_PROPERTIES: FrameProperties = {
  clipContent: true,
  layout: null,
};
