import { screenToWorld } from '@repo/engine/geometry';
import { BaseInputHandler } from '../InteractionLayer';
import type { InspirationRailRenderer } from '../../rendering/InspirationRailRenderer';

/**
 * InspirationRailHandler — click input for the AI inspiration rail.
 *
 * The {@link InspirationRailRenderer} (plugin name `'inspirationRail'`) draws a
 * vertical strip of layout-variant thumbnail sprites in world space and exposes
 * their world-rects via `getRailRects()`. This handler hit-tests those rects on
 * pointerdown; a left-click on a thumbnail writes the keyed-presence marker
 * `ai/inspiration/selected = { layoutId }`, which the AI agent's re-layout loop
 * listens for. The renderer is producer-agnostic and so is this handler — it
 * only knows the rail plugin name + the presence key, never `@repo/ai`.
 *
 * Priority `90` is ABOVE `SelectionHandler` (50): when a thumbnail is under the
 * cursor this handler wins the pointerdown contest and is latched as the active
 * handler, so the click never falls through to selection / marquee. When no
 * rail is shown (`getRailRects()` is empty) `canHandle` returns false and the
 * normal selection flow runs — that empty-rects gate is what scopes the handler
 * to the inspiration phase, so `isActiveInMode` stays at the default (true).
 */
export class InspirationRailHandler extends BaseInputHandler {
  readonly name = 'inspirationRail-click';
  readonly priority = 90;

  private worldPoint(event: PointerEvent, canvas: HTMLCanvasElement): { x: number; y: number } {
    const rect = canvas.getBoundingClientRect();
    const vp = this.context.state.getViewport();
    return screenToWorld(event.clientX - rect.left, event.clientY - rect.top, vp);
  }

  private hitLayoutId(event: PointerEvent, canvas: HTMLCanvasElement): string | null {
    const rail = this.context.getPlugin<InspirationRailRenderer>('inspirationRail');
    const rects = rail?.getRailRects() ?? [];
    if (!rects.length) return null;
    const { x, y } = this.worldPoint(event, canvas);
    for (const { layoutId, world: r } of rects) {
      if (x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height) {
        return layoutId;
      }
    }
    return null;
  }

  canHandle(event: PointerEvent, canvas: HTMLCanvasElement): boolean {
    return event.button === 0 && this.hitLayoutId(event, canvas) !== null;
  }

  onPointerDown(event: PointerEvent, canvas: HTMLCanvasElement): void {
    const layoutId = this.hitLayoutId(event, canvas);
    if (layoutId) {
      this.context.presence.setLocalKey('ai/inspiration/selected', { layoutId });
    }
  }

  onPointerMove(_event: PointerEvent, _canvas: HTMLCanvasElement): void {}
  onPointerUp(_event: PointerEvent, _canvas: HTMLCanvasElement): void {}
}
