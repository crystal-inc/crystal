import { screenToWorld, getParentWorldOffset } from '@repo/engine/geometry';
import { findFrameAtPoint } from '@repo/engine/scene';
import { canAcceptChildInGraph, createNode as engineCreateNode, getCreationConfigByType, getEditingConfigByType, type NodeType } from '@repo/engine/nodes';
import { maybeAbsorbAfterPlace } from '@repo/engine/operations';
import type { InteractionMode } from '../../types';
import { BaseInputHandler } from '../InteractionLayer';
import { MIN_SIZE } from '../../config';
import { isKey } from '../../shortcuts/matching';
import { DragTracker } from '../helpers/DragTracker';

type CreationMode = 'drag' | 'point-to-point' | 'click';

interface ElementConfig {
  type: NodeType;
  mode: CreationMode;
}

function getElementConfig(tool: string, subTool?: string): ElementConfig | null {
  const type = resolveNodeType(tool, subTool);
  if (!type) return null;
  return { type, mode: getCreationConfigByType(type).mode };
}

function resolveNodeType(tool: string, subTool?: string): NodeType | null {
  switch (tool) {
    case 'frame': return subTool === 'slice' ? 'slice' : 'frame';
    case 'shapes':
      switch (subTool) {
        case 'rect':    return 'rect';
        case 'ellipse': return 'ellipse';
        case 'line':    return 'line';
        case 'arrow':   return 'arrow';
        default:        return null;
      }
    case 'section': return 'section';
    case 'text': return 'text';
    default: return null;
  }
}

export class CreationHandler extends BaseInputHandler {
  readonly name = 'creation';
  readonly priority = 75;

  private readonly tracker = new DragTracker();
  private config: ElementConfig | null = null;
  private startX = 0;
  private startY = 0;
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
    if (!this.config) {
      console.log('[text-create] onPointerDown — no config for tool, bailing', { activeTool, activeSubTool });
      return;
    }

    const canvasRect = canvas.getBoundingClientRect();
    const viewport = this.context.state.getViewport();
    const worldPoint = screenToWorld(
      event.clientX - canvasRect.left,
      event.clientY - canvasRect.top,
      viewport,
    );
    console.log('[text-create] onPointerDown', { activeTool, activeSubTool, type: this.config.type, mode: this.config.mode, worldPoint });
    this.startX = worldPoint.x;
    this.startY = worldPoint.y;

    if (this.config.mode === 'click') {
      this.insertNode(worldPoint.x, worldPoint.y, 200, 24);
      this.finalize();
      return;
    }

    // Defer node insertion until the pointer actually crosses the drag threshold.
    // A plain click must not leave behind a flashed-and-removed ghost node.
    this.tracker.begin(worldPoint);
    this.unsubEscape = this.context.keyboard.onKeydown(this.onKeyDown);
  }

  onPointerMove(event: PointerEvent, canvas: HTMLCanvasElement): void {
    if (!this.config || !this.tracker.isActive) return;

    const canvasRect = canvas.getBoundingClientRect();
    const viewport = this.context.state.getViewport();
    const worldPoint = screenToWorld(
      event.clientX - canvasRect.left,
      event.clientY - canvasRect.top,
      viewport,
    );

    const drag = this.tracker.update(worldPoint);
    if (!drag?.pastThreshold) return;

    // First time past threshold → lazily create the node.
    if (!this.createdNodeId) {
      console.log('[text-create] first move past threshold — inserting node');
      this.insertNode(this.startX, this.startY, 0, 0);
    }
    if (!this.createdNodeId) return;

    const state = this.context.state;

    if (this.config.mode === 'drag') {
      const x = Math.min(this.startX, worldPoint.x);
      const y = Math.min(this.startY, worldPoint.y);
      // Clamp to MIN_SIZE — guarantees a visible shape even on pure
      // horizontal/vertical drags where one dimension would otherwise be 0.
      const width = Math.max(MIN_SIZE, Math.abs(worldPoint.x - this.startX));
      const height = Math.max(MIN_SIZE, Math.abs(worldPoint.y - this.startY));

      console.log('[text-create] drag-update', { phase: 'drag-update', x, y, width, height });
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

  onPointerUp(_event: PointerEvent, _canvas: HTMLCanvasElement): void {
    console.log('[text-create] onPointerUp', { createdNodeId: this.createdNodeId, configType: this.config?.type, hasConfig: !!this.config });
    if (!this.config || !this.tracker.isActive) {
      this.reset();
      return;
    }

    // No drag happened → treat as a plain click.
    // Text tool: click-to-create auto-width text at the click point and enter editing.
    // Everything else: do nothing (click creates nothing — threshold wasn't crossed).
    if (!this.createdNodeId) {
      if (getEditingConfigByType(this.config.type).textEditable) {
        console.log('[text-create] click-create: inserting text node + auto-width');
        const fontSize = 16;
        const lineHeight = fontSize * 1.2;
        this.insertNode(this.startX, this.startY, 1, lineHeight);
        if (this.createdNodeId) {
          this.context.state.updateComponent(this.createdNodeId, 'text', { autoResize: 'auto-width' });
          this.finalizeText();
        }
      }
      this.reset();
      return;
    }

    // Drag happened — finalize. The drag threshold already guaranteed a real
    // drag (not a click), so no size check is needed.
    if (getEditingConfigByType(this.config.type).textEditable) {
      // drag-create locks the box size to what the user drew.
      console.log('[text-create] drag-create: setting autoResize=fixed + finalizing');
      this.context.state.updateComponent(this.createdNodeId, 'text', { autoResize: 'fixed' });
      this.finalizeText();
    } else {
      this.finalize();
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

    if (getCreationConfigByType(this.config.type).mode === 'point-to-point') {
      node = engineCreateNode(this.config.type, {
        transform: { x: 0, y: 0, width: 0, height: 0 },
        points: { points: [[this.startX, this.startY], [this.startX, this.startY]] },
      });
    } else if (getEditingConfigByType(this.config.type).textEditable) {
      // Text-component defaults (preset-backed PM doc, autoResize, etc.) are
      // populated by engineCreateNode via getNodeDefaults('text').
      node = engineCreateNode('text', {
        transform: { x: worldX, y: worldY, width, height },
      });
    } else {
      node = engineCreateNode(this.config.type, {
        transform: { x: worldX, y: worldY, width, height },
      });
    }

    // Check if we're inside a frame, but only parent into it when the guard
    // rules allow this child type there (e.g. slice must live at root).
    const candidateParentId = findFrameAtPoint(graph, this.startX, this.startY);
    const candidateParent = candidateParentId ? graph.getNode(candidateParentId) : null;
    this.parentFrameId =
      candidateParent && canAcceptChildInGraph(graph, candidateParent, node) ? candidateParentId : null;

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
    maybeAbsorbAfterPlace(this.context.state.getGraph(), this.createdNodeId);
    this.context.state.select([this.createdNodeId]);
    this.context.state.setActiveTool('move');
  }

  private finalizeText(): void {
    if (!this.createdNodeId) return;
    console.log('[text-create] finalizeText', { phase: 'finalizeText', nodeId: this.createdNodeId, hasTextEditing: !!this.context.textEditing });
    maybeAbsorbAfterPlace(this.context.state.getGraph(), this.createdNodeId);
    this.context.state.select([this.createdNodeId]);
    this.context.state.setActiveTool('move');
    this.context.textEditing?.enterEditing(this.createdNodeId);
  }

  private reset(): void {
    this.unsubEscape?.();
    this.unsubEscape = undefined;
    this.tracker.end();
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
