import { Container, Graphics } from 'pixi.js';
import { useSelectionStore } from '@/store/selection';
import { useSceneStore } from '@/store/scene';
import { useViewportStore } from '@/store/viewport';
import { getWorldTransform } from '@/utils/worldTransform';
import {
  SELECTION_STROKE_COLOR,
  CORNER_RADIUS_HANDLE_RADIUS,
  CORNER_RADIUS_HANDLE_HIT,
  CORNER_RADIUS_MIN_SIZE,
} from '@/constants/canvas';
import type { Point } from '@repo/engine/geometry';

export type CornerIndex = 0 | 1 | 2 | 3;

export interface CornerRadiusHit {
  type: 'cornerRadius';
  cornerIndex: CornerIndex;
}

interface CornerHandleInfo {
  cornerIndex: CornerIndex;
  screenX: number;
  screenY: number;
}

/** Inward diagonal directions per corner: TL, TR, BR, BL */
const INWARD_DIRS: [Point, Point, Point, Point] = [
  { x: 1, y: 1 },
  { x: -1, y: 1 },
  { x: -1, y: -1 },
  { x: 1, y: -1 },
];

/** Corner positions as fractions of (width, height): TL, TR, BR, BL */
const CORNER_FRACS: [Point, Point, Point, Point] = [
  { x: 0, y: 0 },
  { x: 1, y: 0 },
  { x: 1, y: 1 },
  { x: 0, y: 1 },
];

const MIN_HANDLE_OFFSET = 16;

export class CornerRadiusRenderer {
  readonly container = new Container();
  private graphics: Graphics;
  private handles: CornerHandleInfo[] = [];

  constructor() {
    this.graphics = new Graphics();
    this.container.addChild(this.graphics);
    this.container.interactive = false;
  }

  update(transformActive: boolean): void {
    this.graphics.clear();
    this.handles = [];

    if (transformActive) return;

    const selectedIds = useSelectionStore.getState().selectedIds;
    if (selectedIds.size !== 1) return;

    const nodes = useSceneStore.getState().nodes;
    const id = selectedIds.values().next().value!;
    const node = nodes.get(id);
    if (!node || (node.type !== 'rect' && node.type !== 'frame')) return;

    const viewport = useViewportStore.getState();
    const screenW = node.width * viewport.scale;
    const screenH = node.height * viewport.scale;
    if (screenW < CORNER_RADIUS_MIN_SIZE || screenH < CORNER_RADIUS_MIN_SIZE)
      return;

    const world = getWorldTransform(nodes, id);
    const cx = (world.x + node.width / 2) * viewport.scale + viewport.x;
    const cy = (world.y + node.height / 2) * viewport.scale + viewport.y;
    const rad = (world.rotation * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);

    const cr = node.styles.cornerRadius;
    const radii: [number, number, number, number] = Array.isArray(cr)
      ? cr
      : [cr, cr, cr, cr];
    const maxRadius = Math.min(node.width, node.height) / 2;

    for (let i = 0; i < 4; i++) {
      const r = Math.min(radii[i as CornerIndex], maxRadius);
      const offset = Math.max(r, MIN_HANDLE_OFFSET / viewport.scale);

      // Handle position in local space (relative to node center)
      const cornerX = (CORNER_FRACS[i].x - 0.5) * node.width;
      const cornerY = (CORNER_FRACS[i].y - 0.5) * node.height;
      const localX = cornerX + INWARD_DIRS[i].x * offset;
      const localY = cornerY + INWARD_DIRS[i].y * offset;

      // Rotate and transform to screen
      const screenX = cx + (localX * cos - localY * sin) * viewport.scale;
      const screenY = cy + (localX * sin + localY * cos) * viewport.scale;

      this.graphics.circle(screenX, screenY, CORNER_RADIUS_HANDLE_RADIUS);
      this.graphics.fill({ color: '#ffffff' });
      this.graphics.stroke({ color: SELECTION_STROKE_COLOR, width: 1 });

      this.handles.push({ cornerIndex: i as CornerIndex, screenX, screenY });
    }
  }

  hitTest(screenX: number, screenY: number): CornerRadiusHit | null {
    for (const handle of this.handles) {
      const dx = screenX - handle.screenX;
      const dy = screenY - handle.screenY;
      if (
        dx * dx + dy * dy <=
        CORNER_RADIUS_HANDLE_HIT * CORNER_RADIUS_HANDLE_HIT
      ) {
        return { type: 'cornerRadius', cornerIndex: handle.cornerIndex };
      }
    }
    return null;
  }

  destroy(): void {
    this.container.destroy({ children: true });
  }
}
