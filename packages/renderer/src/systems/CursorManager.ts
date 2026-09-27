// packages/renderer/src/systems/CursorManager.ts
import type { SharedEngineContext } from '../core/EnginePlugin';
import type { EngineSystem } from './SystemLayer';
import { CREATION_CURSOR } from '../interactions/cursors/creationCursor';

const CREATION_TOOLS = new Set(['frame', 'shapes', 'pen', 'text']);

export class CursorManager implements EngineSystem {
  readonly name = 'cursorManager';
  private context!: SharedEngineContext;
  private temporaryCursor: string | null = null;
  /**
   * The last value actually written to the canvas, so an unchanged cursor is
   * not written again.
   *
   * This was harmless while every cursor was a keyword: `update()` runs once a
   * frame and re-asserting `'ns-resize'` costs nothing. The resize cursor is
   * now a ~560-character SVG data URI, and assigning `style.cursor` makes the
   * CSS parser read the whole value every time — per frame AND per pointermove,
   * for a string that has not changed. The cache in `arrowPairGlyph` returns
   * one identical string per angle, but identity does not skip the parse; only
   * not assigning does.
   *
   * `CursorManager` is the sole writer of `canvas.style.cursor`, so nothing
   * else can invalidate what this remembers.
   */
  private written: string | null = null;

  init(context: SharedEngineContext): void {
    this.context = context;
  }

  update(): void {
    const { activeTool, activeSubTool } = this.context.state.getActiveTool();
    // Creation owns the pointer even when selection still has hover feedback.
    // Navigation can temporarily borrow it for Space/middle-button panning.
    if (
      CREATION_TOOLS.has(activeTool) &&
      this.temporaryCursor !== 'grab' &&
      this.temporaryCursor !== 'grabbing'
    ) {
      this.temporaryCursor = null;
      this.write(CREATION_CURSOR);
      return;
    }
    if (this.temporaryCursor) {
      this.write(this.temporaryCursor);
      return;
    }
    this.write(this.getCursorForTool(activeTool, activeSubTool));
  }

  setTemporary(cursor: string): void {
    this.temporaryCursor = cursor;
    this.update();
  }

  resetTemporary(): void {
    this.temporaryCursor = null;
    this.update();
  }

  private write(cursor: string): void {
    if (cursor === this.written) return;
    this.written = cursor;
    this.context.canvas.style.cursor = cursor;
  }

  private getCursorForTool(tool: string, subTool: string): string {
    if (tool === 'move' && subTool === 'hand') {
      return 'grab';
    } else if (tool === 'move') {
      return 'default';
    } else if (CREATION_TOOLS.has(tool)) {
      return CREATION_CURSOR;
    } else {
      return 'default';
    }
  }

  destroy(): void {}
}
