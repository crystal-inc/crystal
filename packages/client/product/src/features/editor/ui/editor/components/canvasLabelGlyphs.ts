import { cssToRgba32 } from '@repo/paint';
import { CONTAINER_LABEL_STATUS_CONTROL_SIZE_PX } from '@repo/renderer';
import type {
  CanvasAnimationCatalog,
  CanvasAnimationClip,
  CanvasAnimationPrimitive,
} from '@repo/renderer';
import { agentCanvasLoaderClip } from '@/features/agent/ui/agentCanvasAnimations';

export const CANVAS_LABEL_CONTROL_SIZE = CONTAINER_LABEL_STATUS_CONTROL_SIZE_PX;
const STATUS_ICON_SIZE = 16;
const bounds = [
  0,
  0,
  CANVAS_LABEL_CONTROL_SIZE,
  CANVAS_LABEL_CONTROL_SIZE,
] as const;
const samples = [
  { timeMs: 0, transform: [1, 0, 0, 1, 0, 0], opacity: 1 },
] as const;

const stroke = (
  points: readonly (readonly [number, number])[],
  widthCssPx = 1.1,
  tintSlot = 0,
  closed = false,
): Extract<CanvasAnimationPrimitive, { kind: 'stroke' }> => ({
  kind: 'stroke',
  bounds,
  samples,
  tintSlot,
  points,
  closed,
  widthCssPx,
});

const roundedRect = (
  localBounds: readonly [number, number, number, number],
  radius: number,
  tintSlot: number,
): CanvasAnimationPrimitive => ({
  kind: 'roundedRect',
  bounds: localBounds,
  radius,
  tintSlot,
  samples,
});

/** Iconoir's 24-unit glyph geometry, aligned in the 20px canvas control. */
const iconStroke = (
  points: readonly (readonly [number, number])[],
  size = STATUS_ICON_SIZE,
  width = 1.5,
  tintSlot = 0,
  closed = false,
) => {
  const scale = size / 24;
  const inset = (CANVAS_LABEL_CONTROL_SIZE - size) / 2;
  return stroke(
    points.map(([x, y]) => [inset + x * scale, inset + y * scale]),
    width * scale,
    tintSlot,
    closed,
  );
};

const check = [
  [5, 13],
  [9, 17],
  [19, 7],
] as const;
const circle = Array.from({ length: 24 }, (_, i) => {
  const angle = (i * 2 * Math.PI) / 24;
  return [12 + Math.cos(angle) * 10, 12 + Math.sin(angle) * 10] as const;
});

const checkbox = roundedRect([3, 3, 14, 14], 4, 0);
const checkboxFill = roundedRect([4, 4, 12, 12], 3, 1);
const paths = {
  code: [
    iconStroke([
      [6.5, 8.5],
      [3, 12],
      [6.5, 15.5],
    ]),
    iconStroke([
      [17.5, 8.5],
      [21, 12],
      [17.5, 15.5],
    ]),
    iconStroke([
      [13.5, 6],
      [10, 18.5],
    ]),
  ],
  'in-sync': [iconStroke(check)],
  'out-of-sync': [
    iconStroke(circle, STATUS_ICON_SIZE, 1.5, 0, true),
    iconStroke([
      [12, 7],
      [12, 13],
    ]),
    roundedRect([9.55, 12.25, 0.9, 0.9], 0.45, 0),
  ],
  checkbox: [checkbox, checkboxFill],
  checked: [checkbox, checkboxFill, iconStroke(check, 11, 3, 2)],
  hover: [roundedRect(bounds, 4, 0)],
  focus: [
    stroke(
      [
        [2, 1],
        [18, 1],
        [19, 2],
        [19, 18],
        [18, 19],
        [2, 19],
        [1, 18],
        [1, 2],
      ],
      1.2,
      0,
      true,
    ),
  ],
} satisfies Record<string, readonly CanvasAnimationPrimitive[]>;

function staticClip([id, primitives]: [
  string,
  readonly CanvasAnimationPrimitive[],
]): CanvasAnimationClip {
  return {
    id,
    durationMs: 1,
    introDurationMs: 0,
    loop: false,
    fill: 'both',
    space: 'screen',
    bounds,
    clip: null,
    primitives,
    reducedMotion: { primitives },
  };
}

export const canvasLabelGlyphCatalog: CanvasAnimationCatalog = {
  formatVersion: 2,
  sourceFingerprint: 'canvas-label-glyphs-v3',
  sampleRateHz: 60,
  images: [],
  clips: [...Object.entries(paths).map(staticClip), agentCanvasLoaderClip],
};

export function readCanvasLabelPalette(element: HTMLElement) {
  const style = getComputedStyle(element);
  const color = (token: string, fallback = '') =>
    cssToRgba32(style.getPropertyValue(token).trim() || fallback);
  // Match Toggle's black variant, including the panel surface and check in dark mode.
  const black = color('--color-black', '#000');
  const checked =
    style.colorScheme === 'dark'
      ? [
          color('--border'),
          color('--panel-input-bg'),
          color('--foreground-muted'),
        ]
      : [black, black, color('--color-white', '#fff')];
  return {
    muted: color('--app-label-muted'),
    foreground: color('--foreground'),
    surface: color('--app-surface-bg'),
    success: color('--success'),
    warning: color('--warning'),
    working: color('--selection'),
    checked,
    hover: color('--app-control-hover-bg'),
  };
}
