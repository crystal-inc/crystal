// packages/renderer/src/rendering/SelectionRenderer.ts
import { Container, Graphics, Text } from 'pixi.js';
import type { EngineContext } from '../core/EnginePlugin';
import { BaseRenderer } from './RenderingLayer';
import type { DirtyFlags } from '../types';
import { computeCombinedBounds, type Point, type HandlePosition } from '@repo/engine/geometry';
import { hasComponent, type BaseNode } from '@repo/engine/nodes';
import type { SceneGraphLike } from '@repo/engine/scene';
import {
  SELECTION_HANDLE_SIZE,
  SELECTION_ROTATE_ZONE,
  CONTAINER_LABEL_FONT_SIZE,
} from '../config';
import { SizeLabel } from './helpers/SizeLabel';
import { getEffectiveLocalSize, getEffectiveWorldTransform } from '../core/effectiveTransform';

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

export class SelectionRenderer extends BaseRenderer {
  readonly name = 'selection';
  readonly container = new Container();
  private boundaryGraphics!: Graphics;
  /**
   * Dedicated Graphics for the multi-selection combined bounding box.
   * Separate from `boundaryGraphics` so the per-node outlines (drawn lighter)
   * and the combined bbox (drawn at full alpha) keep independent styling, and
   * so tests can assert the combined-bbox rect in isolation.
   */
  private combinedBoxGraphics!: Graphics;
  private handleGraphics!: Graphics;
  private sizeLabel!: SizeLabel;
  private nameLabel!: Text;
  private handles: HandleInfo[] = [];
  /** Each corner with its outward direction (away from bounding box center) */
  private corners: { pos: Point; outX: number; outY: number }[] = [];
  /** Last frame/section ids whose labels we tinted with the selection
   *  color, so we can untint them on deselect. */
  private prevLabelTintedIds = new Set<string>();

  init(context: EngineContext): void {
    super.init(context);
    this.boundaryGraphics = new Graphics();
    this.combinedBoxGraphics = new Graphics();
    this.handleGraphics = new Graphics();
    this.sizeLabel = new SizeLabel();
    this.sizeLabel.init(context);
    this.nameLabel = new Text({
      text: '',
      style: {
        fontSize: CONTAINER_LABEL_FONT_SIZE,
        fontFamily: 'Inter, sans-serif',
      },
    });
    this.nameLabel.visible = false;
    this.container.addChild(this.boundaryGraphics);
    this.container.addChild(this.combinedBoxGraphics);
    this.container.addChild(this.handleGraphics);
    this.container.addChild(this.sizeLabel.graphics);
    this.container.addChild(this.sizeLabel.text);
    this.container.addChild(this.nameLabel);
    this.container.interactive = false;
    context.layers.ui.addChild(this.container);
  }

  shouldUpdate(dirty: DirtyFlags): boolean {
    return dirty.selection || dirty.viewport || dirty.nodes.size > 0 || dirty.background || dirty.presence;
  }

  update(_dirty: DirtyFlags): void {
    this.boundaryGraphics.clear();
    this.combinedBoxGraphics.clear();
    this.handleGraphics.clear();
    this.sizeLabel.hide();
    this.nameLabel.visible = false;
    this.handles = [];
    this.corners = [];

    const { selectedIds, dropTargetFrameId } = this.context.state.getSelection();
    const graph = this.context.state.getGraph();
    const viewport = this.context.state.getViewport();
    const { selectionColor, primaryColor } = this.context.state.getTheme();

    this.syncContainerLabelTints(selectedIds, graph);

    if (dropTargetFrameId) {
      this.drawDropTarget(dropTargetFrameId, graph, viewport, primaryColor);
    }

    if (selectedIds.size === 1) {
      this.drawSingleSelection(selectedIds, graph, viewport, selectionColor);
    } else if (selectedIds.size > 1) {
      this.drawMultiSelection(selectedIds, graph, viewport, selectionColor);
    }
  }

  private drawDropTarget(
    frameId: string,
    graph: SceneGraphLike,
    viewport: { x: number; y: number; scale: number },
    selectionColor: number,
  ): void {
    const node = graph.getNode(frameId);
    if (!node) return;

    const world = getEffectiveWorldTransform(graph, this.context.worldTransformCache, this.context.presence, frameId);
    const size = getEffectiveLocalSize(graph, this.context.presence, frameId) ?? node.components.transform;
    const sx = world.x * viewport.scale + viewport.x;
    const sy = world.y * viewport.scale + viewport.y;
    const sw = size.width * viewport.scale;
    const sh = size.height * viewport.scale;

    this.boundaryGraphics.rect(sx, sy, sw, sh);
    this.boundaryGraphics.stroke({ color: selectionColor, width: 2 });
  }

  private drawSingleSelection(
    selectedIds: Set<string>,
    graph: SceneGraphLike,
    viewport: { x: number; y: number; scale: number },
    selectionColor: number,
  ): void {
    const id = selectedIds.values().next().value!;
    const node = graph.getNode(id);
    if (!node) return;

    const size = getEffectiveLocalSize(graph, this.context.presence, id) ?? node.components.transform;
    const { width, height } = size;
    const world = getEffectiveWorldTransform(graph, this.context.worldTransformCache, this.context.presence, id);
    const cx = (world.x + width / 2) * viewport.scale + viewport.x;
    const cy = (world.y + height / 2) * viewport.scale + viewport.y;
    const w = width * viewport.scale;
    const h = height * viewport.scale;
    const rad = (world.rotation * Math.PI) / 180;

    const corners = this.getRotatedCorners(cx, cy, w, h, rad) as [Point, Point, Point, Point];

    this.boundaryGraphics.moveTo(corners[0].x, corners[0].y);
    for (let i = 1; i < 4; i++) {
      this.boundaryGraphics.lineTo(corners[i]!.x, corners[i]!.y);
    }
    this.boundaryGraphics.closePath();
    this.boundaryGraphics.stroke({ color: selectionColor, width: 1 });

    const midpoints: [Point, Point, Point, Point] = [
      {
        x: (corners[0].x + corners[1].x) / 2,
        y: (corners[0].y + corners[1].y) / 2,
      },
      {
        x: (corners[1].x + corners[2].x) / 2,
        y: (corners[1].y + corners[2].y) / 2,
      },
      {
        x: (corners[2].x + corners[3].x) / 2,
        y: (corners[2].y + corners[3].y) / 2,
      },
      {
        x: (corners[3].x + corners[0].x) / 2,
        y: (corners[3].y + corners[0].y) / 2,
      },
    ];

    const allHandles: [HandlePosition, Point][] = [
      ['nw', corners[0]], ['n', midpoints[0]], ['ne', corners[1]],
      ['e', midpoints[1]],
      ['se', corners[2]], ['s', midpoints[2]], ['sw', corners[3]],
      ['w', midpoints[3]],
    ];

    const handlePositions = this.filterHandlesForNode(node, allHandles);
    this.drawHandles(handlePositions, selectionColor);

    this.corners = corners.map((c) => {
      const dx = c.x - cx;
      const dy = c.y - cy;
      const len = Math.sqrt(dx * dx + dy * dy) || 1;
      return { pos: c, outX: dx / len, outY: dy / len };
    });

    const bottomMid = midpoints[2];
    this.sizeLabel.update(bottomMid.x, bottomMid.y, width, height);
    // Frame/section labels are owned by the shape itself and recolored by
    // syncContainerLabelTints; no extra nameLabel needed here.
  }

  /**
   * Tint container labels (frame, section) with the selection color while
   * their node is selected, and revert previously-tinted labels back to the
   * muted default when they're deselected. Other node types are no-ops via
   * BaseShape.setLabelSelected.
   */
  private syncContainerLabelTints(
    selectedIds: ReadonlySet<string>,
    graph: SceneGraphLike,
  ): void {
    const nodeSync = this.context.getPlugin<{ getShape(id: string): { setLabelSelected(s: boolean): void } | undefined }>('nodeSync');
    if (!nodeSync) return;

    for (const id of this.prevLabelTintedIds) {
      if (!selectedIds.has(id)) {
        nodeSync.getShape(id)?.setLabelSelected(false);
      }
    }
    this.prevLabelTintedIds.clear();

    for (const id of selectedIds) {
      const node = graph.getNode(id);
      if (!node) continue;
      if (node.type !== 'frame' && node.type !== 'section') continue;
      if (hasComponent(node, 'componentSet')) continue;
      nodeSync.getShape(id)?.setLabelSelected(true);
      this.prevLabelTintedIds.add(id);
    }
  }

  private drawMultiSelection(
    selectedIds: Set<string>,
    graph: SceneGraphLike,
    viewport: { x: number; y: number; scale: number },
    selectionColor: number,
  ): void {
    // Two passes:
    //   1) per-node light outlines — uses effective (presence-aware) transforms
    //      so each outline tracks NodeSyncRenderer during gestures. While a
    //      gesture is live, we also accumulate a world-space AABB from the
    //      same rotated corners so the combined bbox tracks the live drag.
    //   2) combined bbox + handles + size label — drawn into combinedBoxGraphics
    //      (separate Graphics instance) so the multi-bbox stays decoupled from
    //      the per-node strokes.
    //
    // When no node has a presence override, we fall back to the engine's
    // `computeCombinedBounds(graph, ids)` so the math is sourced from the same
    // place align/distribute and TransformInteraction use — a single source of
    // truth for "what the multi-bbox is".
    const presenceActive = this.context.presence.getLocalPresence() !== null;
    let worldMinX = Infinity, worldMinY = Infinity, worldMaxX = -Infinity, worldMaxY = -Infinity;

    for (const id of selectedIds) {
      const node = graph.getNode(id);
      if (!node) continue;

      const size = getEffectiveLocalSize(graph, this.context.presence, id) ?? node.components.transform;
      const { width, height } = size;
      const world = getEffectiveWorldTransform(graph, this.context.worldTransformCache, this.context.presence, id);
      const cx = (world.x + width / 2) * viewport.scale + viewport.x;
      const cy = (world.y + height / 2) * viewport.scale + viewport.y;
      const w = width * viewport.scale;
      const h = height * viewport.scale;
      const rad = (world.rotation * Math.PI) / 180;

      const corners = this.getRotatedCorners(cx, cy, w, h, rad) as [Point, Point, Point, Point];
      this.boundaryGraphics.moveTo(corners[0].x, corners[0].y);
      for (let i = 1; i < 4; i++) {
        this.boundaryGraphics.lineTo(corners[i]!.x, corners[i]!.y);
      }
      this.boundaryGraphics.closePath();
      // Per-node outlines drawn lighter than the combined bbox so the
      // combined bbox reads as the primary selection chrome.
      this.boundaryGraphics.stroke({ color: selectionColor, width: 1, alpha: 0.5 });

      if (presenceActive) {
        // Accumulate world-space AABB from the same rotated corners so the
        // combined bbox tracks live presence overrides during gestures.
        const cosA = Math.cos(rad);
        const sinA = Math.sin(rad);
        const hw = width / 2;
        const hh = height / 2;
        const wcx = world.x + width / 2;
        const wcy = world.y + height / 2;
        const worldCorners: Point[] = [
          { x: wcx + (-hw) * cosA - (-hh) * sinA, y: wcy + (-hw) * sinA + (-hh) * cosA },
          { x: wcx + hw * cosA - (-hh) * sinA, y: wcy + hw * sinA + (-hh) * cosA },
          { x: wcx + hw * cosA - hh * sinA, y: wcy + hw * sinA + hh * cosA },
          { x: wcx + (-hw) * cosA - hh * sinA, y: wcy + (-hw) * sinA + hh * cosA },
        ];
        for (const c of worldCorners) {
          if (c.x < worldMinX) worldMinX = c.x;
          if (c.y < worldMinY) worldMinY = c.y;
          if (c.x > worldMaxX) worldMaxX = c.x;
          if (c.y > worldMaxY) worldMaxY = c.y;
        }
      }
    }

    const bounds = presenceActive
      ? { x: worldMinX, y: worldMinY, width: worldMaxX - worldMinX, height: worldMaxY - worldMinY }
      : computeCombinedBounds(graph, selectedIds);

    if (!Number.isFinite(bounds.x) || !Number.isFinite(bounds.y)) return;

    const sx = bounds.x * viewport.scale + viewport.x;
    const sy = bounds.y * viewport.scale + viewport.y;
    const sw = bounds.width * viewport.scale;
    const sh = bounds.height * viewport.scale;

    this.combinedBoxGraphics.rect(sx, sy, sw, sh);
    this.combinedBoxGraphics.stroke({ color: selectionColor, width: 1 });

    const corners: [Point, Point, Point, Point] = [
      { x: sx, y: sy },
      { x: sx + sw, y: sy },
      { x: sx + sw, y: sy + sh },
      { x: sx, y: sy + sh },
    ];

    const midpoints: [Point, Point, Point, Point] = [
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

    this.drawHandles(handlePositions, selectionColor);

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

  private filterHandlesForNode(
    node: BaseNode,
    handles: [HandlePosition, Point][],
  ): [HandlePosition, Point][] {
    if (!hasComponent(node, 'text')) return handles;
    const autoResize = node.components.text?.autoResize ?? 'width';
    if (autoResize === 'fixed') return handles;

    const SIDE: HandlePosition[] = ['e', 'w'];
    const SIDE_AND_CORNER: HandlePosition[] = ['e', 'w', 'nw', 'ne', 'se', 'sw'];
    const allowed = autoResize === 'width' ? SIDE : SIDE_AND_CORNER;

    return handles.filter(([pos]) => allowed.includes(pos));
  }

  private drawHandles(handlePositions: [HandlePosition, Point][], selectionColor: number): void {
    const half = SELECTION_HANDLE_SIZE / 2;
    for (const [position, point] of handlePositions) {
      this.handleGraphics.rect(point.x - half, point.y - half, SELECTION_HANDLE_SIZE, SELECTION_HANDLE_SIZE);
      this.handleGraphics.fill({ color: '#ffffff' });
      this.handleGraphics.stroke({ color: selectionColor, width: 1 });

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
    this.nameLabel.destroy();
    this.container.destroy({ children: true });
  }
}
