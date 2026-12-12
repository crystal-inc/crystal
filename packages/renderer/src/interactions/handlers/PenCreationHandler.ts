import {
  invertAffine,
  mapAffineVector,
  snapSegmentEndpoint,
  screenDistanceToWorld,
} from '@repo/engine/geometry';
import type { PathVertex } from '@repo/engine/nodes';
import type { InteractionMode } from '../../types';
import { LINE_ANGLE_SNAP_DEGREES } from '../../config';
import {
  CONNECT_DIST,
  type PenPreviewState,
  type PenPreviewSubPath,
} from '../../render-core/chrome/penChromeTypes';
import { isKey, matchesShortcut } from '@repo/shared';
import {
  BaseInputHandler,
  type EscapeContext,
  type EscapeResolution,
  type InteractionCancelReason,
} from '../InteractionLayer';
import { pointerWorld } from '../helpers/pointerWorld';
import { StagedPathDraft } from '../helpers/stagedPathDraft';

function straightVertex(x: number, y: number): PathVertex {
  return { x, y, handleIn: null, handleOut: null, vertexType: 'straight' };
}

export class PenCreationHandler extends BaseInputHandler {
  readonly name = 'pen-creation';
  readonly priority = 80;

  private draft: StagedPathDraft | null = null;
  private completedSubPaths: PenPreviewSubPath[] = [];
  private currentVertices: PathVertex[] = [];
  private dragStartPoint: { x: number; y: number } | null = null;
  private isDragging = false;
  private cursorWorld: { x: number; y: number } | null = null;
  private unsubscribeKeys?: () => void;

  getPenPreviewState(): PenPreviewState | null {
    if (!this.draft) return null;
    return {
      vertices: this.currentVertices,
      completedSubPaths: this.completedSubPaths,
      cursorWorld: this.cursorWorld,
      parentWorldAffine: this.draft.parentWorldAffine,
    };
  }

  isActiveInMode(mode: InteractionMode): boolean {
    return mode === 'draw' || mode === 'select';
  }

  isInteractionActive(): boolean {
    return this.draft !== null;
  }

  canHandle(_event: PointerEvent, _canvas: HTMLCanvasElement): boolean {
    if (this.draft) return true;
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
    const worldPoint = pointerWorld(this.context, event, canvas);
    const draft = this.draft ?? this.startDrawing(worldPoint);

    this.dragStartPoint = worldPoint;
    this.isDragging = false;
    this.cursorWorld = worldPoint;

    const local = draft.placement.toLocal(worldPoint);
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
    const draft = this.draft;
    if (!draft) return;
    const worldPoint = pointerWorld(this.context, event, canvas);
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
    const localHandle = mapAffineVector(invertAffine(draft.parentWorldAffine), {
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
    const placement = this.draft!.placement;
    const firstWorld = placement.toWorld(first);
    const candidateWorld = placement.toWorld({ x, y });
    return (
      Math.hypot(
        candidateWorld.x - firstWorld.x,
        candidateWorld.y - firstWorld.y,
      ) < distance
    );
  }

  private startDrawing(worldPoint: { x: number; y: number }): StagedPathDraft {
    this.completedSubPaths = [];
    this.currentVertices = [];
    // TODO(pen-resume-open-path): hit-test committed open-path endpoints and append
    // to the existing path node instead of always allocating a fresh draft node.
    this.draft = new StagedPathDraft(this.context, worldPoint, 'pen-creation');
    this.unsubscribeKeys = this.context.keyboard.claimKeydown(this.onKeyDown);
    return this.draft;
  }

  private onKeyDown = (event: KeyboardEvent): void => {
    if (isKey(event, 'enter')) {
      event.preventDefault();
      void this.context.interactionTasks
        .track(this.finishPath(true))
        .catch((error: unknown) => {
          console.error('[PenCreationHandler] finishPath failed', error);
        });
    } else if (
      isKey(event, 'backspace') ||
      matchesShortcut(event, { key: 'z', modifiers: ['ctrl'] })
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
    this.draft?.preview(
      this.currentVertices.length > 0
        ? [
            ...this.completedSubPaths,
            { vertices: this.currentVertices, closed: false },
          ]
        : this.completedSubPaths,
    );
  }

  onEscape(_context: EscapeContext): EscapeResolution {
    if (!this.draft) return { handled: false, releasePointer: false };
    return {
      handled: true,
      releasePointer: true,
      task: this.finishPath(false),
    };
  }

  private async finishPath(returnToMove: boolean): Promise<void> {
    const draft = this.draft;
    if (!draft) return;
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
    this.reset();
    await draft.commit(returnToMove);
  }

  private cancelDrawing(): void {
    this.draft?.cancel();
    this.reset();
  }

  private reset(): void {
    this.unsubscribeKeys?.();
    this.unsubscribeKeys = undefined;
    this.draft = null;
    this.completedSubPaths = [];
    this.currentVertices = [];
    this.dragStartPoint = null;
    this.isDragging = false;
    this.cursorWorld = null;
  }

  destroy(): void {
    this.cancelDrawing();
  }
}
