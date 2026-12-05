import type { Point, ViewportState } from '@repo/engine/geometry';
import {
  CONTAINER_WORKING_INDICATOR_SIZE_PX,
  type CanvasAnimationInstance,
  type ContainerLabelSource,
  type ContainerLabelStatus,
} from '@repo/renderer';
import {
  CANVAS_LABEL_CONTROL_SIZE,
  type readCanvasLabelPalette,
} from './canvasLabelGlyphs';

export type CanvasLabelVisual =
  | { kind: 'checkbox'; checked: boolean; outOfSync?: boolean }
  | {
      kind: 'status';
      icon?: 'code' | 'in-sync' | 'out-of-sync';
      alwaysVisible?: boolean;
      ready?: boolean;
      forceWorking?: boolean;
      codeWork?: boolean;
    };

export function canvasLabelStatusOffset(status: ContainerLabelStatus): Point {
  const [corner, , opposite] = status.bounds.quad;
  return {
    x: status.offsetCssPx.x + (opposite.x - corner.x) / 2,
    y: status.offsetCssPx.y + (opposite.y - corner.y) / 2,
  };
}

type Palette = ReturnType<typeof readCanvasLabelPalette>;

interface CanvasLabelPaintInput {
  id: string;
  visual: CanvasLabelVisual;
  labels: ContainerLabelSource;
  palette: Palette;
  nearby: boolean;
  hovered: boolean;
  focused: boolean;
  statusFocused: boolean;
  menuOpen: boolean;
  reducedMotion: boolean;
  viewport: ViewportState;
  surface: { width: number; height: number };
}

/** Resolves appearance from canvas geometry and interaction state for a native draw. */
export function canvasLabelPaint({
  id,
  visual,
  labels,
  palette,
  nearby,
  hovered,
  focused,
  statusFocused,
  menuOpen,
  reducedMotion,
  viewport,
  surface,
}: CanvasLabelPaintInput): CanvasAnimationInstance[] {
  const status = labels.readStatus?.(id);
  if (!status) return [];
  const anchor = status.worldAnchor;
  const center = canvasLabelStatusOffset(status);
  let offset = {
    x: center.x - CANVAS_LABEL_CONTROL_SIZE / 2,
    y: center.y - CANVAS_LABEL_CONTROL_SIZE / 2,
  };
  let rotation = 0;
  let size = CANVAS_LABEL_CONTROL_SIZE;
  const icons: { id: string; colors: readonly number[] }[] = [];
  const inspect = hovered || statusFocused || menuOpen;
  if (
    status.working &&
    (visual.kind === 'checkbox' || !visual.icon || !inspect)
  ) {
    size = CONTAINER_WORKING_INDICATOR_SIZE_PX;
    rotation = status.angleRad;
    const halfSize = size / 2;
    const cos = Math.cos(rotation);
    const sin = Math.sin(rotation);
    offset = {
      x: center.x - (cos - sin) * halfSize,
      y: center.y - (sin + cos) * halfSize,
    };
    const color =
      visual.kind === 'status' && visual.codeWork
        ? palette.success
        : palette.working;
    icons.push({ id: 'loader', colors: [color] });
  } else if (visual.kind === 'checkbox') {
    if (hovered) icons.push({ id: 'hover', colors: [palette.hover] });
    if (visual.outOfSync && !visual.checked) {
      icons.push({ id: 'out-of-sync', colors: [palette.warning] });
    } else {
      const fill = hovered ? palette.hover : palette.surface;
      icons.push({
        id: visual.checked ? 'checked' : 'checkbox',
        colors: visual.checked ? palette.checked : [palette.muted, fill],
      });
    }
  } else if (
    visual.icon &&
    (visual.alwaysVisible || visual.ready || inspect || nearby || focused)
  ) {
    if (hovered) icons.push({ id: 'hover', colors: [palette.hover] });
    const color =
      visual.icon === 'out-of-sync'
        ? palette.warning
        : hovered
          ? palette.foreground
          : palette.muted;
    icons.push({
      id: visual.icon,
      colors: [visual.ready ? palette.success : color],
    });
  } else {
    return [];
  }

  // Screen-space icons have a small fixed reach around the viewport, regardless of zoom.
  const x = viewport.x + viewport.scale * anchor.x + offset.x;
  const y = viewport.y + viewport.scale * anchor.y + offset.y;
  const reach = 2 * CANVAS_LABEL_CONTROL_SIZE;
  if (
    x < -reach ||
    y < -reach ||
    x > surface.width + reach ||
    y > surface.height + reach
  )
    return [];

  if (focused && size === CANVAS_LABEL_CONTROL_SIZE)
    icons.push({ id: 'focus', colors: [palette.foreground] });

  // Section names use the same fit-based visibility at every zoom.
  return icons.map((icon) => ({
    id: `${visual.kind}:${id}:${icon.id}`,
    generation: 1,
    clipId: icon.id,
    elapsedMs: 0,
    placement: {
      kind: 'screen',
      worldAnchor: [anchor.x, anchor.y],
      offsetCssPx: [offset.x, offset.y],
      sizeCssPx: [size, size],
      rotation,
    },
    tints: icon.colors,
    reducedMotion: icon.id !== 'loader' || reducedMotion,
  }));
}
