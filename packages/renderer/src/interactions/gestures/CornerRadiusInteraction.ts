import { visualToStoredCorner, type Point } from '@repo/engine/geometry';
import type { SharedEngineContext } from '../../core/EnginePlugin';
import type { NodeComponentOverride } from '../../core/PresenceProvider';
import type { CanvasInteraction } from '../CanvasInteraction';
import type { CornerIndex, CornerRadiusHit } from '../helpers/chromeHitTest';
import { hitTestCornerHandles } from '../helpers/chromeHitTest';
import { buildCornerRadiusHitHandles } from '../helpers/selectionHitGeometry';

interface CornerRadiusState {
  gestureId: string;
  nodeId: string;
  /**
   * The STORED `cornerRadius` index this gesture writes — the box corner the user
   * grabbed (`hit.cornerIndex`) mapped through `visualToStoredCorner` for a flipped
   * node, so editing a flipped node's visually-rounded corner touches the radius
   * actually painted there (BUG#4).
   */
  storedCornerIndex: CornerIndex;
  startRadius: number | [number, number, number, number];
  cornerScreen: Point;
  diagNorm: Point;
  perCorner: boolean;
  /** Radius computed on the last pointermove — committed on pointerup. */
  lastRadius: number | [number, number, number, number];
}

/** Corner positions as fractions of (width, height): TL, TR, BR, BL */
const CORNER_FRACS: [Point, Point, Point, Point] = [
  { x: 0, y: 0 },
  { x: 1, y: 0 },
  { x: 1, y: 1 },
  { x: 0, y: 1 },
];

function newGestureId(): string {
  return `cornerRadius_${Math.random().toString(36).slice(2, 10)}`;
}

export class CornerRadiusInteraction implements CanvasInteraction {
  private state: CornerRadiusState | null = null;
  private cursorSet = false;
  isActive = false;

  private readonly context: SharedEngineContext;
  constructor(context: SharedEngineContext) { this.context = context; }

  /**
   * Render-AGNOSTIC corner-handle hit-test: build the four corner-radius handles'
   * screen positions from the engine context (the SAME world transforms + radii the
   * chrome pass draws) and pick the handle under the screen point.
   *
   * Replaces the old `getPlugin('cornerRadius').hitTest(...)` path, which only
   * worked under the PixiJS engine (where `CornerRadiusRenderer` registered the
   * `'cornerRadius'` plugin AND stored the handle geometry as a draw side effect).
   * Under the forked render-core engine that plugin doesn't exist, so the gesture
   * silently never started. Sourcing the geometry here makes it work on BOTH backends.
   */
  private hitTestCorner(screenX: number, screenY: number): CornerRadiusHit | null {
    const { selectedIds } = this.context.state.getSelection();
    if (selectedIds.size === 0) return null;
    const handles = buildCornerRadiusHitHandles({
      selectedIds,
      graph: this.context.state.getGraph(),
      presence: this.context.presence,
      worldTransformCache: this.context.worldTransformCache,
      viewport: this.context.state.getViewport(),
    });
    return hitTestCornerHandles(screenX, screenY, handles);
  }

  private getCursorManager() {
    return this.context.getPlugin<{ setTemporary(cursor: string): void; resetTemporary(): void }>('cursorManager');
  }

  onPointerDown(e: PointerEvent, _worldPoint: Point, canvasRect: DOMRect): boolean {
    const screenX = e.clientX - canvasRect.left;
    const screenY = e.clientY - canvasRect.top;
    const hit = this.hitTestCorner(screenX, screenY);
    if (!hit) return false;

    const { selectedIds } = this.context.state.getSelection();
    const nodeId = selectedIds.values().next().value;
    if (!nodeId) return false;
    const graph = this.context.state.getGraph();
    const node = graph.getNode(nodeId);
    if (!node) return false;

    const viewport = this.context.state.getViewport();
    const world = this.context.worldTransformCache.get(graph, nodeId);
    const rad = (world.rotation * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);

    const t = node.components.transform;
    // The box corners don't move under a flip — only WHICH stored radius paints at
    // each corner does. So the screen projection uses the plain box-corner frac
    // (`hit.cornerIndex`), while the WRITE index is remapped through the flip.
    const storedCornerIndex = visualToStoredCorner(hit.cornerIndex, t.flipHorizontal ?? false);
    const cx = (world.x + t.width / 2) * viewport.scale + viewport.x;
    const cy = (world.y + t.height / 2) * viewport.scale + viewport.y;
    const frac = CORNER_FRACS[hit.cornerIndex];
    const localX = (frac.x - 0.5) * t.width;
    const localY = (frac.y - 0.5) * t.height;
    const cornerScreenX = cx + (localX * cos - localY * sin) * viewport.scale;
    const cornerScreenY = cy + (localX * sin + localY * cos) * viewport.scale;

    // Diagonal direction (corner → center), normalized
    const dx = cx - cornerScreenX;
    const dy = cy - cornerScreenY;
    const len = Math.sqrt(dx * dx + dy * dy) || 1;

    const currentRadius = node.components.cornerRadius?.cornerRadius ?? 0;
    const perCorner = e.altKey || Array.isArray(currentRadius);

    const gestureId = newGestureId();
    this.state = {
      gestureId,
      nodeId,
      storedCornerIndex,
      startRadius: currentRadius,
      cornerScreen: { x: cornerScreenX, y: cornerScreenY },
      diagNorm: { x: dx / len, y: dy / len },
      perCorner,
      lastRadius: currentRadius,
    };
    this.isActive = true;

    this.context.presence.setLocalPresence({
      gestureId,
      kind: 'corner-radius',
      nodeIds: [nodeId],
      overrides: new Map(),
    });
    return true;
  }

  onPointerMove(e: PointerEvent, _worldPoint: Point, canvasRect: DOMRect): void {
    if (!this.state) return;

    const screenX = e.clientX - canvasRect.left;
    const screenY = e.clientY - canvasRect.top;

    const { nodeId, storedCornerIndex, cornerScreen, diagNorm, perCorner } = this.state;

    // Project cursor onto the diagonal
    const cursorDx = screenX - cornerScreen.x;
    const cursorDy = screenY - cornerScreen.y;
    const projected = cursorDx * diagNorm.x + cursorDy * diagNorm.y;

    const viewport = this.context.state.getViewport();
    const graph = this.context.state.getGraph();
    const node = graph.getNode(nodeId);
    if (!node) return;

    const t = node.components.transform;
    const maxRadius = Math.min(t.width, t.height) / 2;
    const worldRadius = Math.max(0, Math.min(projected / (Math.SQRT2 * viewport.scale), maxRadius));
    const rounded = Math.round(worldRadius);

    let nextRadius: number | [number, number, number, number];
    if (perCorner) {
      const current = node.components.cornerRadius?.cornerRadius ?? 0;
      const arr: [number, number, number, number] = Array.isArray(current)
        ? [...current]
        : [current, current, current, current];
      arr[storedCornerIndex] = rounded;
      nextRadius = arr;
    } else {
      nextRadius = rounded;
    }

    this.state.lastRadius = nextRadius;

    const override: NodeComponentOverride = { cornerRadius: { cornerRadius: nextRadius } };
    this.context.presence.setLocalPresence({
      gestureId: this.state.gestureId,
      kind: 'corner-radius',
      nodeIds: [nodeId],
      overrides: new Map([[nodeId, override]]),
    });
  }

  async onPointerUp(e: PointerEvent): Promise<void> {
    if (!this.state) {
      this.isActive = false;
      return;
    }

    // Pointer cancel — discard, no commit.
    if (e.type === 'pointercancel') {
      this.context.presence.setLocalPresence(null);
      this.state = null;
      this.isActive = false;
      return;
    }

    const { nodeId, lastRadius, startRadius } = this.state;
    const changed = Array.isArray(lastRadius) || Array.isArray(startRadius)
      ? JSON.stringify(lastRadius) !== JSON.stringify(startRadius)
      : lastRadius !== startRadius;

    // Wrap commit + cleanup in try/finally: a thrown AtomicError from a
    // failing canonical op must not leave a stuck preview overlay or a
    // gesture handler that thinks the gesture is still active.
    try {
      if (changed) {
        const state = this.context.state;
        // await ensures the atomic commit lands before presence clears —
        // prevents post-gesture flicker.
        await state.commit('Corner radius', () => {
          state.updateComponent(nodeId, 'cornerRadius', { cornerRadius: lastRadius });
        });
      }
    } finally {
      this.context.presence.setLocalPresence(null);
      this.state = null;
      this.isActive = false;
    }
  }

  onHover(e: PointerEvent, canvasRect: DOMRect): void {
    const screenX = e.clientX - canvasRect.left;
    const screenY = e.clientY - canvasRect.top;
    const hit = this.hitTestCorner(screenX, screenY);
    const cursorManager = this.getCursorManager();

    if (hit) {
      cursorManager?.setTemporary('default');
      this.cursorSet = true;
    } else if (this.cursorSet) {
      cursorManager?.resetTemporary();
      this.cursorSet = false;
    }
  }

  destroy(): void {
    this.context.presence.setLocalPresence(null);
    this.state = null;
    this.isActive = false;
  }
}
