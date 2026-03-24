import { screenToWorld, getParentWorldOffset } from '@repo/engine/geometry';
import { findFrameAtPoint } from '@repo/engine/scene';
import { createNode as engineCreateNode } from '@repo/engine/nodes';
import type { NodeType } from '@repo/engine/nodes';
import type { EngineContext } from '../../core/EnginePlugin';
import type { InteractionMode } from '../../types';
import { BaseInputHandler } from '../InteractionLayer';
import { MIN_SIZE } from '../../config';

type CreationMode = 'drag' | 'point-to-point' | 'click';

interface ElementConfig {
  type: NodeType;
  mode: CreationMode;
}

interface PreviewState {
  type: NodeType;
  x: number;
  y: number;
  width: number;
  height: number;
  points?: [number, number][];
}

function getElementConfig(tool: string, subTool?: string): ElementConfig | null {
  switch (tool) {
    case 'frame':
      return { type: 'frame', mode: 'drag' };
    case 'shapes':
      switch (subTool) {
        case 'rectangle':
          return { type: 'rect', mode: 'drag' };
        case 'ellipse':
          return { type: 'ellipse', mode: 'drag' };
        case 'line':
          return { type: 'line', mode: 'point-to-point' };
        case 'arrow':
          return { type: 'arrow', mode: 'point-to-point' };
        default:
          return null;
      }
    case 'text':
      return { type: 'text', mode: 'click' };
    default:
      return null;
  }
}

export class CreationHandler extends BaseInputHandler {
  readonly name = 'creation';
  readonly priority = 75;

  preview: PreviewState | null = null;
  private config: ElementConfig | null = null;
  private startX = 0;
  private startY = 0;
  private isCreating = false;

  isActiveInMode(mode: InteractionMode): boolean { return mode === 'draw' || mode === 'select'; }

  canHandle(_event: PointerEvent, _canvas: HTMLCanvasElement): boolean {
    const { activeTool } = this.context.state.getActiveTool();
    return activeTool !== 'move';
  }

  onPointerDown(event: PointerEvent, canvas: HTMLCanvasElement): void {
    const { activeTool, activeSubTool } = this.context.state.getActiveTool();
    this.config = getElementConfig(activeTool, activeSubTool);
    if (!this.config) return;

    const canvasRect = canvas.getBoundingClientRect();
    const viewport = this.context.state.getViewport();
    const worldPoint = screenToWorld(
      event.clientX - canvasRect.left,
      event.clientY - canvasRect.top,
      viewport,
    );
    this.startX = worldPoint.x;
    this.startY = worldPoint.y;

    if (this.config.mode === 'click') {
      this.createNode(worldPoint.x, worldPoint.y, 200, 24);
      return;
    }

    this.isCreating = true;
    this.preview = {
      type: this.config.type,
      x: worldPoint.x,
      y: worldPoint.y,
      width: 0,
      height: 0,
      points:
        this.config.mode === 'point-to-point'
          ? [
              [worldPoint.x, worldPoint.y],
              [worldPoint.x, worldPoint.y],
            ]
          : undefined,
    };
  }

  onPointerMove(event: PointerEvent, canvas: HTMLCanvasElement): void {
    if (!this.isCreating || !this.config || !this.preview) return;

    const canvasRect = canvas.getBoundingClientRect();
    const viewport = this.context.state.getViewport();
    const worldPoint = screenToWorld(
      event.clientX - canvasRect.left,
      event.clientY - canvasRect.top,
      viewport,
    );

    if (this.config.mode === 'drag') {
      this.preview.x = Math.min(this.startX, worldPoint.x);
      this.preview.y = Math.min(this.startY, worldPoint.y);
      this.preview.width = Math.abs(worldPoint.x - this.startX);
      this.preview.height = Math.abs(worldPoint.y - this.startY);
    } else if (this.config.mode === 'point-to-point') {
      this.preview.points = [
        [this.startX, this.startY],
        [worldPoint.x, worldPoint.y],
      ];
    }
  }

  onPointerUp(event: PointerEvent, canvas: HTMLCanvasElement): void {
    if (!this.isCreating || !this.config) {
      this.reset();
      return;
    }

    const canvasRect = canvas.getBoundingClientRect();
    const viewport = this.context.state.getViewport();
    const worldPoint = screenToWorld(
      event.clientX - canvasRect.left,
      event.clientY - canvasRect.top,
      viewport,
    );

    if (this.config.mode === 'drag') {
      const x = Math.min(this.startX, worldPoint.x);
      const y = Math.min(this.startY, worldPoint.y);
      const w = Math.abs(worldPoint.x - this.startX);
      const h = Math.abs(worldPoint.y - this.startY);

      if (w >= MIN_SIZE && h >= MIN_SIZE) {
        this.createNode(x, y, w, h);
      }
    } else if (this.config.mode === 'point-to-point') {
      const dx = worldPoint.x - this.startX;
      const dy = worldPoint.y - this.startY;

      if (Math.sqrt(dx * dx + dy * dy) >= MIN_SIZE) {
        this.createNode(
          Math.min(this.startX, worldPoint.x),
          Math.min(this.startY, worldPoint.y),
          Math.abs(dx),
          Math.abs(dy),
          [
            [0, dy >= 0 ? 0 : Math.abs(dy)],
            [Math.abs(dx), dy >= 0 ? Math.abs(dy) : 0],
          ],
        );
      }
    }

    this.reset();
  }

  private createNode(
    x: number,
    y: number,
    width: number,
    height: number,
    points?: [number, number][],
  ): void {
    if (!this.config) return;

    const state = this.context.state;
    let node;

    if (this.config.type === 'line' || this.config.type === 'arrow') {
      const startX = this.startX;
      const startY = this.startY;
      node = engineCreateNode(this.config.type, { x: 0, y: 0, width: 0, height: 0 }, {
        points: { points: points ?? [[startX, startY], [startX, startY]] },
      });
    } else if (this.config.type === 'text') {
      node = engineCreateNode('text', { x, y, width, height }, {
        text: {
          content: '',
          fontSize: 16,
          fontFamily: 'Inter',
          fontWeight: 400,
          lineHeight: 'auto',
          textAlign: 'left',
          verticalAlign: 'top',
        },
      });
    } else {
      node = engineCreateNode(this.config.type, { x, y, width, height });
    }

    // Insert node, potentially into a frame
    const graph = state.getGraph();
    const frameId = findFrameAtPoint(graph, this.startX, this.startY);

    if (frameId) {
      const offset = getParentWorldOffset(graph, frameId);
      const t = node.components.transform;
      const adjusted = {
        ...node,
        components: {
          ...node.components,
          transform: { ...t, x: t.x - offset.x, y: t.y - offset.y },
        },
      };
      state.addNode(adjusted, frameId);
    } else {
      state.addNode(node);
    }

    state.select([node.id]);
    state.setActiveTool('move');
  }

  private reset(): void {
    this.isCreating = false;
    this.preview = null;
    this.config = null;
  }

  destroy(): void {
    this.reset();
  }
}
