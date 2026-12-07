import type { CursorManager } from '../../systems/CursorManager';
import { CORNER_RADIUS_HANDLE_RADIUS } from '../../config';
import {
  CORNER_KEYS,
  isPerCornerValue,
  uniformValue,
  withCornerValue,
} from '@repo/shared';
import { createSetPropertyIntent } from '@repo/engine/operations';
import { countedResolveSceneTarget } from '../helpers/countedResolveSceneTarget';
import { drawnSceneRead } from '../helpers/drawnSceneRead';
import {
  affineBoxCenter,
  getRotatedCornersWorld,
  visualToStoredCorner,
  WorldTransformCache,
  type Point,
} from '@repo/engine/geometry';
import { type CornerRadius } from '@repo/engine/nodes';
import { type ResolvedSceneTarget, type SceneTarget } from '@repo/engine/scene';
import type { SharedEngineContext } from '../../core/EnginePlugin';
import type { CanvasInteraction } from '../CanvasInteraction';
import type { CornerIndex, CornerRadiusHit } from '../helpers/chromeHitTest';
import { hitTestCornerHandles } from '../helpers/chromeHitTest';
import {
  buildCornerRadiusHitHandles,
  buildResolvedCornerRadiusHitHandles,
} from '../helpers/selectionHitGeometry';
import { SceneLiveEditSession } from '../SceneLiveEditSession';
import { SceneGeometryProjection } from '../../systems/SceneGeometryProjection';
import { resolvedTargetSelectionBox } from '../../selection/resolvedSelectionGeometry';
import { effectiveSceneGraph } from '../../rendering/helpers/effectiveSceneGraph';
import { SELECTION_CONTROL_PROPERTIES } from '../../selection/selectionAffordances';
import { singleSelectedTarget } from '../../selection/projectSceneSelection';

interface CornerRadiusState {
  /** The live-edit session owns presence previews and the single atomic commit. */
  gesture: SceneLiveEditSession;
  target: SceneTarget;
  /**
   * The STORED `cornerRadius` index this gesture writes — the box corner the user
   * grabbed (`hit.cornerIndex`) mapped through `visualToStoredCorner` for a flipped
   * node, so editing a flipped node's visually-rounded corner touches the radius
   * actually painted there (BUG#4).
   */
  storedCornerIndex: CornerIndex;
  cornerScreen: Point;
  diagNorm: Point;
  perCorner: boolean;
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
  private cornerHandles() {
    const resolved = this.resolveSelectedTarget();
    if (resolved === null) return [];
    if (resolved.rootInstance !== undefined)
      return buildResolvedCornerRadiusHitHandles(
        resolved,
        this.context.state.getViewport(),
      );
    // Match the drawn knobs during property previews. Presence gestures use
    // committed transforms as their decoding base; LocalScene does not.
    const useLocalGeometry =
      this.context.presence.getLocalPresence() === null &&
      !this.context.localScene.isEmpty();
    const graph = this.context.state.getGraph();
    const handles =
      resolved.target.kind === 'node'
        ? buildCornerRadiusHitHandles({
            selectedIds: new Set([resolved.target.nodeId]),
            graph: useLocalGeometry
              ? effectiveSceneGraph(graph, this.context.localScene)
              : graph,
            presence: this.context.presence,
            worldTransformCache: useLocalGeometry
              ? new WorldTransformCache()
              : this.context.worldTransformCache,
            viewport: this.context.state.getViewport(),
          })
        : buildResolvedCornerRadiusHitHandles(
            resolved,
            this.context.state.getViewport(),
          );
    return handles;
  }

  private hitTestCorner(
    screenX: number,
    screenY: number,
  ): CornerRadiusHit | null {
    return hitTestCornerHandles(screenX, screenY, this.cornerHandles());
  }

  hitDistance(screenX: number, screenY: number): number | null {
    const handles = this.cornerHandles();
    const hit = hitTestCornerHandles(screenX, screenY, handles);
    if (!hit) return null;
    const handle = handles.find(
      (item) => item.cornerIndex === hit.cornerIndex,
    )!;
    return Math.max(
      0,
      Math.hypot(screenX - handle.screenX, screenY - handle.screenY) -
        CORNER_RADIUS_HANDLE_RADIUS,
    );
  }

  private resolveSelectedTarget(): ResolvedSceneTarget | null {
    const target = singleSelectedTarget(this.context.state.getSelection());
    if (
      target === null ||
      this.context.staging?.isStaged(
        target.kind === 'node' ? target.nodeId : target.instanceId,
      )
    )
      return null;
    return this.resolveTarget(target);
  }

  private resolveTarget(target: SceneTarget): ResolvedSceneTarget | null {
    return (
      countedResolveSceneTarget({
        ...drawnSceneRead(this.context),
        target,
      }) ?? null
    );
  }

  private getCursorManager() {
    return this.context.getPlugin<CursorManager>('cursorManager');
  }

  onPointerDown(
    e: PointerEvent,
    _worldPoint: Point,
    canvasRect: DOMRect,
  ): boolean {
    const screenX = e.clientX - canvasRect.left;
    const screenY = e.clientY - canvasRect.top;
    const hit = this.hitTestCorner(screenX, screenY);
    if (!hit) return false;

    const resolved = this.resolveSelectedTarget();
    if (resolved === null) return false;
    const projection = resolvedTargetSelectionBox(resolved);
    if (projection === null) return false;
    const { target, node } = resolved;

    const viewport = this.context.state.getViewport();
    // The box corners don't move under a flip — only WHICH stored radius paints at
    // each corner does. So the screen projection uses the plain box-corner frac
    // (`hit.cornerIndex`), while the WRITE index is remapped through the flip.
    const storedCornerIndex = visualToStoredCorner(
      hit.cornerIndex,
      projection.flipHorizontal,
    );
    const center = affineBoxCenter(projection.box);
    const cx = center.x * viewport.scale + viewport.x;
    const cy = center.y * viewport.scale + viewport.y;
    // Anchor the gesture on the same canonical affine corner used by chrome and
    // hit testing. Keeping skew here matters: measuring from a rotation-only
    // corner would make the radius jump as soon as a sheared node is dragged.
    const corner = getRotatedCornersWorld(
      projection.box.x,
      projection.box.y,
      projection.box.width,
      projection.box.height,
      projection.box.rotation,
      projection.box.skew,
    )[hit.cornerIndex]!;
    const cornerScreenX = corner.x * viewport.scale + viewport.x;
    const cornerScreenY = corner.y * viewport.scale + viewport.y;

    // Diagonal direction (corner → center), normalized
    const dx = cx - cornerScreenX;
    const dy = cy - cornerScreenY;
    const len = Math.sqrt(dx * dx + dy * dy) || 1;

    const currentRadius =
      node.components.cornerRadius?.cornerRadius ?? uniformValue(0);
    const perCorner = e.altKey || isPerCornerValue(currentRadius);

    const gesture = new SceneLiveEditSession({
      state: this.context.state,
      geometry: new SceneGeometryProjection({
        getTextLayoutMetrics: () =>
          this.context.getTextLayoutMetricsProvider?.() ?? null,
      }),
      preview:
        target.kind === 'node' && resolved.rootInstance === undefined
          ? {
              kind: 'presence',
              presence: this.context.presence,
              gestureKind: 'corner-radius',
              seedNodeIds: [target.nodeId],
            }
          : {
              kind: 'local-scene',
              presence: this.context.presence,
              publishAuthoredEdit: true,
              scene: this.context.localScene.forOwner(
                Symbol('instance-corner-radius'),
              ),
            },
    });
    gesture.begin();
    this.state = {
      gesture,
      target,
      storedCornerIndex,
      cornerScreen: { x: cornerScreenX, y: cornerScreenY },
      diagNorm: { x: dx / len, y: dy / len },
      perCorner,
    };
    this.isActive = true;
    this.getCursorManager()?.setTemporary('default');
    this.cursorSet = true;
    return true;
  }

  onPointerMove(
    e: PointerEvent,
    _worldPoint: Point,
    canvasRect: DOMRect,
  ): void {
    if (!this.state) return;

    const screenX = e.clientX - canvasRect.left;
    const screenY = e.clientY - canvasRect.top;

    const { target, storedCornerIndex, cornerScreen, diagNorm, perCorner } =
      this.state;

    // Project cursor onto the diagonal
    const cursorDx = screenX - cornerScreen.x;
    const cursorDy = screenY - cornerScreen.y;
    const projected = cursorDx * diagNorm.x + cursorDy * diagNorm.y;

    const viewport = this.context.state.getViewport();
    const resolved = this.resolveTarget(target);
    if (!resolved) return;
    const node = resolved.node;

    const t = node.components.transform;
    const maxRadius = Math.min(t.width, t.height) / 2;
    const worldRadius = Math.max(
      0,
      Math.min(projected / (Math.SQRT2 * viewport.scale), maxRadius),
    );
    const rounded = Math.round(worldRadius);

    let nextRadius: CornerRadius;
    if (perCorner) {
      const current =
        node.components.cornerRadius?.cornerRadius ?? uniformValue(0);
      nextRadius = withCornerValue(
        current,
        CORNER_KEYS[storedCornerIndex],
        rounded,
      );
    } else {
      nextRadius = uniformValue(rounded);
    }

    this.state.gesture.preview([
      createSetPropertyIntent(
        target,
        SELECTION_CONTROL_PROPERTIES.cornerRadius,
        nextRadius,
      ),
    ]);
  }

  async onPointerUp(e: PointerEvent): Promise<void> {
    if (!this.state) {
      this.isActive = false;
      return;
    }

    const { gesture } = this.state;

    // Pointer cancel — discard, no commit.
    if (e.type === 'pointercancel') {
      gesture.cancel();
      this.state = null;
      this.isActive = false;
      return;
    }

    // Wrap commit + cleanup in try/finally: a thrown AtomicError from a
    // failing canonical op must not leave a stuck preview overlay or a
    // gesture handler that thinks the gesture is still active. `gesture.cancel()`
    // in the finally clears the overlay whether the commit landed, threw, or was
    // skipped (radius unchanged → no spurious undo entry). An unchanged-radius
    // release is an abandon, exactly like the old no-commit path.
    try {
      await gesture.commit('Corner radius');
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
      cursorManager?.setHoverCursor('default');
      this.cursorSet = true;
    } else if (this.cursorSet) {
      cursorManager?.setHoverCursor(null);
      this.cursorSet = false;
    }
  }

  destroy(): void {
    this.state?.gesture.cancel();
    this.state = null;
    this.isActive = false;
  }
}
