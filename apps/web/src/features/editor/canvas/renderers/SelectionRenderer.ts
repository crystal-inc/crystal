import { Container, Graphics } from 'pixi.js';
import { useSelectionStore } from '@/store/selection';
import { useSceneStore } from '@/store/scene';
import { useViewportStore } from '@/store/viewport';
import { getWorldTransform } from '@/utils/worldTransform';
import { computeCombinedBounds, type HandlePosition } from '@/utils/transformMath';
import type { Point } from '@/types/geometry';

const HANDLE_SIZE = 8;
const ROTATE_ZONE = 10;
const STROKE_COLOR = '#2196F3';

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
  private handles: HandleInfo[] = [];
  private cornerPositions: Point[] = [];

  constructor() {
    this.boundaryGraphics = new Graphics();
    this.handleGraphics = new Graphics();
    this.container.addChild(this.boundaryGraphics);
    this.container.addChild(this.handleGraphics);
    this.container.interactive = false;
  }

  update(): void {
    this.boundaryGraphics.clear();
    this.handleGraphics.clear();
    this.handles = [];
    this.cornerPositions = [];

    const selectedIds = useSelectionStore.getState().selectedIds;
    if (selectedIds.size === 0) return;

    const nodes = useSceneStore.getState().nodes;
    const viewport = useViewportStore.getState();

    if (selectedIds.size === 1) {
      this.drawSingleSelection(selectedIds, nodes, viewport);
    } else {
      this.drawMultiSelection(selectedIds, nodes, viewport);
    }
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
    this.boundaryGraphics.stroke({ color: STROKE_COLOR, width: 1 });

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
    this.cornerPositions = [...corners];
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
      this.boundaryGraphics.stroke({ color: STROKE_COLOR, width: 1 });
    }

    const bounds = computeCombinedBounds(nodes, selectedIds);
    const sx = bounds.x * viewport.scale + viewport.x;
    const sy = bounds.y * viewport.scale + viewport.y;
    const sw = bounds.width * viewport.scale;
    const sh = bounds.height * viewport.scale;

    this.boundaryGraphics.rect(sx, sy, sw, sh);
    this.boundaryGraphics.stroke({ color: STROKE_COLOR, width: 1, alpha: 0.5 });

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
    this.cornerPositions = [...corners];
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
    const half = HANDLE_SIZE / 2;
    for (const [position, point] of handlePositions) {
      this.handleGraphics.rect(point.x - half, point.y - half, HANDLE_SIZE, HANDLE_SIZE);
      this.handleGraphics.fill({ color: '#ffffff' });
      this.handleGraphics.stroke({ color: STROKE_COLOR, width: 1 });

      this.handles.push({ position, screenX: point.x, screenY: point.y });
    }
  }

  hitTestHandles(screenX: number, screenY: number): SelectionHit {
    const hitRadius = HANDLE_SIZE / 2 + 2;

    for (const handle of this.handles) {
      const dx = screenX - handle.screenX;
      const dy = screenY - handle.screenY;
      if (dx * dx + dy * dy <= hitRadius * hitRadius) {
        return { type: 'handle', position: handle.position };
      }
    }

    const rotateRadius = HANDLE_SIZE / 2 + ROTATE_ZONE;
    for (const corner of this.cornerPositions) {
      const dx = screenX - corner.x;
      const dy = screenY - corner.y;
      const dist = dx * dx + dy * dy;
      if (dist > hitRadius * hitRadius && dist <= rotateRadius * rotateRadius) {
        return { type: 'rotate' };
      }
    }

    return null;
  }

  destroy(): void {
    this.container.destroy({ children: true });
  }
}
