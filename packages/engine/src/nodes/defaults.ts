import type { NodeComponents } from './types';

const DEFAULT_TRANSFORM = {
  x: 0,
  y: 0,
  width: 100,
  height: 100,
  rotation: 0,
};
const DEFAULT_APPEARANCE = {
  opacity: 1,
  visible: true,
  locked: false,
  blendMode: 'normal' as const,
};

const DEFAULT_FILL = {
  fills: [
    {
      paint: { type: 'solid' as const, color: { r: 0.851, g: 0.851, b: 0.851, a: 1 } },
      opacity: 1,
      visible: true,
    },
  ],
};
const DEFAULT_FILL_WHITE = {
  fills: [
    {
      paint: { type: 'solid' as const, color: { r: 1, g: 1, b: 1, a: 1 } },
      opacity: 1,
      visible: true,
    },
  ],
};
const DEFAULT_FILL_EMPTY = { fills: [] };
const DEFAULT_STROKE_LINE = {
  strokes: [
    {
      paint: { type: 'solid' as const, color: { r: 0, g: 0, b: 0, a: 1 } },
      width: 1,
      opacity: 1,
      position: 'center' as const,
      visible: true,
    },
  ],
};
const DEFAULT_STROKE_EMPTY = { strokes: [] };
const DEFAULT_CORNER_RADIUS = {
  cornerRadius: 0 as number | [number, number, number, number],
};
const DEFAULT_CORNER_SMOOTHING = {
  cornerSmoothing: 0,
};
const DEFAULT_EFFECTS = { effects: [] };

export const NODE_DEFAULTS: Record<string, Partial<NodeComponents>> = {
  rect: {
    fills: DEFAULT_FILL,
    strokes: DEFAULT_STROKE_EMPTY,
    cornerRadius: DEFAULT_CORNER_RADIUS,
    cornerSmoothing: DEFAULT_CORNER_SMOOTHING,
    effects: DEFAULT_EFFECTS,
  },
  ellipse: {
    fills: DEFAULT_FILL,
    strokes: DEFAULT_STROKE_EMPTY,
    effects: DEFAULT_EFFECTS,
  },
  frame: {
    fills: DEFAULT_FILL_WHITE,
    strokes: DEFAULT_STROKE_EMPTY,
    cornerRadius: DEFAULT_CORNER_RADIUS,
    cornerSmoothing: DEFAULT_CORNER_SMOOTHING,
    children: { childrenIds: [], clipContent: true, layout: null },
    effects: DEFAULT_EFFECTS,
  },
  text: {
    fills: DEFAULT_FILL_EMPTY,
    effects: DEFAULT_EFFECTS,
    text: {
      content: 'Lorem ipsum',
      fontSize: 16,
      fontFamily: 'Inter',
      fontWeight: 400,
      lineHeight: 'auto',
      letterSpacing: 0,
      paragraphSpacing: 0,
      textAlign: 'left',
      verticalAlign: 'top',
      autoResize: 'width',
      textDecoration: 'none',
      textTransform: 'none',
    },
  },
  line: {
    strokes: DEFAULT_STROKE_LINE,
    effects: DEFAULT_EFFECTS,
    points: { points: [[0, 0], [100, 0]] },
  },
  arrow: {
    strokes: DEFAULT_STROKE_LINE,
    effects: DEFAULT_EFFECTS,
    points: { points: [[0, 0], [100, 0]] },
    arrowheads: { startArrowhead: 'none', endArrowhead: 'arrow' },
  },
  path: {
    fills: DEFAULT_FILL_EMPTY,
    strokes: DEFAULT_STROKE_LINE,
    path: { subPaths: [], fillRule: 'nonzero' as const },
    effects: DEFAULT_EFFECTS,
  },
  image: {
    fills: DEFAULT_FILL_EMPTY,
    strokes: DEFAULT_STROKE_EMPTY,
    cornerRadius: DEFAULT_CORNER_RADIUS,
    cornerSmoothing: DEFAULT_CORNER_SMOOTHING,
    image: { src: '', fit: 'fill' },
    effects: DEFAULT_EFFECTS,
  },
};

const DEFAULT_LAYOUT_CHILD = {
  sizingAlongPrimary: 'fixed' as const,
  sizingAlongCross: 'fixed' as const,
  isAbsolute: false,
};

export { DEFAULT_TRANSFORM, DEFAULT_APPEARANCE, DEFAULT_LAYOUT_CHILD };
