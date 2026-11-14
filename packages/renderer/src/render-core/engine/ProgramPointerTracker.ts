import { screenToWorld, type ViewportState } from '@repo/engine/geometry';

/** `setProgramPointer` flag: a pointer is over the canvas. */
export const PROGRAM_POINTER_PRESENT = 1;
/** `setProgramPointer` flag: the primary button is held. */
export const PROGRAM_POINTER_PRESSED = 2;

/** The pointer programs read, as `RenderCoreHost.setProgramPointer` takes it. */
export interface ProgramPointerSample {
  readonly worldX: number;
  readonly worldY: number;
  readonly flags: number;
}

/** No pointer over the canvas. */
export const NO_PROGRAM_POINTER: ProgramPointerSample = {
  worldX: 0,
  worldY: 0,
  flags: 0,
};

/**
 * Where the pointer is over the canvas, as the canvas's own pointer events
 * report it. Kept in canvas-relative SCREEN pixels, so a camera move without a
 * pointer move still lands the pointer at the right WORLD point: the world
 * position is derived from the viewport each time it is sampled.
 */
export class ProgramPointerTracker {
  private screen: { x: number; y: number } | null = null;
  private pressed = false;

  /**
   * Record a pointer event on `canvas` (move, down, up, cancel). Returns
   * whether what programs would read changed.
   */
  track(
    event: Pick<PointerEvent, 'clientX' | 'clientY' | 'buttons'>,
    canvas: Pick<HTMLCanvasElement, 'getBoundingClientRect'>,
  ): boolean {
    const bounds = canvas.getBoundingClientRect();
    const x = event.clientX - bounds.left;
    const y = event.clientY - bounds.top;
    const pressed = (event.buttons & 1) !== 0;
    const changed =
      this.screen === null ||
      this.screen.x !== x ||
      this.screen.y !== y ||
      this.pressed !== pressed;
    this.screen = { x, y };
    this.pressed = pressed;
    return changed;
  }

  /**
   * The primary button no longer counts as held (a cancelled pointer). The
   * position stays where the last real event put it: a cancel's coordinates
   * are not a place the pointer went.
   */
  release(): boolean {
    const changed = this.pressed;
    this.pressed = false;
    return changed;
  }

  /** The pointer left the canvas or the window lost focus. */
  leave(): boolean {
    const changed = this.screen !== null || this.pressed;
    this.screen = null;
    this.pressed = false;
    return changed;
  }

  /** Canvas-relative screen position, or `null` when no pointer is over it. */
  screenPosition(): { x: number; y: number } | null {
    return this.screen;
  }

  /** The pointer in WORLD space under `viewport`. */
  sample(viewport: ViewportState): ProgramPointerSample {
    if (this.screen === null) return NO_PROGRAM_POINTER;
    const world = screenToWorld(this.screen.x, this.screen.y, viewport);
    return {
      worldX: world.x,
      worldY: world.y,
      flags:
        PROGRAM_POINTER_PRESENT | (this.pressed ? PROGRAM_POINTER_PRESSED : 0),
    };
  }
}
