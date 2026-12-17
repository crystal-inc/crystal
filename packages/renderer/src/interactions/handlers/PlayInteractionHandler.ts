import { screenToWorld } from '@repo/engine/geometry';
import { hitTest } from '@repo/engine/scene';
import { BaseInputHandler } from '../InteractionLayer';
import { drawnSceneRead } from '../helpers/drawnSceneRead';
import { instanceEffectiveHitBox } from '../../selection/projectSceneSelection';
import type { InteractionMode } from '../../types';
import type { InputGesture } from '../../render-core/latency';

interface CursorManager {
  setTemporary(cursor: string): void;
  resetTemporary(): void;
}

/**
 * Someone playing the canvas rather than editing it — a prototype player.
 * It is told which DRAWN node a click landed on (the effective scene, so a
 * node a preview moved is hit where it is painted) and nothing else reaches
 * the editor meanwhile.
 */
export interface CanvasPlaySession {
  /** A primary click: the topmost drawn node under it, or `null` for none. */
  onClick(nodeId: string | null): void;
  /** Whether a click on this node would do something; drives the cursor. */
  isInteractive?(nodeId: string | null): boolean;
}

/**
 * While a play session is active, the primary pointer belongs to it: a click
 * selects, moves and outlines nothing, and the session is told the drawn node
 * it landed on. Programs still read the pointer and the press — that tracking
 * sits beside the interaction layer — so a live program keeps answering the
 * pointer while it is played.
 *
 * A click is a press and a release over the same node; a press that is
 * released elsewhere is not a click.
 */
export class PlayInteractionHandler extends BaseInputHandler {
  readonly name = 'play-interaction';
  /** Ahead of navigation and every tool, like the eyedropper. */
  readonly priority = 190;

  private session: CanvasPlaySession | null = null;
  private pressed: { readonly nodeId: string | null } | null = null;

  isActiveInMode(mode: InteractionMode): boolean {
    return mode === 'play' && this.session !== null;
  }

  canHandle(event: PointerEvent): boolean {
    return this.session !== null && event.button === 0;
  }

  /** Start a session; the returned function ends exactly this one. */
  activate(session: CanvasPlaySession): () => void {
    this.session = session;
    this.pressed = null;
    if (this.context.state.getSelection().hoveredTarget !== null)
      this.context.state.setHovered(null);
    return () => {
      if (this.session === session) this.deactivate();
    };
  }

  deactivate(): void {
    this.session = null;
    this.pressed = null;
    this.cursor()?.resetTemporary();
  }

  isPlaying(): boolean {
    return this.session !== null;
  }

  holdsPointer(): boolean {
    return this.session !== null;
  }

  latencyGesture(): InputGesture | null {
    return null;
  }

  onPointerDown(event: PointerEvent, canvas: HTMLCanvasElement): void {
    if (!this.session) return;
    this.pressed = { nodeId: this.nodeAt(event, canvas) };
  }

  onPointerMove(event: PointerEvent, canvas: HTMLCanvasElement): void {
    const session = this.session;
    if (!session || this.pressed) return;
    const interactive =
      session.isInteractive?.(this.nodeAt(event, canvas)) === true;
    this.cursor()?.setTemporary(interactive ? 'pointer' : 'default');
  }

  onPointerUp(event: PointerEvent, canvas: HTMLCanvasElement): void {
    const pressed = this.pressed;
    this.pressed = null;
    const session = this.session;
    if (!session || !pressed || event.type !== 'pointerup') return;
    const nodeId = this.nodeAt(event, canvas);
    if (nodeId === pressed.nodeId) session.onClick(nodeId);
  }

  isInteractionActive(): boolean {
    return this.pressed !== null;
  }

  destroy(): void {
    this.deactivate();
  }

  private nodeAt(
    event: PointerEvent,
    canvas: HTMLCanvasElement,
  ): string | null {
    const rect = canvas.getBoundingClientRect();
    const point = screenToWorld(
      event.clientX - rect.left,
      event.clientY - rect.top,
      this.context.state.getViewport(),
    );
    const read = drawnSceneRead(this.context);
    return hitTest(
      read.graph,
      point,
      0,
      undefined,
      undefined,
      0,
      instanceEffectiveHitBox(read),
    );
  }

  private cursor(): CursorManager | undefined {
    return this.context?.getPlugin<CursorManager>('cursorManager');
  }
}
