import {
  CORNER_KEYS,
  cornerValueEqual,
  isPerCornerValue,
  uniformValue,
  withCornerValue,
} from '@repo/shared';
import { getRotatedCornersWorld, visualToStoredCorner, type Point } from '@repo/engine/geometry';
import {
  type CornerRadius,
} from '@repo/engine/nodes';
import type { SharedEngineContext } from '../../core/EnginePlugin';
import type { CanvasInteraction } from '../CanvasInteraction';
import type { CornerIndex, CornerRadiusHit } from '../helpers/chromeHitTest';
import { hitTestCornerHandles } from '../helpers/chromeHitTest';
import { buildCornerRadiusHitHandles } from '../helpers/selectionHitGeometry';
import { NodeLiveEditSession } from '../NodeLiveEditSession';
import { selectedNodeIds } from '../../selection/projectSceneSelection';

interface CornerRadiusState {
  /** The live-edit session owns presence previews and the single atomic commit. */
  gesture: NodeLiveEditSession;
  nodeId: string;
  /**
   * The STORED `cornerRadius` index this gesture writes — the box corner the user
   * grabbed (`hit.cornerIndex`) mapped through `visualToStoredCorner` for a flipped
   * node, so editing a flipped node's visually-rounded corner touches the radius
   * actually painted there (BUG#4).
   */
  storedCornerIndex: CornerIndex;
  startRadius: CornerRadius;
  cornerScreen: Point;
  diagNorm: Point;
  perCorner: boolean;
  /** Radius computed on the last pointermove — committed on pointerup. */
  lastRadius: CornerRadius;
}

export class CornerRadiusInteraction implements CanvasInteraction {
  private state: CornerRadiusState | null = null;
  private cursorSet = false;
  isActive = false;

  private readonly context: SharedEngineContext;
  constructor(context: SharedEngineContext) {
    this.context = context;
  }

  /**
   * Render-AGNOSTIC corner-handle hit-test: build the four corner-radius handles'
   * screen positions from the engine context (the SAME world transforms + radii the
   * chrome pass draws) and pick the handle under the screen point.
   *
   * Geometry is sourced directly from scene and viewport state, keeping the
   * gesture independent from renderer-owned draw state.
   */
  private hitTestCorner(screenX: number, screenY: number): CornerRadiusHit | null {
    const selectedIds = new Set(
      selectedNodeIds(this.context.state.getSelection()),
    );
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
    return this.context.getPlugin<{
      setTemporary(cursor: string): void;
      resetTemporary(): void;
    }>('cursorManager');
  }

  onPointerDown(e: PointerEvent, _worldPoint: Point, canvasRect: DOMRect): boolean {
    const screenX = e.clientX - canvasRect.left;
    const screenY = e.clientY - canvasRect.top;
    const hit = this.hitTestCorner(screenX, screenY);
    if (!hit) return false;

    const selectedIds = selectedNodeIds(this.context.state.getSelection());
    const nodeId = selectedIds.values().next().value;
    if (!nodeId) return false;
    const graph = this.context.state.getGraph();
    const node = graph.getNode(nodeId);
    if (!node) return false;

    const viewport = this.context.state.getViewport();
    const world = this.context.worldTransformCache.get(graph, nodeId);

    const t = node.components.transform;
    // The box corners don't move under a flip — only WHICH stored radius paints at
    // each corner does. So the screen projection uses the plain box-corner frac
    // (`hit.cornerIndex`), while the WRITE index is remapped through the flip.
    const storedCornerIndex = visualToStoredCorner(hit.cornerIndex, t.flipHorizontal ?? false);
    const cx = (world.x + t.width / 2) * viewport.scale + viewport.x;
    const cy = (world.y + t.height / 2) * viewport.scale + viewport.y;
    // The grabbed corner comes from the canonical corner projection, with the
    // shear stated as ZERO rather than dropped. `cornerHandleScreenPositions`
    // placed the circle the user grabbed on the rotation-only box the chrome
    // wire carries (see `CornerHandleGeometryInput`); a gesture anchored on a
    // sheared corner would start measuring from a point that is not under the
    // pointer. Both become `world.skew` on the day the wire carries it.
    const corner = getRotatedCornersWorld(
      world.x,
      world.y,
      t.width,
      t.height,
      world.rotation,
      0,
    )[hit.cornerIndex]!;
    const cornerScreenX = corner.x * viewport.scale + viewport.x;
    const cornerScreenY = corner.y * viewport.scale + viewport.y;

    // Diagonal direction (corner → center), normalized
    const dx = cx - cornerScreenX;
    const dy = cy - cornerScreenY;
    const len = Math.sqrt(dx * dx + dy * dy) || 1;

    const currentRadius = node.components.cornerRadius?.cornerRadius ?? uniformValue(0);
    const perCorner = e.altKey || isPerCornerValue(currentRadius);

    const gesture = new NodeLiveEditSession({
      presence: this.context.presence,
      state: this.context.state,
      localScene: this.context.localScene.forOwner(Symbol('corner-radius')),
      // Corner-radius previews render through the presence modifier overlay
      // (render-core's `set_modifier_corner`), not the generic LocalScene path.
      overlay: 'presence',
      kind: 'corner-radius',
    });
    gesture.begin();
    this.state = {
      gesture,
      nodeId,
      storedCornerIndex,
      startRadius: currentRadius,
      cornerScreen: { x: cornerScreenX, y: cornerScreenY },
      diagNorm: { x: dx / len, y: dy / len },
      perCorner,
      lastRadius: currentRadius,
    };
    this.isActive = true;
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

    let nextRadius: CornerRadius;
    if (perCorner) {
      const current = node.components.cornerRadius?.cornerRadius ?? uniformValue(0);
      nextRadius = withCornerValue(current, CORNER_KEYS[storedCornerIndex], rounded);
    } else {
      nextRadius = uniformValue(rounded);
    }

    this.state.lastRadius = nextRadius;

    this.state.gesture.preview({
      kind: 'node',
      id: nodeId,
      patch: { cornerRadius: { cornerRadius: nextRadius } },
    });
  }

  async onPointerUp(e: PointerEvent): Promise<void> {
    if (!this.state) {
      this.isActive = false;
      return;
    }

    const { gesture, lastRadius, startRadius } = this.state;

    // Pointer cancel — discard, no commit.
    if (e.type === 'pointercancel') {
      gesture.cancel();
      this.state = null;
      this.isActive = false;
      return;
    }

    const changed = !cornerValueEqual(lastRadius, startRadius);

    // Wrap commit + cleanup in try/finally: a thrown AtomicError from a
    // failing canonical op must not leave a stuck preview overlay or a
    // gesture handler that thinks the gesture is still active. `gesture.cancel()`
    // in the finally clears the overlay whether the commit landed, threw, or was
    // skipped (radius unchanged → no spurious undo entry). An unchanged-radius
    // release is an abandon, exactly like the old no-commit path.
    try {
      if (changed) {
        // NodeLiveEditSession writes the accumulated cornerRadius override to the
        // graph in one atomic; awaiting ensures it lands before the overlay clears.
        await gesture.commit('Corner radius');
      }
    } finally {
      gesture.cancel();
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
    this.state?.gesture.cancel();
    this.state = null;
    this.isActive = false;
  }
}
