// packages/renderer/src/systems/CursorManager.ts
import type { SharedEngineContext } from '../core/EnginePlugin';
import type { EngineSystem } from './SystemLayer';
import { DwellTimer } from '../interactions/helpers/DwellTimer';
import {
  CREATION_CURSOR,
  DUPLICATE_CURSOR,
  MAIN_CURSOR,
  ROTATE_CURSOR_STEP_DEG,
  RESIZE_CURSOR_STEP_DEG,
  resizeCursorValue,
  rotateCursorValue,
} from '../interactions/cursors';

const CREATION_TOOLS = new Set(['frame', 'shapes', 'pen', 'text']);

export class CursorManager implements EngineSystem {
  readonly name = 'cursorManager';
  private context!: SharedEngineContext;
  private temporaryCursor: string | null = null;
  private readonly hoverDwell = new DwellTimer(20, (cursor) => {
    this.temporaryCursor = cursor || null;
    this.update();
  });
  private readonly onPointerLeave = (): void => {
    this.hoverDwell.cancel();
    this.cancelNativeRefresh();
  };
  private readonly onPointerDown = (): void => {
    const cursor = this.hoverDwell.flush();
    if (cursor !== null) {
      this.temporaryCursor = cursor || null;
      this.update();
    }
  };
  /**
   * The last value actually written to the canvas, so an unchanged cursor is
   * not written again.
   *
   * This was harmless while every cursor was a keyword: `update()` runs once a
   * frame and re-asserting `'ns-resize'` costs nothing. Custom cursors are
   * SVG data URIs, and assigning `style.cursor` makes the
   * CSS parser read the whole value every time — per frame AND per pointermove,
   * for a string that has not changed. The cache in `arrowPairGlyph` returns
   * one identical string per angle, but identity does not skip the parse; only
   * not assigning does.
   *
   * `CursorManager` is the sole writer of `canvas.style.cursor`, so nothing
   * else can invalidate what this remembers.
   */
  private written: string | null = null;
  private readonly imageStates = new Map<
    string,
    'loading' | 'ready' | 'failed'
  >();
  private readonly loadingImages = new Set<HTMLImageElement>();
  private requestedCursor: string | null = null;
  private optionDown = false;
  private unsubscribeOptionDown: (() => void) | null = null;
  private unsubscribeOptionUp: (() => void) | null = null;
  private destroyed = false;
  private nativeRefreshTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly cancelNativeRefresh = (): void => {
    if (this.nativeRefreshTimer !== null) clearTimeout(this.nativeRefreshTimer);
    this.nativeRefreshTimer = null;
  };
  private readonly onOptionKey = (event: KeyboardEvent): void => {
    if (event.key !== 'Alt') return;
    this.hoverDwell.cancel();
    this.optionDown = event.altKey;
    this.update();
  };
  private readonly onWindowBlur = (): void => {
    this.hoverDwell.cancel();
    this.cancelNativeRefresh();
    if (!this.optionDown) return;
    this.optionDown = false;
    this.update();
  };

  init(context: SharedEngineContext): void {
    this.context = context;
    this.destroyed = false;
    this.optionDown = false;
    const surface = context.interactionSurface ?? context.canvas;
    surface.addEventListener('pointermove', this.cancelNativeRefresh);
    surface.addEventListener('pointerleave', this.onPointerLeave);
    surface.addEventListener('pointerdown', this.onPointerDown, true);
    this.unsubscribeOptionDown = context.keyboard.onKeydown(this.onOptionKey);
    this.unsubscribeOptionUp = context.keyboard.onKeyup(this.onOptionKey);
    window.addEventListener('blur', this.onWindowBlur);
    // Start decoding before a pointer can encounter a cursor for the first time.
    for (const cursor of [MAIN_CURSOR, CREATION_CURSOR, DUPLICATE_CURSOR]) {
      this.imageState(cursor);
    }
    for (let degrees = 0; degrees < 180; degrees += RESIZE_CURSOR_STEP_DEG) {
      this.imageState(resizeCursorValue((degrees * Math.PI) / 180));
    }
    for (let degrees = 0; degrees < 360; degrees += ROTATE_CURSOR_STEP_DEG) {
      this.imageState(rotateCursorValue((degrees * Math.PI) / 180));
    }
  }

  update(): void {
    const { activeTool, activeSubTool } = this.context.state.getActiveTool();
    if (activeTool !== 'move' || activeSubTool === 'hand')
      this.hoverDwell.cancel();
    if (
      activeSubTool === 'hand' &&
      this.temporaryCursor !== 'grab' &&
      this.temporaryCursor !== 'grabbing' &&
      this.temporaryCursor !== 'none'
    )
      this.temporaryCursor = null;
    // Creation owns the pointer even when selection still has hover feedback.
    // Navigation and sampling can temporarily borrow it.
    if (
      CREATION_TOOLS.has(activeTool) &&
      this.temporaryCursor !== 'grab' &&
      this.temporaryCursor !== 'grabbing' &&
      this.temporaryCursor !== 'none'
    ) {
      this.temporaryCursor = null;
      this.write(CREATION_CURSOR);
      return;
    }
    if (this.temporaryCursor) {
      this.write(this.temporaryCursor);
      return;
    }
    if (activeTool === 'move' && activeSubTool !== 'hand' && this.optionDown) {
      this.write(DUPLICATE_CURSOR);
      return;
    }
    this.write(this.getCursorForTool(activeTool, activeSubTool));
  }

  /** Hover changes settle once per stable target; gestures bypass this delay. */
  setHoverCursor(cursor: string | null): void {
    if (cursor === this.temporaryCursor) {
      this.hoverDwell.cancel();
      return;
    }
    const key = cursor ?? '';
    if (this.hoverDwell.pending !== key) this.hoverDwell.schedule(key);
  }

  setTemporary(cursor: string): void {
    this.hoverDwell.cancel();
    this.temporaryCursor = cursor;
    this.update();
  }

  resetTemporary(): void {
    this.hoverDwell.cancel();
    this.temporaryCursor = null;
    this.update();
  }

  private write(cursor: string): void {
    const resolved = cursor === 'default' ? MAIN_CURSOR : cursor;
    this.requestedCursor = resolved;
    const state = this.imageState(resolved);
    const displayed =
      state === 'ready' ? resolved : this.fallbackCursor(resolved);
    if (displayed === this.written) return;
    this.written = displayed;
    this.context.canvas.style.cursor = displayed;
    this.cancelNativeRefresh();
    // WebKit can keep the previous AppKit cursor after a gesture ends while the
    // pointer is still. Let the host reassert the same artwork after mouse-up.
    this.nativeRefreshTimer = setTimeout(() => {
      this.nativeRefreshTimer = null;
      if (
        !this.destroyed &&
        this.written === displayed &&
        this.context.canvas.matches(':hover')
      ) {
        this.context.state.setCursor(displayed);
      }
    }, 16);
  }

  private fallbackCursor(cursor: string): string {
    const separator = cursor.lastIndexOf(', ');
    return separator < 0 ? cursor : cursor.slice(separator + 2);
  }

  private imageState(cursor: string): 'loading' | 'ready' | 'failed' {
    const existing = this.imageStates.get(cursor);
    if (existing) return existing;
    const url = /url\("([^"]+)"\)/.exec(cursor)?.[1];
    if (!url || typeof Image === 'undefined') {
      this.imageStates.set(cursor, 'ready');
      return 'ready';
    }

    const image = new Image();
    image.src = url;
    // Older DOM implementations have no decode(); the CSS cursor remains the
    // source of truth there. WKWebView supports decode(), which warms the image
    // before the CSS cursor is assigned.
    if (typeof image.decode !== 'function') {
      this.imageStates.set(cursor, 'ready');
      return 'ready';
    }
    this.imageStates.set(cursor, 'loading');
    this.loadingImages.add(image);
    void Promise.resolve()
      .then(() => image.decode())
      .then(
        () => this.finishImageLoad(cursor, image, 'ready'),
        () => this.finishImageLoad(cursor, image, 'failed'),
      );
    return 'loading';
  }

  private finishImageLoad(
    cursor: string,
    image: HTMLImageElement,
    state: 'ready' | 'failed',
  ): void {
    this.loadingImages.delete(image);
    this.imageStates.set(cursor, state);
    if (!this.destroyed && this.requestedCursor === cursor) this.update();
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

  destroy(): void {
    this.destroyed = true;
    this.hoverDwell.cancel();
    this.cancelNativeRefresh();
    const surface = this.context.interactionSurface ?? this.context.canvas;
    surface.removeEventListener('pointermove', this.cancelNativeRefresh);
    surface.removeEventListener('pointerleave', this.onPointerLeave);
    surface.removeEventListener('pointerdown', this.onPointerDown, true);
    this.unsubscribeOptionDown?.();
    this.unsubscribeOptionUp?.();
    this.unsubscribeOptionDown = null;
    this.unsubscribeOptionUp = null;
    window.removeEventListener('blur', this.onWindowBlur);
    this.loadingImages.clear();
  }
}
