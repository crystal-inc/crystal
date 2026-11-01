import {
  IDENTITY_AFFINE,
  invertAffine,
  mapAffineVector,
  snapSegmentEndpoint,
  screenDistanceToWorld,
  screenToWorld,
} from '@repo/engine/geometry';
import {
  canAcceptChildInGraph,
  cloneNode,
  createNode,
  type BaseNode,
  type PathVertex,
} from '@repo/engine/nodes';
import { computeVertexBounds, normalizeVertices } from '@repo/engine/paths';
import type { InteractionMode } from '../../types';
import { LINE_ANGLE_SNAP_DEGREES } from '../../config';
import {
  CONNECT_DIST,
  type PenPreviewState,
} from '../../render-core/chrome/penChromeTypes';
import { isKey } from '../../shortcuts/matching';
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

interface SubPath {
  readonly vertices: PathVertex[];
  readonly closed: boolean;
}

function straightVertex(x: number, y: number): PathVertex {
  return { x, y, handleIn: null, handleOut: null, vertexType: 'straight' };
}

export class PenCreationHandler extends BaseInputHandler {
  readonly name = 'pen-creation';
  readonly priority = 80;

  private drawing = false;
  private completedSubPaths: SubPath[] = [];
  private currentVertices: PathVertex[] = [];
  private draftNode: BaseNode | null = null;
  private creation: StagedPathCreation | null = null;
  private parentFrameId: string | null = null;
  private placement: ParentPlacement | null = null;
  private parentWorldAffine = IDENTITY_AFFINE;
  private dragStartPoint: { x: number; y: number } | null = null;
  private isDragging = false;
  private cursorWorld: { x: number; y: number } | null = null;
  private unsubscribeKeys?: () => void;

  getPenPreviewState(): PenPreviewState | null {
    if (!this.drawing) return null;
    return {
      vertices: this.currentVertices,
      completedSubPaths: this.completedSubPaths,
      cursorWorld: this.cursorWorld,
      parentWorldAffine: this.parentWorldAffine,
    };
  }

  isActiveInMode(mode: InteractionMode): boolean {
    return mode === 'draw' || mode === 'select';
  }

  isInteractionActive(): boolean {
    return this.drawing;
  }

  canHandle(_event: PointerEvent, _canvas: HTMLCanvasElement): boolean {
    if (this.drawing) return true;
    const { activeTool, activeSubTool } = this.context.state.getActiveTool();
    return activeTool === 'pen' && activeSubTool === 'pen';
  }

  clickAction(): 'create-element' {
    return 'create-element';
  }

  onPointerDown(
    event: PointerEvent,
    canvas: HTMLCanvasElement,
  ): void | Promise<void> {
    const worldPoint = this.toWorld(event, canvas);
    if (!this.drawing) this.startDrawing(worldPoint);

    this.dragStartPoint = worldPoint;
    this.isDragging = false;
    this.cursorWorld = worldPoint;

    const local = this.placement!.toLocal(worldPoint);
    const localX = local.x;
    const localY = local.y;
    if (this.shouldCloseAt(localX, localY)) {
      this.completedSubPaths.push({
        vertices: [...this.currentVertices],
        closed: true,
      });
      this.currentVertices = [];
      this.projectPath();
      return this.finishPath(true);
    }

    this.currentVertices.push(straightVertex(localX, localY));
    this.projectPath();
  }

  onPointerMove(event: PointerEvent, canvas: HTMLCanvasElement): void {
    if (!this.drawing) return;
    const worldPoint = this.toWorld(event, canvas);
    this.cursorWorld = worldPoint;

    if (!this.dragStartPoint) {
      return;
    }

    const dx = worldPoint.x - this.dragStartPoint.x;
    const dy = worldPoint.y - this.dragStartPoint.y;
    if (Math.hypot(dx, dy) > 2) this.isDragging = true;
    if (!this.isDragging) {
      return;
    }

    const last = this.currentVertices[this.currentVertices.length - 1];
    if (!last) return;
    let handleOutX = dx;
    let handleOutY = dy;
    if (event.shiftKey) {
      const handle = snapSegmentEndpoint(
        { x: 0, y: 0 },
        { x: dx, y: dy },
        LINE_ANGLE_SNAP_DEGREES,
      );
      handleOutX = handle.x;
      handleOutY = handle.y;
    }
    const localHandle = mapAffineVector(invertAffine(this.parentWorldAffine), {
      x: handleOutX,
      y: handleOutY,
    });
    last.handleOut = localHandle;
    if (event.altKey) {
      last.handleIn = null;
      last.vertexType = 'disconnected';
    } else {
      last.handleIn = { x: -localHandle.x, y: -localHandle.y };
      last.vertexType = 'mirrored';
    }
    this.projectPath();
  }

  onPointerUp(_event: PointerEvent, _canvas: HTMLCanvasElement): void {
    this.dragStartPoint = null;
    this.isDragging = false;
  }

  onCancel(_reason: InteractionCancelReason): void {
    this.cancelDrawing();
  }

  private shouldCloseAt(x: number, y: number): boolean {
    if (this.currentVertices.length < 2) return false;
    const first = this.currentVertices[0]!;
    const distance = screenDistanceToWorld(
      CONNECT_DIST,
      this.context.state.getViewport(),
    );
    const firstWorld = this.placement!.toWorld(first);
    const candidateWorld = this.placement!.toWorld({ x, y });
    return (
      Math.hypot(
        candidateWorld.x - firstWorld.x,
        candidateWorld.y - firstWorld.y,
      ) < distance
    );
  }

  private startDrawing(worldPoint: { x: number; y: number }): void {
    this.drawing = true;
    this.completedSubPaths = [];
    this.currentVertices = [];
    const graph = this.context.state.getGraph();
    // TODO(pen-resume-open-path): hit-test committed open-path endpoints and append
    // to the existing path node instead of always allocating a fresh draft node.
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
    this.parentWorldAffine = this.parentFrameId
      ? autoLayoutWorldAffine(this.context, insertionGraph, this.parentFrameId)
      : IDENTITY_AFFINE;
    this.placement = parentPlacement(
      insertionGraph,
      this.parentFrameId,
      () => this.parentWorldAffine,
    );
    this.creation = new StagedPathCreation({
      localScene: this.context.localScene,
      presence: this.context.presence,
      state: this.context.state,
      owner: Symbol('pen-creation'),
    });
    this.unsubscribeKeys = this.context.keyboard.onKeydown(this.onKeyDown);
  }

  private onKeyDown = (event: KeyboardEvent): void => {
    if (isKey(event, 'enter')) {
      event.stopPropagation();
      void this.context.interactionTasks
        .track(this.finishPath(true))
        .catch((error: unknown) => {
          console.error('[PenCreationHandler] finishPath failed', error);
        });
    } else if (
      isKey(event, 'backspace') ||
      (isKey(event, 'z') && isKey(event, 'ctrl'))
    ) {
      event.preventDefault();
      this.removeLastVertex();
    }
  };

  private removeLastVertex(): void {
    if (this.currentVertices.length > 0) {
      this.currentVertices.pop();
    } else if (this.completedSubPaths.length > 0) {
      const last = this.completedSubPaths.pop()!;
      this.currentVertices = [...last.vertices];
    }
    if (
      this.currentVertices.length === 0 &&
      this.completedSubPaths.length === 0
    ) {
      this.cancelDrawing();
      return;
    }
    this.projectPath();
  }

  private projectPath(): void {
    const creation = this.creation;
    const node = this.buildPathNode();
    if (creation && node) creation.preview(node, this.parentFrameId);
  }

  private buildPathNode(): BaseNode | null {
    if (!this.draftNode) return null;
    const subPaths = [...this.completedSubPaths];
    if (this.currentVertices.length > 0) {
      subPaths.push({ vertices: this.currentVertices, closed: false });
    }
    const allVertices = subPaths.flatMap((subPath) => subPath.vertices);
    if (allVertices.length === 0) return null;
    const bounds = computeVertexBounds(allVertices);
    const node = cloneNode(this.draftNode, 'variant');
    node.components.transform = {
      x: bounds.minX,
      y: bounds.minY,
      width: Math.max(bounds.maxX - bounds.minX, 1),
      height: Math.max(bounds.maxY - bounds.minY, 1),
      rotation: 0,
    };
    node.components.path = {
      subPaths: subPaths.map((subPath) => ({
        vertices: normalizeVertices(subPath.vertices, bounds),
        closed: subPath.closed,
      })),
      fillRule: 'nonzero',
    };
    return node;
  }

  onEscape(_context: EscapeContext): EscapeResolution {
    if (!this.drawing) return { handled: false, releasePointer: false };
    return {
      handled: true,
      releasePointer: true,
      task: this.finishPath(false),
    };
  }

  private async finishPath(returnToMove: boolean): Promise<void> {
    if (!this.drawing) return;
    if (this.currentVertices.length >= 2) {
      this.completedSubPaths.push({
        vertices: [...this.currentVertices],
        closed: false,
      });
      this.currentVertices = [];
      this.projectPath();
    }
    if (this.completedSubPaths.length === 0) {
      this.cancelDrawing();
      return;
    }
    const creation = this.creation;
    this.reset();
    const node = await creation?.commit('Create path');
    if (!node) return;
    this.context.state.select([nodeSceneTarget(node.id)]);
    if (returnToMove) this.context.state.setActiveTool('move');
  }

  private cancelDrawing(): void {
    this.creation?.cancel();
    this.reset();
  }

  private reset(): void {
    this.unsubscribeKeys?.();
    this.unsubscribeKeys = undefined;
    this.drawing = false;
    this.completedSubPaths = [];
    this.currentVertices = [];
    this.draftNode = null;
    this.creation = null;
    this.parentFrameId = null;
    this.placement = null;
    this.parentWorldAffine = IDENTITY_AFFINE;
    this.dragStartPoint = null;
    this.isDragging = false;
    this.cursorWorld = null;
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
