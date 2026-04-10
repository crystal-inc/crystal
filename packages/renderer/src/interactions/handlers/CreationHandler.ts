import { screenToWorld, getParentWorldOffset } from '@repo/engine/geometry';
import { findFrameAtPoint } from '@repo/engine/scene';
import { createNode as engineCreateNode, type NodeType } from '@repo/engine/nodes';
import type { InteractionMode } from '../../types';
import { BaseInputHandler } from '../InteractionLayer';
import { MIN_SIZE } from '../../config';
import { isKey } from '../../shortcuts/matching';

type CreationMode = 'drag' | 'point-to-point' | 'click';

interface ElementConfig {
  type: NodeType;
  mode: CreationMode;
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
      return { type: 'text', mode: 'drag' };
    default:
      return null;
  }
}

export class CreationHandler extends BaseInputHandler {
  readonly name = 'creation';
  readonly priority = 75;

  private config: ElementConfig | null = null;
  private startX = 0;
  private startY = 0;
  private isCreating = false;
  private createdNodeId: string | null = null;
  private parentFrameId: string | null = null;
  private parentOffset = { x: 0, y: 0 };
  private unsubEscape?: () => void;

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
      this.insertNode(worldPoint.x, worldPoint.y, 200, 24);
      this.finalize();
      return;
    }

    // Create real node immediately with zero size
    this.isCreating = true;
    this.insertNode(worldPoint.x, worldPoint.y, 0, 0);
    this.unsubEscape = this.context.keyboard.onKeydown(this.onKeyDown);
  }

  onPointerMove(event: PointerEvent, canvas: HTMLCanvasElement): void {
    if (!this.isCreating || !this.config || !this.createdNodeId) return;

    const canvasRect = canvas.getBoundingClientRect();
    const viewport = this.context.state.getViewport();
    const worldPoint = screenToWorld(
      event.clientX - canvasRect.left,
      event.clientY - canvasRect.top,
      viewport,
    );

    const state = this.context.state;

    if (this.config.mode === 'drag') {
      const x = Math.min(this.startX, worldPoint.x);
      const y = Math.min(this.startY, worldPoint.y);
      const width = Math.abs(worldPoint.x - this.startX);
      const height = Math.abs(worldPoint.y - this.startY);

      state.updateComponent(this.createdNodeId, 'transform', {
        x: x - this.parentOffset.x,
        y: y - this.parentOffset.y,
        width,
        height,
      });
    } else if (this.config.mode === 'point-to-point') {
      const dx = worldPoint.x - this.startX;
      const dy = worldPoint.y - this.startY;
      const minX = Math.min(0, dx);
      const minY = Math.min(0, dy);

      state.updateComponent(this.createdNodeId, 'transform', {
        x: this.startX + minX - this.parentOffset.x,
        y: this.startY + minY - this.parentOffset.y,
        width: Math.abs(dx),
        height: Math.abs(dy),
      });
      state.updateComponent(this.createdNodeId, 'points', {
        points: [
          [-minX, -minY],
          [dx - minX, dy - minY],
        ],
      });
    }
  }

  onPointerUp(event: PointerEvent, canvas: HTMLCanvasElement): void {
    if (!this.isCreating || !this.config || !this.createdNodeId) {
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

    const state = this.context.state;
    let tooSmall = false;

    if (this.config.mode === 'drag') {
      const w = Math.abs(worldPoint.x - this.startX);
      const h = Math.abs(worldPoint.y - this.startY);
      tooSmall = this.config.type === 'text'
        ? w < MIN_SIZE
        : w < MIN_SIZE || h < MIN_SIZE;
    } else if (this.config.mode === 'point-to-point') {
      const dx = worldPoint.x - this.startX;
      const dy = worldPoint.y - this.startY;
      tooSmall = Math.sqrt(dx * dx + dy * dy) < MIN_SIZE;
    }

    if (tooSmall) {
      if (this.config.type === 'text') {
        // Click without drag: set up auto-width text and enter editing
        const fontSize = 16;
        const lineHeight = fontSize * 1.2;
        state.updateComponent(this.createdNodeId, 'transform', {
          x: this.startX - this.parentOffset.x,
          y: this.startY - this.parentOffset.y,
          width: 1,
          height: lineHeight,
        });
        state.updateComponent(this.createdNodeId, 'text', { autoResize: 'width' });
        this.finalizeText();
      } else {
        state.removeNode(this.createdNodeId);
      }
    } else {
      if (this.config.type === 'text') {
        state.updateComponent(this.createdNodeId, 'text', { autoResize: 'height' });
        this.finalizeText();
      } else {
        this.finalize();
      }
    }

    this.reset();
  }

  /**
   * Creates a real node in the scene graph, potentially parented to a frame.
   */
  private insertNode(
    worldX: number,
    worldY: number,
    width: number,
    height: number,
  ): void {
    if (!this.config) return;

    const state = this.context.state;
    const graph = state.getGraph();
    let node;

    if (this.config.type === 'line' || this.config.type === 'arrow') {
      node = engineCreateNode(this.config.type, { x: 0, y: 0, width: 0, height: 0 }, {
        points: { points: [[this.startX, this.startY], [this.startX, this.startY]] },
      });
    } else if (this.config.type === 'text') {
      node = engineCreateNode('text', { x: worldX, y: worldY, width, height }, {
        text: {
          content: '',
          fontSize: 16,
          fontFamily: 'Inter',
          fontWeight: 400,
          lineHeight: 'auto',
          textAlign: 'left',
          verticalAlign: 'top',
          autoResize: 'width',
          letterSpacing: 0,
          paragraphSpacing: 0,
          textDecoration: 'none',
          textTransform: 'none',
        },
      });
    } else {
      node = engineCreateNode(this.config.type, { x: worldX, y: worldY, width, height });
    }

    // Check if we're inside a frame
    this.parentFrameId = findFrameAtPoint(graph, this.startX, this.startY);

    if (this.parentFrameId) {
      this.parentOffset = getParentWorldOffset(graph, this.parentFrameId);
      const t = node.components.transform;
      const adjusted = {
        ...node,
        components: {
          ...node.components,
          transform: { ...t, x: t.x - this.parentOffset.x, y: t.y - this.parentOffset.y },
        },
      };
      state.addNode(adjusted, this.parentFrameId);
    } else {
      this.parentOffset = { x: 0, y: 0 };
      state.addNode(node);
    }

    this.createdNodeId = node.id;
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    if (isKey(e, 'escape')) {
      e.stopPropagation();
      this.cancelCreation();
    }
  };

  private cancelCreation(): void {
    if (this.createdNodeId) {
      this.context.state.removeNode(this.createdNodeId);
    }
    this.reset();
  }

  private finalize(): void {
    if (!this.createdNodeId) return;
    this.context.state.select([this.createdNodeId]);
    this.context.state.setActiveTool('move');
  }

  private finalizeText(): void {
    if (!this.createdNodeId) return;
    this.context.state.select([this.createdNodeId]);
    this.context.state.setActiveTool('move');
    this.context.textEditing?.enterEditing(this.createdNodeId);
  }

  private reset(): void {
    this.unsubEscape?.();
    this.unsubEscape = undefined;
    this.isCreating = false;
    this.config = null;
    this.createdNodeId = null;
    this.parentFrameId = null;
    this.parentOffset = { x: 0, y: 0 };
  }

  destroy(): void {
    // If we're mid-creation, remove the incomplete node
    if (this.createdNodeId) {
      this.context.state.removeNode(this.createdNodeId);
    }
    this.reset();
  }
}
