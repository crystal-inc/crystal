import { screenToWorld } from '@repo/engine/geometry';
import {
  canAcceptChildInGraph,
  cloneNode,
  createNode,
  type BaseNode,
  type PathVertex,
} from '@repo/engine/nodes';
import { computeVertexBounds, normalizeVertices } from '@repo/engine/paths';
import type { InteractionMode } from '../../types';
import {
  BaseInputHandler,
  type EscapeContext,
  type EscapeResolution,
  type InteractionCancelReason,
} from '../InteractionLayer';
import { StagedPathCreation } from '../StagedPathCreation';
import { nodeSceneTarget } from '@repo/engine/scene';
import {
  autoLayoutWorldAffine,
  findCanvasInsertionTarget,
} from '../../render-core/chrome/AutoLayoutInsertionPreview';
import { effectiveSceneGraph } from '../../rendering/helpers/effectiveSceneGraph';
import {
  parentPlacement,
  type ParentPlacement,
} from '../helpers/parentPlacement';

export class PencilCreationHandler extends BaseInputHandler {
  readonly name = 'pencil-creation';
  readonly priority = 80;

  private rawPoints: [number, number][] = [];
  private drawing = false;
  private parentFrameId: string | null = null;
  private placement: ParentPlacement | null = null;
  private draftNode: BaseNode | null = null;
  private creation: StagedPathCreation | null = null;

  isActiveInMode(mode: InteractionMode): boolean {
    return mode === 'draw' || mode === 'select';
  }

  isInteractionActive(): boolean {
    return this.drawing;
  }

  canHandle(_event: PointerEvent, _canvas: HTMLCanvasElement): boolean {
    const { activeTool, activeSubTool } = this.context.state.getActiveTool();
    return activeTool === 'pen' && activeSubTool === 'pencil';
  }

  clickAction(): 'create-element' {
    return 'create-element';
  }

  onPointerDown(event: PointerEvent, canvas: HTMLCanvasElement): void {
    this.cancelDrawing();
    const worldPoint = this.toWorld(event, canvas);
    const graph = this.context.state.getGraph();
    this.drawing = true;
    this.rawPoints = [];
    const draftNode = createNode('path', {
      transform: { x: 0, y: 0, width: 1, height: 1, rotation: 0 },
    });
    this.draftNode = draftNode;
    const insertionGraph = effectiveSceneGraph(graph, this.context.localScene);
    this.parentFrameId = findCanvasInsertionTarget(
      this.context,
      insertionGraph,
      worldPoint,
      {
        accepts: (parent, scene) =>
          canAcceptChildInGraph(scene, parent, draftNode),
      },
    );
    this.placement = parentPlacement(insertionGraph, this.parentFrameId, (id) =>
      autoLayoutWorldAffine(this.context, insertionGraph, id),
    );
    this.creation = new StagedPathCreation({
      localScene: this.context.localScene,
      presence: this.context.presence,
      state: this.context.state,
      owner: Symbol('pencil-creation'),
      tool: 'pencil',
    });
    const local = this.placement!.toLocal(worldPoint);
    this.rawPoints.push([local.x, local.y]);
  }

  onPointerMove(event: PointerEvent, canvas: HTMLCanvasElement): void {
    if (!this.drawing) return;
    const worldPoint = this.toWorld(event, canvas);
    const local = this.placement!.toLocal(worldPoint);
    this.rawPoints.push([local.x, local.y]);
    this.projectPath();
  }

  async onPointerUp(
    _event: PointerEvent,
    _canvas: HTMLCanvasElement,
  ): Promise<void> {
    return this.finishStroke(true);
  }

  onEscape(_context: EscapeContext): EscapeResolution {
    return {
      handled: true,
      releasePointer: true,
      task: this.finishStroke(false),
    };
  }

  private async finishStroke(returnToMove: boolean): Promise<void> {
    if (!this.drawing) return;
    if (this.rawPoints.length < 2) {
      this.cancelDrawing();
      return;
    }
    this.projectPath();
    const creation = this.creation;
    this.reset();
    const node = await creation?.commit('Create path');
    if (!node) return;
    this.context.state.select([nodeSceneTarget(node.id)]);
    if (returnToMove) this.context.state.setActiveTool('move');
  }

  onCancel(_reason: InteractionCancelReason): void {
    this.cancelDrawing();
  }

  private projectPath(): void {
    const node = this.buildPathNode();
    if (node) this.creation?.preview(node, this.parentFrameId);
  }

  private buildPathNode(): BaseNode | null {
    if (!this.draftNode || this.rawPoints.length === 0) return null;
    const vertices: PathVertex[] = this.rawPoints.map(([x, y]) => ({
      x,
      y,
      handleIn: null,
      handleOut: null,
      vertexType: 'straight',
    }));
    const bounds = computeVertexBounds(vertices);
    const node = cloneNode(this.draftNode, 'variant');
    node.components.transform = {
      x: bounds.minX,
      y: bounds.minY,
      width: Math.max(bounds.maxX - bounds.minX, 1),
      height: Math.max(bounds.maxY - bounds.minY, 1),
      rotation: 0,
    };
    node.components.path = {
      subPaths: [
        { vertices: normalizeVertices(vertices, bounds), closed: false },
      ],
      fillRule: 'nonzero',
    };
    return node;
  }

  private cancelDrawing(): void {
    this.creation?.cancel();
    this.reset();
  }

  private reset(): void {
    this.rawPoints = [];
    this.drawing = false;
    this.parentFrameId = null;
    this.placement = null;
    this.draftNode = null;
    this.creation = null;
  }

  private toWorld(event: PointerEvent, canvas: HTMLCanvasElement) {
    const rect = canvas.getBoundingClientRect();
    const viewport = this.context.state.getViewport();
    return screenToWorld(
      event.clientX - rect.left,
      event.clientY - rect.top,
      viewport,
    );
  }

  destroy(): void {
    this.cancelDrawing();
  }
}
