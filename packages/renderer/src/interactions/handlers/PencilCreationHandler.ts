import type { PathVertex } from '@repo/engine/nodes';
import type { InteractionMode } from '../../types';
import {
  BaseInputHandler,
  type EscapeContext,
  type EscapeResolution,
  type InteractionCancelReason,
} from '../InteractionLayer';
import { pointerWorld } from '../helpers/pointerWorld';
import { StagedPathDraft } from '../helpers/stagedPathDraft';

export class PencilCreationHandler extends BaseInputHandler {
  readonly name = 'pencil-creation';
  readonly priority = 80;

  private vertices: PathVertex[] = [];
  private draft: StagedPathDraft | null = null;

  isActiveInMode(mode: InteractionMode): boolean {
    return mode === 'draw' || mode === 'select';
  }

  isInteractionActive(): boolean {
    return this.draft !== null;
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
    const worldPoint = pointerWorld(this.context, event, canvas);
    this.draft = new StagedPathDraft(
      this.context,
      worldPoint,
      'pencil-creation',
    );
    this.addPoint(worldPoint);
  }

  onPointerMove(event: PointerEvent, canvas: HTMLCanvasElement): void {
    if (!this.draft) return;
    this.addPoint(pointerWorld(this.context, event, canvas));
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

  private addPoint(worldPoint: { x: number; y: number }): void {
    const { x, y } = this.draft!.placement.toLocal(worldPoint);
    this.vertices.push({
      x,
      y,
      handleIn: null,
      handleOut: null,
      vertexType: 'straight',
    });
  }

  private async finishStroke(returnToMove: boolean): Promise<void> {
    const draft = this.draft;
    if (!draft) return;
    if (this.vertices.length < 2) {
      this.cancelDrawing();
      return;
    }
    this.projectPath();
    this.reset();
    await draft.commit(returnToMove);
  }

  onCancel(_reason: InteractionCancelReason): void {
    this.cancelDrawing();
  }

  private projectPath(): void {
    this.draft?.preview([{ vertices: this.vertices, closed: false }]);
  }

  private cancelDrawing(): void {
    this.draft?.cancel();
    this.reset();
  }

  private reset(): void {
    this.vertices = [];
    this.draft = null;
  }

  destroy(): void {
    this.cancelDrawing();
  }
}
