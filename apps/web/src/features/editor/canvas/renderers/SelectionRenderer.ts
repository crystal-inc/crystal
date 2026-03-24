import { Container, Graphics } from 'pixi.js';
import { useSelectionStore } from '@/store/selection';
import { useSceneStore } from '@/store/scene';
import { useViewportStore } from '@/store/viewport';
import { getWorldTransform } from '@/utils/worldTransform';
import { useThemeColor } from '@/hooks/useThemeColor';
import { computeCombinedBounds, type HandlePosition } from '@/utils/transformMath';
import { SELECTION_HANDLE_SIZE, SELECTION_ROTATE_ZONE, SELECTION_STROKE_COLOR } from '@/constants/canvas';
import { SizeLabelRenderer } from './SizeLabelRenderer';
import type { Point } from '@repo/engine/geometry';

export interface HandleHit {
  type: 'handle';
  position: HandlePosition;
}

export interface RotateHit {
  type: 'rotate';
}

export type SelectionHit = HandleHit | RotateHit | null;

interface HandleInfo {
  position: HandlePosition;
  screenX: number;
  screenY: number;
}

export class SelectionRenderer {
  readonly container = new Container();
  private boundaryGraphics: Graphics;
  private handleGraphics: Graphics;
  private sizeLabel: SizeLabelRenderer;
  private handles: HandleInfo[] = [];
  /** Each corner with its outward direction (away from bounding box center) */
  private corners: { pos: Point; outX: number; outY: number }[] = [];

  constructor() {
    this.boundaryGraphics = new Graphics();
    this.handleGraphics = new Graphics();
    this.sizeLabel = new SizeLabelRenderer();
    this.container.addChild(this.boundaryGraphics);
    this.container.addChild(this.handleGraphics);
    this.container.addChild(this.sizeLabel.graphics);
    this.container.addChild(this.sizeLabel.text);
    this.container.interactive = false;
  }

  update(): void {
    this.boundaryGraphics.clear();
    this.handleGraphics.clear();
    this.sizeLabel.hide();
    this.handles = [];
    this.corners = [];

    const { selectedIds, dropTargetFrameId } = useSelectionStore.getState();
    const nodes = useSceneStore.getState().nodes;
    const viewport = useViewportStore.getState();

    if (dropTargetFrameId) {
      this.drawDropTarget(dropTargetFrameId, nodes, viewport);
    }

    if (selectedIds.size === 1) {
      this.drawSingleSelection(selectedIds, nodes, viewport);
    } else if (selectedIds.size > 1) {
      this.drawMultiSelection(selectedIds, nodes, viewport);
    }
  }

  private drawDropTarget(
    frameId: string,
    nodes: ReturnType<typeof useSceneStore.getState>['nodes'],
    viewport: ReturnType<typeof useViewportStore.getState>,
  ): void {
    const node = nodes.get(frameId);
    if (!node) return;

    const world = getWorldTransform(nodes, frameId);
    const sx = world.x * viewport.scale + viewport.x;
    const sy = world.y * viewport.scale + viewport.y;
    const sw = node.width * viewport.scale;
    const sh = node.height * viewport.scale;

    this.boundaryGraphics.rect(sx, sy, sw, sh);
    this.boundaryGraphics.stroke({ color: useThemeColor.getCssVar('--primary'), width: 2 });
  }

  private drawSingleSelection(
    selectedIds: Set<string>,
    nodes: Map<string, import('@/types/nodes').SceneNode>,
    viewport: { x: number; y: number; scale: number },
  ): void {
    const id = selectedIds.values().next().value!;
    const node = nodes.get(id);
    if (!node) return;

    const world = getWorldTransform(nodes, id);
    const cx = (world.x + node.width / 2) * viewport.scale + viewport.x;
    const cy = (world.y + node.height / 2) * viewport.scale + viewport.y;
    const w = node.width * viewport.scale;
    const h = node.height * viewport.scale;
    const rad = (world.rotation * Math.PI) / 180;

    const corners = this.getRotatedCorners(cx, cy, w, h, rad);

    this.boundaryGraphics.moveTo(corners[0].x, corners[0].y);
    for (let i = 1; i < 4; i++) {
      this.boundaryGraphics.lineTo(corners[i].x, corners[i].y);
    }
    this.boundaryGraphics.closePath();
    this.boundaryGraphics.stroke({ color: SELECTION_STROKE_COLOR, width: 1 });

    const midpoints: Point[] = [];
    for (let i = 0; i < 4; i++) {
      midpoints.push({
        x: (corners[i].x + corners[(i + 1) % 4].x) / 2,
        y: (corners[i].y + corners[(i + 1) % 4].y) / 2,
      });
    }

    const handlePositions: [HandlePosition, Point][] = [
      ['nw', corners[0]], ['n', midpoints[0]], ['ne', corners[1]],
      ['e', midpoints[1]],
      ['se', corners[2]], ['s', midpoints[2]], ['sw', corners[3]],
      ['w', midpoints[3]],
    ];

    this.drawHandles(handlePositions);

    // Store corners with outward directions (nw=-1,-1  ne=+1,-1  se=+1,+1  sw=-1,+1)
    // For rotated objects, compute outward from center
    this.corners = corners.map((c) => {
      const dx = c.x - cx;
      const dy = c.y - cy;
      const len = Math.sqrt(dx * dx + dy * dy) || 1;
      return { pos: c, outX: dx / len, outY: dy / len };
    });

    const bottomMid = midpoints[2];
    this.sizeLabel.update(bottomMid.x, bottomMid.y, node.width, node.height);
  }

  private drawMultiSelection(
    selectedIds: Set<string>,
    nodes: Map<string, import('@/types/nodes').SceneNode>,
    viewport: { x: number; y: number; scale: number },
  ): void {
    for (const id of selectedIds) {
      const node = nodes.get(id);
      if (!node) continue;

      const world = getWorldTransform(nodes, id);
      const cx = (world.x + node.width / 2) * viewport.scale + viewport.x;
      const cy = (world.y + node.height / 2) * viewport.scale + viewport.y;
      const w = node.width * viewport.scale;
      const h = node.height * viewport.scale;
      const rad = (world.rotation * Math.PI) / 180;

      const corners = this.getRotatedCorners(cx, cy, w, h, rad);
      this.boundaryGraphics.moveTo(corners[0].x, corners[0].y);
      for (let i = 1; i < 4; i++) {
        this.boundaryGraphics.lineTo(corners[i].x, corners[i].y);
      }
      this.boundaryGraphics.closePath();
      this.boundaryGraphics.stroke({ color: SELECTION_STROKE_COLOR, width: 1 });
    }

    const bounds = computeCombinedBounds(nodes, selectedIds);
    const sx = bounds.x * viewport.scale + viewport.x;
    const sy = bounds.y * viewport.scale + viewport.y;
    const sw = bounds.width * viewport.scale;
    const sh = bounds.height * viewport.scale;

    this.boundaryGraphics.rect(sx, sy, sw, sh);
    this.boundaryGraphics.stroke({ color: SELECTION_STROKE_COLOR, width: 1, alpha: 0.5 });

    const corners: Point[] = [
      { x: sx, y: sy },
      { x: sx + sw, y: sy },
      { x: sx + sw, y: sy + sh },
      { x: sx, y: sy + sh },
    ];

    const midpoints: Point[] = [
      { x: sx + sw / 2, y: sy },
      { x: sx + sw, y: sy + sh / 2 },
      { x: sx + sw / 2, y: sy + sh },
      { x: sx, y: sy + sh / 2 },
    ];

    const handlePositions: [HandlePosition, Point][] = [
      ['nw', corners[0]], ['n', midpoints[0]], ['ne', corners[1]],
      ['e', midpoints[1]],
      ['se', corners[2]], ['s', midpoints[2]], ['sw', corners[3]],
      ['w', midpoints[3]],
    ];

    this.drawHandles(handlePositions);

    const centerX = sx + sw / 2;
    const centerY = sy + sh / 2;
    this.corners = corners.map((c) => {
      const dx = c.x - centerX;
      const dy = c.y - centerY;
      const len = Math.sqrt(dx * dx + dy * dy) || 1;
      return { pos: c, outX: dx / len, outY: dy / len };
    });

    this.sizeLabel.update(sx + sw / 2, sy + sh, bounds.width, bounds.height);
  }

  private getRotatedCorners(
    cx: number, cy: number,
    w: number, h: number,
    rad: number,
  ): Point[] {
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const hw = w / 2;
    const hh = h / 2;

    return [
      { x: cx + (-hw) * cos - (-hh) * sin, y: cy + (-hw) * sin + (-hh) * cos },
      { x: cx + hw * cos - (-hh) * sin, y: cy + hw * sin + (-hh) * cos },
      { x: cx + hw * cos - hh * sin, y: cy + hw * sin + hh * cos },
      { x: cx + (-hw) * cos - hh * sin, y: cy + (-hw) * sin + hh * cos },
    ];
  }

  private drawHandles(handlePositions: [HandlePosition, Point][]): void {
    const half = SELECTION_HANDLE_SIZE / 2;
    for (const [position, point] of handlePositions) {
      this.handleGraphics.rect(point.x - half, point.y - half, SELECTION_HANDLE_SIZE, SELECTION_HANDLE_SIZE);
      this.handleGraphics.fill({ color: '#ffffff' });
      this.handleGraphics.stroke({ color: SELECTION_STROKE_COLOR, width: 1 });

      this.handles.push({ position, screenX: point.x, screenY: point.y });
    }
  }

  hitTestHandles(screenX: number, screenY: number): SelectionHit {
    const hitRadius = SELECTION_HANDLE_SIZE / 2 + 2;

    for (const handle of this.handles) {
      const dx = screenX - handle.screenX;
      const dy = screenY - handle.screenY;
      if (dx * dx + dy * dy <= hitRadius * hitRadius) {
        return { type: 'handle', position: handle.position };
      }
    }

    const rotateRadius = SELECTION_HANDLE_SIZE / 2 + SELECTION_ROTATE_ZONE;
    for (const corner of this.corners) {
      const dx = screenX - corner.pos.x;
      const dy = screenY - corner.pos.y;
      const dist = dx * dx + dy * dy;
      if (dist > hitRadius * hitRadius && dist <= rotateRadius * rotateRadius) {
        // Only trigger if cursor is in the outward direction from the corner
        const len = Math.sqrt(dist);
        const dotProduct = (dx / len) * corner.outX + (dy / len) * corner.outY;
        if (dotProduct > 0.3) {
          return { type: 'rotate' };
        }
      }
    }

    return null;
  }

  destroy(): void {
    this.sizeLabel.destroy();
    this.container.destroy({ children: true });
  }
}
