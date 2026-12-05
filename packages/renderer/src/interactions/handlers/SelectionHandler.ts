import {
  arbitrateAutoLayoutHit,
  type AutoLayoutCompetitor,
} from '../helpers/autoLayoutCanvasHit';
import { AutoLayoutSpacingInteraction } from '../gestures/AutoLayoutSpacingInteraction';
import {
  resolveAutoLayoutCanvasState,
  type AutoLayoutPointer,
  type AutoLayoutCanvasHit,
  type AutoLayoutCanvasState,
} from '../../render-core/chrome/autoLayoutCanvasState';
import {
  screenDistanceToWorld,
  screenToWorld,
  type Point,
} from '@repo/engine/geometry';
import {
  findClickTarget,
  resolveClickTarget,
  nodeHitDistance,
  nodeSceneTarget,
  resolveInstanceTree,
  sceneTargetKey,
  type ResolvedSceneTarget,
  type SceneGraphLike,
  type SceneTarget,
  type SceneTargetKey,
} from '@repo/engine/scene';
import { getInlineEditMode, hasComponent } from '@repo/engine/nodes';
import { normalizeCanvasModifiers, type CanvasModifiers } from '@repo/shared';
import { isModifierKeyEvent } from '../../shortcuts/matching';
import type { InputGesture } from '../../render-core/latency';
import type { SharedEngineContext } from '../../core/EnginePlugin';
import type {
  InteractionMode,
  SelectionInteractionCompletion,
} from '../../types';
import {
  BaseInputHandler,
  type EscapeContext,
  type EscapeResolution,
  type InteractionCancelReason,
} from '../InteractionLayer';
import type { CanvasInteraction } from '../CanvasInteraction';
import { PathEditInteraction } from '../gestures/PathEditInteraction';
import { CornerRadiusInteraction } from '../gestures/CornerRadiusInteraction';
import { TransformInteraction } from '../gestures/TransformInteraction';
import { NodeDragInteraction } from '../gestures/NodeDragInteraction/_NodeDragInteraction';
import { DwellTimer } from '../helpers/DwellTimer';
import { releasedAsClick } from '../gestures/NodeDragInteraction/CanvasNodeDragSession';
import type { NodeDragOrigin } from '../gestures/NodeDragInteraction/NodeDragOrigin';
import {
  MarqueeInteraction,
  type MarqueeState,
} from '../gestures/MarqueeInteraction';
import { hitTestGrab } from '../helpers/hitTestGrab';
import {
  findInstanceLayerHit,
  resolveInstanceClickTarget,
} from '../helpers/hitTestInstanceTree';
import {
  resolvePointingBodyTarget,
  type GuardedBodyTarget,
} from '../helpers/parentEntryGuard';
import {
  hitTestSelectionScopeBoxes,
  selectionScopeBoxes,
} from '../../rendering/helpers/selectionScopeBoxes';
import {
  DOUBLE_CLICK_THRESHOLD,
  GRAB_HIT_PADDING,
  SLICE_OUTLINE_HIT_PX,
} from '../../config';
import { exceedsDragThreshold } from '../helpers/DragTracker';
import { SelectionRotationSession } from '../SelectionRotationSession';
import {
  instanceEffectiveHitBox,
  resolvedInstanceRootTargets,
  resolveSelectedInstanceTargets,
  selectedNodeIds,
} from '../../selection/projectSceneSelection';
import {
  drawnScene,
  type DrawnScene,
} from '../../rendering/helpers/presenceSceneGraph';
import { drawnSceneRead } from '../helpers/drawnSceneRead';
import { EVALUATED_SCENE_PRESENCE } from '../../rendering/helpers/visibleSceneRead';

/**
 * What a press on a selection grab surface owes its release.
 *
 * The box is a DRAG surface, so the press selected nothing; if the pointer never
 * travels, the release has to select whatever a press on that point WOULD have
 * selected had the box not been there. That answer is resolved once, at the
 * press, by the very steps a press outside the box takes — the selection cannot
 * change in between, so re-resolving at the release would be the same read of
 * the same graph, taken later.
 */
interface DeferredBoxClick {
  target: SceneTarget | null;
  doubleClickAt?: number;
}

interface InstanceBodyHit {
  readonly raw: ResolvedSceneTarget;
  readonly distance: number;
  readonly target: SceneTarget;
  readonly childEntry: SceneTarget | null;
}

/** Logical selections enter their concrete instance branch without selecting its root. */
function pointingScopeIds(
  selection: ReturnType<SharedEngineContext['state']['getSelection']>,
): ReadonlySet<string> {
  const ids = selectedNodeIds(selection);
  if (ids.size === selection.targets.size) return ids;
  const scope = new Set(ids);
  for (const target of selection.targets.values()) {
    if (target.kind === 'instance-layer') scope.add(target.instanceId);
  }
  return scope;
}

/** How long the pointer rests in one spacing band before its chrome reveals. */
const AUTO_LAYOUT_VISUAL_DWELL_MS = 40;

/** What a primary-modifier press targets: the raw hit, past the drill and guard. */
function primaryTarget(
  rawId: string,
  instanceHit: InstanceBodyHit | null,
): SceneTarget {
  return instanceHit?.raw.target ?? nodeSceneTarget(rawId);
}

/**
 * SelectionHandler — selection input dispatch.
 *
 * THE SELECTION BOX IS A DRAG SURFACE, NOT A SELECTION SURFACE. A pointerdown
 * inside a drawn selection box changes no selection: it only opens the
 * possibility of dragging the whole selection. A pointerup that never moved
 * behaves exactly as if the box were not there — it selects whatever is under
 * the cursor, or clears. Everything the user sees follows from that one rule
 * with no case of its own: clicking a selected element collapses the selection
 * onto it, clicking the empty space between two far-apart selected elements
 * clears, clicking an unselected element inside the box selects that element,
 * and a drag from anywhere inside moves all of them.
 *
 * WHY THE RELEASE AND NOT THE PRESS. At the press it is not yet known whether
 * this is a click or a drag. Collapsing there would make grabbing one member of
 * a multi-selection collapse the selection and drag that member alone —
 * destroying the far commoner gesture to serve the rarer one.
 *
 * The ONLY pointing adapter: which element a press is on, what it selects and
 * what a drag carries are resolved here once and handed to `NodeDragInteraction`
 * as a `NodeDragOrigin`.
 *
 * Modifier state machine for hit-node interactions:
 * - primary-click (Cmd on Apple, Ctrl elsewhere)
 *               → select(rawHitId), drill past component-set wrappers
 *                 (single-step, identical to double-click but on a single
 *                 click with the modifier held), and arm the move on it
 * - Option/Alt  → not a selection modifier: it turns the Move into a
 *                 Duplicate; the press selects and grabs as an unmodified one
 * - shift-click → defer toggle to pointerup
 * - shift-drag on an already-selected node → drag that node with Shift
 *                                             modifier semantics
 * - shift-drag on an unselected hit → start MarqueeInteraction with current
 *                                      selection preserved as previousSelection
 * - pointercancel → clear pending state without firing toggle, marquee, or the
 *                   deferred box click
 */
export class SelectionHandler extends BaseInputHandler {
  readonly name = 'selection';
  private cornerInteraction!: CornerRadiusInteraction;
  private spacingInteraction!: AutoLayoutSpacingInteraction;
  private autoLayoutCanvasPoint: Point | null = null;
  private autoLayoutPointerRelevant = false;
  private autoLayoutSelectionKey: SceneTargetKey | null = null;
  private autoLayoutToolIsMove = false;
  private autoLayoutViewportKey = '';
  private autoLayoutVisualHitKey: string | null = null;
  /** Time spent inside one spacing band, keyed by frame and handle. */
  private readonly autoLayoutVisualDwell = new DwellTimer(
    AUTO_LAYOUT_VISUAL_DWELL_MS,
    (key) => {
      if (
        this.autoLayoutSelectionKey !== this.currentAutoLayoutSelectionKey() ||
        !this.autoLayoutToolIsMove ||
        this.spacingInteraction?.activeHit ||
        this.autoLayoutViewportKey !== this.currentAutoLayoutViewportKey()
      )
        return;
      const hit = this.autoLayoutPointer?.target;
      if (!hit || key !== `${hit.frameId}/${hit.handle.id}`) return;
      this.autoLayoutVisualHitKey = key;
      this.context.requestRender();
    },
  );

  get autoLayoutPointer(): AutoLayoutPointer | null {
    const canvasPoint = this.autoLayoutCanvasPoint;
    const context = this.context;
    const worldPoint = canvasPoint
      ? screenToWorld(canvasPoint.x, canvasPoint.y, context.state.getViewport())
      : null;
    const readTarget = (): AutoLayoutCanvasHit | null => {
      if (!worldPoint || !canvasPoint) return null;
      const active = this.spacingInteraction?.activeHit;
      if (active)
        return (
          resolveAutoLayoutCanvasState(context, worldPoint, false, active)
            ?.hit ?? null
        );
      const hit = resolveAutoLayoutCanvasState(context, worldPoint)?.hit;
      return hit &&
        this.resolveSpacingWinner(hit, worldPoint, canvasPoint) === 'spacing'
        ? hit
        : null;
    };
    const readVisualTarget = (): AutoLayoutCanvasHit | null => {
      if (
        !this.autoLayoutVisualHitKey ||
        !this.autoLayoutToolIsMove ||
        context.state.getActiveTool().activeTool !== 'move' ||
        this.autoLayoutViewportKey !== this.currentAutoLayoutViewportKey()
      )
        return null;
      const hit = readTarget();
      return hit &&
        this.autoLayoutVisualHitKey === `${hit.frameId}/${hit.handle.id}` &&
        this.autoLayoutSelectionKey === this.currentAutoLayoutSelectionKey()
        ? hit
        : null;
    };
    return worldPoint
      ? {
          worldPoint,
          activeHit: this.spacingInteraction?.activeHit,
          get target() {
            return readTarget();
          },
          get visualTarget() {
            return readVisualTarget();
          },
        }
      : null;
  }

  clearAutoLayoutPointer(): void {
    this.autoLayoutVisualDwell.cancel();
    this.autoLayoutVisualHitKey = null;
    if (this.autoLayoutCanvasPoint === null) return;
    this.autoLayoutCanvasPoint = null;
    this.autoLayoutPointerRelevant = false;
    this.context.requestRender();
  }

  clearPointerHover(): void {
    this.lastHoverPoint = null;
    this.lastHoverEvent = null;
    this.clearAutoLayoutPointer();
    this.setHoverTarget(null);
  }

  private updateAutoLayoutPointer(point: Point, force = false): void {
    const selectionKey = this.currentAutoLayoutSelectionKey();
    const toolIsMove = this.context.state.getActiveTool().activeTool === 'move';
    const viewportKey = this.currentAutoLayoutViewportKey();
    const contextChanged =
      selectionKey !== this.autoLayoutSelectionKey ||
      toolIsMove !== this.autoLayoutToolIsMove ||
      viewportKey !== this.autoLayoutViewportKey;
    this.autoLayoutSelectionKey = selectionKey;
    this.autoLayoutToolIsMove = toolIsMove;
    this.autoLayoutViewportKey = viewportKey;
    const previous = this.autoLayoutCanvasPoint;
    if (
      !force &&
      !contextChanged &&
      previous?.x === point.x &&
      previous.y === point.y
    )
      return;
    this.autoLayoutCanvasPoint = point;
    // The wake gate reads only candidate components. Layout and instance-tree
    // resolution belong to the collector or an explicit target read, not every
    // pointer event. The previous flag lets leaving the frame erase its chrome.
    const relevant = this.isAutoLayoutPointerRelevant();
    // The timer belongs to a specific band, not a pointer position. Movement
    // within that band preserves both the countdown and a revealed visual.
    const hit =
      relevant &&
      this.autoLayoutSelectionKey &&
      !this.spacingInteraction?.activeHit
        ? this.autoLayoutPointer?.target
        : null;
    const hitKey = hit ? `${hit.frameId}/${hit.handle.id}` : null;
    const staysInRevealedHit =
      !contextChanged &&
      hitKey !== null &&
      this.autoLayoutVisualHitKey === hitKey;
    if (!staysInRevealedHit) {
      this.autoLayoutVisualHitKey = null;
      if (contextChanged || this.autoLayoutVisualDwell.pending !== hitKey) {
        this.autoLayoutVisualDwell.cancel();
        if (hitKey) this.autoLayoutVisualDwell.schedule(hitKey);
      }
    }
    if (relevant || this.autoLayoutPointerRelevant)
      this.context.requestRender();
    this.autoLayoutPointerRelevant = relevant;
  }

  private isAutoLayoutPointerRelevant(): boolean {
    const { state } = this.context;
    const selection = state.getSelection();
    if (
      state.getActiveTool().activeTool !== 'move' ||
      selection.targets.size > 1
    )
      return false;
    const candidates = [...selection.targets.values(), selection.hoveredTarget];
    return candidates.some((target) => {
      if (!target) return false;
      if (target.kind === 'instance-layer') return true;
      const node = this.context.localScene.getEffectiveNode(target.nodeId);
      return Boolean(
        node?.components.children?.flexLayout || node?.components.instance,
      );
    });
  }

  private currentAutoLayoutSelectionKey(): SceneTargetKey | null {
    const targets = this.context.state.getSelection().targets;
    return targets.size === 1
      ? sceneTargetKey(targets.values().next().value!)
      : null;
  }

  private currentAutoLayoutViewportKey(): string {
    const { x, y, scale } = this.context.state.getViewport();
    return `${x}/${y}/${scale}`;
  }

  private syncAutoLayoutSelection(): void {
    const key = this.currentAutoLayoutSelectionKey();
    const toolIsMove = this.context.state.getActiveTool().activeTool === 'move';
    const viewportKey = this.currentAutoLayoutViewportKey();
    if (
      key === this.autoLayoutSelectionKey &&
      toolIsMove === this.autoLayoutToolIsMove &&
      viewportKey === this.autoLayoutViewportKey
    )
      return;
    this.autoLayoutSelectionKey = key;
    this.autoLayoutToolIsMove = toolIsMove;
    this.autoLayoutViewportKey = viewportKey;
    this.autoLayoutVisualHitKey = null;
    this.autoLayoutVisualDwell.cancel();
    if (this.autoLayoutCanvasPoint)
      this.updateAutoLayoutPointer(this.autoLayoutCanvasPoint, true);
  }

  /**
   * This handler performs TWO measured gestures, and which one is running is a
   * question about the moment, not about the handler: a press that picks a node
   * is `selection`, and the movement that follows is `drag`. Both come from the
   * same object, which is why the classification is asked per event rather than
   * declared once.
   *
   * A pointer-up ends the drag, so the layer asks BEFORE dispatching — see
   * `InteractionLayer.route`. Reading `activeInteraction` afterwards would
   * report the release of a drag as a selection.
   */
  latencyGesture(): InputGesture {
    return this.activeInteraction === this.nodeDrag ? 'drag' : 'selection';
  }
  readonly priority = 50;
  /**
   * Controls painted ON TOP of the selection box — path vertices, corner-radius
   * handles, resize/rotate handles. They are offered the press first, so a
   * handle sitting on the box's own edge is a resize and not a drag of the box.
   */
  private controlInteractions: CanvasInteraction[] = [];
  private activeInteraction: CanvasInteraction | null = null;
  /**
   * One selection gesture may be persisting after its pointer stream ended.
   * Keep that serialization local to this handler: navigation and other input
   * handlers remain responsive, while no second selection gesture can replace
   * the long-lived TransformInteraction's captured terminal state.
   */
  private terminalTask: Promise<void> | null = null;
  private selectionIntent: SelectionInteractionCompletion | null = null;

  private finishSelectionIntent(
    committed: boolean,
    owner = this.selectionIntent,
  ): void {
    if (owner === null || this.selectionIntent !== owner) return;
    this.selectionIntent = null;
    owner(committed);
  }
  private disposed = false;
  private transformInteraction!: TransformInteraction;
  private rotationSession!: SelectionRotationSession;
  private unsubscribeRotationSession: (() => void) | null = null;
  private unsubscribeModifierKeys: (() => void) | null = null;
  /** Where hover was last asked, so a modifier key can re-ask it without a move. */
  private lastHoverPoint: { canvasX: number; canvasY: number } | null = null;
  private lastHoverEvent: PointerEvent | KeyboardEvent | null = null;
  private marqueeInteraction!: MarqueeInteraction;
  private nodeDrag!: NodeDragInteraction;
  private lastPointerDownTime = 0;
  private lastPointerDownTargetKey: SceneTargetKey | null = null;
  private clickCount = 0;

  /** Set on shift-click over a hit node; consumed on pointerup or pointermove past the drag threshold. */
  private pendingShiftToggleTarget: SceneTarget | null = null;
  private pendingShiftStartPoint: Point | null = null;
  /** The already-selected node to drag if a pending Shift-click becomes a gesture. */
  private pendingShiftDragTargetId: string | null = null;

  /** Set on a selection grab; consumed by a pointerup that never became a drag. */
  private deferredBoxClick: DeferredBoxClick | null = null;

  /**
   * The direct child a guarded double-click has earned but not yet been given.
   *
   * Set on the SECOND press over a guarded pair and consumed only by a release
   * that never travelled and was not cancelled, which is what makes "a second
   * press that becomes a drag" and "a second press that is cancelled" leave the
   * parent selected without either case being written out separately.
   */
  private pendingGuardedEntry: SceneTarget | null = null;

  /**
   * The scene as it is currently DRAWN, and the search for what a gesture has
   * carried away from where the spatial index files it — see `drawnScene`.
   *
   * Every pointing question this handler asks goes through here, so what the
   * pointer is over and what the canvas outlines are one picture rather than
   * two. Without the merge the hit test answers about where a dragged element
   * WAS, while the outline is drawn where it IS, and the two agree only until
   * the pointer leaves the element's pre-gesture footprint.
   */
  private pointingScene(): DrawnScene {
    return drawnScene(
      this.context.state.getGraph(),
      this.context.worldTransformCache,
      this.context.presence.getLocalPresence(),
      this.context.localScene,
      this.context.spatialIndex,
    );
  }

  private instanceEffectiveBox() {
    return instanceEffectiveHitBox(drawnSceneRead(this.context));
  }

  isActiveInMode(mode: InteractionMode): boolean {
    return mode === 'select' || mode === 'pathEdit';
  }

  init(context: SharedEngineContext): void {
    super.init(context);
    this.autoLayoutSelectionKey = this.currentAutoLayoutSelectionKey();
    this.autoLayoutToolIsMove =
      context.state.getActiveTool().activeTool === 'move';
    this.autoLayoutViewportKey = this.currentAutoLayoutViewportKey();
    this.rotationSession = new SelectionRotationSession();
    const observeRotationSession = () => {
      this.rotationSession.observeSelection(
        context.state.getGraph(),
        new Set(selectedNodeIds(context.state.getSelection())),
      );
      this.syncAutoLayoutSelection();
    };
    observeRotationSession();
    this.unsubscribeRotationSession = context.state.subscribe(
      observeRotationSession,
    );
    const onModifierKey = (e: KeyboardEvent) => {
      if (!isModifierKeyEvent(e) || this.lastHoverPoint === null) return;
      this.lastHoverEvent = e;
      const { canvasX, canvasY } = this.lastHoverPoint;
      this.updateHover(
        canvasX,
        canvasY,
        screenToWorld(canvasX, canvasY, context.state.getViewport()),
        normalizeCanvasModifiers(e).primary,
      );
    };
    const offKeydown = context.keyboard.onKeydown(onModifierKey);
    const offKeyup = context.keyboard.onKeyup(onModifierKey);
    this.unsubscribeModifierKeys = () => {
      offKeydown();
      offKeyup();
    };
    this.marqueeInteraction = new MarqueeInteraction(context);
    this.transformInteraction = new TransformInteraction(
      context,
      this.rotationSession,
    );
    this.nodeDrag = new NodeDragInteraction(context);
    this.cornerInteraction = new CornerRadiusInteraction(context);
    this.spacingInteraction = new AutoLayoutSpacingInteraction(
      context,
      (task) => {
        const terminal = this.trackTerminalTask(task)!;
        void context.interactionTasks.track(
          terminal.then(() => {
            const point = this.lastHoverPoint;
            if (this.disposed || this.isHoverSuppressed || !point) return;
            this.updateHover(
              point.canvasX,
              point.canvasY,
              screenToWorld(
                point.canvasX,
                point.canvasY,
                context.state.getViewport(),
              ),
              this.lastHoverEvent
                ? normalizeCanvasModifiers(this.lastHoverEvent).primary
                : false,
            );
          }),
        );
      },
    );
    this.controlInteractions = [
      new PathEditInteraction(context),
      this.cornerInteraction,
      this.transformInteraction,
    ];
  }

  private get interactions(): CanvasInteraction[] {
    return [
      this.spacingInteraction,
      ...this.controlInteractions,
      this.nodeDrag,
      this.marqueeInteraction,
    ];
  }

  canHandle(event: PointerEvent, _canvas: HTMLCanvasElement): boolean {
    return event.button === 0;
  }

  private resolveInstanceBodyHit(
    rawHitId: string | null,
    worldPoint: Point,
  ): InstanceBodyHit | null {
    if (rawHitId === null) return null;
    const state = this.context.state;
    const read = drawnSceneRead(this.context);
    const graph = read.graph;
    const root = graph.getNode(rawHitId);
    if (!root || !hasComponent(root, 'instance')) return null;
    const tree = resolveInstanceTree({
      ...read,
      instanceId: root.id,
    });
    if (!tree) return null;
    // The layers inside an instance get the SAME allowance as anything else on
    // the canvas — `hitTestGrab` has already forgiven that much reaching the
    // instance itself, and a user cannot see the boundary that would explain
    // why the hairline inside one is harder to point at than the hairline
    // beside it.
    const hit = findInstanceLayerHit(
      tree,
      worldPoint,
      screenDistanceToWorld(SLICE_OUTLINE_HIT_PX, state.getViewport()),
      screenDistanceToWorld(GRAB_HIT_PADDING, state.getViewport()),
    );
    if (!hit) return null;
    return {
      raw: hit.layer,
      distance: hit.distance,
      ...resolveInstanceClickTarget(
        tree,
        hit.layer,
        state.getSelection().targets.values(),
      ),
    };
  }

  /**
   * A name label is the weakest grab surface: content drawn under the pointer
   * wins over it, except the label's owner and its ancestors, which the label
   * sits on by construction. Content within grab reach only still loses.
   */
  private labelYieldsTo(
    graph: SceneGraphLike,
    labelId: string,
    rawHitId: string | null,
    worldPoint: Point,
    selectedIds: ReadonlySet<string>,
  ): boolean {
    if (rawHitId === null || rawHitId === labelId) return false;
    if (graph.getAncestors(labelId).some((node) => node.id === rawHitId))
      return false;
    const viewport = this.context.state.getViewport();
    return (
      nodeHitDistance(
        graph,
        rawHitId,
        worldPoint,
        SLICE_OUTLINE_HIT_PX / viewport.scale,
        selectedIds,
        0,
        this.instanceEffectiveBox(),
      ) === 0
    );
  }

  /** The spacing knob a press here would pick, with the arbitration it wins or loses. */
  private spacingPressAt(
    worldPoint: Point,
    canvasPoint: Point,
    bodyId?: string | null,
    scene?: ReturnType<SelectionHandler['pointingScene']>,
  ): { state: AutoLayoutCanvasState; winner: AutoLayoutCompetitor } | null {
    const state = resolveAutoLayoutCanvasState(this.context, worldPoint);
    if (!state?.editHit) return null;
    return {
      state,
      winner: this.resolveSpacingWinner(
        state.editHit,
        worldPoint,
        canvasPoint,
        bodyId,
        scene,
      ),
    };
  }

  private resolveSpacingWinner(
    spacingHit: AutoLayoutCanvasHit,
    worldPoint: Point,
    canvasPoint: Point,
    bodyId?: string | null,
    scene = this.pointingScene(),
  ): AutoLayoutCompetitor {
    const viewport = this.context.state.getViewport();
    const selectedIds = selectedNodeIds(this.context.state.getSelection());
    const rawHitId =
      bodyId === undefined
        ? hitTestGrab(
            scene.graph,
            worldPoint,
            viewport,
            this.context.spatialIndex,
            selectedIds,
            this.instanceEffectiveBox(),
            scene.unindexed,
          )
        : bodyId;
    const labels = this.context.getPlugin<{
      hitTestLabel(x: number, y: number): string | null;
      hitTestLabelDistance?(x: number, y: number): number | null;
    }>('containerLabels');
    const { x, y } = canvasPoint;
    const candidates: Array<{
      kind: AutoLayoutCompetitor;
      distancePx: number;
    }> = [];
    const transform = this.transformInteraction.hitDistance(x, y);
    const corner = this.cornerInteraction.hitDistance(x, y);
    if (transform !== null)
      candidates.push({ kind: 'transform', distancePx: transform });
    if (corner !== null)
      candidates.push({ kind: 'corner', distancePx: corner });
    // A label that yields to the content under the pointer is no surface here
    // either, as for the press and the hover.
    const labelId = labels?.hitTestLabel(x, y) ?? null;
    if (
      labels &&
      labelId &&
      !this.labelYieldsTo(scene.graph, labelId, rawHitId, worldPoint, selectedIds)
    )
      candidates.push({
        kind: 'label',
        distancePx: labels.hitTestLabelDistance?.(x, y) ?? 0,
      });
    // A broad-phase instance id stands for every virtual descendant. Compare
    // exact scene targets before excluding the active frame's own body.
    const instanceBody = this.resolveInstanceBodyHit(rawHitId, worldPoint);
    if (
      instanceBody &&
      sceneTargetKey(instanceBody.raw.target) !==
        sceneTargetKey(spacingHit.target)
    ) {
      candidates.push({
        kind: 'body',
        distancePx: instanceBody.distance * viewport.scale,
      });
    } else if (!instanceBody && rawHitId && rawHitId !== spacingHit.frameId)
      candidates.push({
        kind: 'body',
        distancePx:
          nodeHitDistance(
            scene.graph,
            rawHitId,
            worldPoint,
            SLICE_OUTLINE_HIT_PX / viewport.scale,
            selectedIds,
            GRAB_HIT_PADDING / viewport.scale,
            this.instanceEffectiveBox(),
          ) * viewport.scale,
      });
    return arbitrateAutoLayoutHit(spacingHit, candidates);
  }

  onPointerDown(event: PointerEvent, canvas: HTMLCanvasElement): void {
    if (this.disposed || this.terminalTask !== null) return;
    this.finishSelectionIntent(false);
    const tasks = this.context.interactionTasks;
    const finish = this.context.state.beginSelectionInteraction?.();
    const revision = finish ? tasks.capturePresentation() : null;
    const owner =
      finish && revision !== null
        ? Object.assign(
            (committed: boolean) =>
              finish(committed && tasks.isPresentationCurrent(revision)),
            {
              isCurrent: () =>
                finish.isCurrent?.() !== false &&
                tasks.isPresentationCurrent(revision),
            },
          )
        : null;
    this.selectionIntent = owner;
    try {
      this.processPointerDown(event, canvas);
    } catch (error) {
      this.finishSelectionIntent(false, owner);
      throw error;
    }
  }

  private processPointerDown(
    event: PointerEvent,
    canvas: HTMLCanvasElement,
  ): void {
    // Pressing the canvas settles an open inline spacing value; the press
    // only dismisses it, since its commit gates the rest of this stream.
    if (this.spacingInteraction.settleInput()) return;
    // A new press supersedes whatever the previous one had earned but never
    // collected, so an abandoned stream can never settle onto this one.
    this.pendingGuardedEntry = null;
    const canvasRect = canvas.getBoundingClientRect();
    const viewport = this.context.state.getViewport();
    const canvasX = event.clientX - canvasRect.left;
    const canvasY = event.clientY - canvasRect.top;
    const worldPoint = screenToWorld(canvasX, canvasY, viewport);
    const modifiers = normalizeCanvasModifiers(event);

    const textEditing = this.context.textEditing;
    const editingState = this.context.state.getEditingState();

    // 1. Label hit (screen-space) — clicking a container's name label always
    //    selects that container, regardless of drill scope. Ordinary
    //    top-level frames with children have label-only bodies; sections and
    //    Auto Layout frames also offer their body as a selection surface.
    const labels = this.context.getPlugin<{
      hitTestLabel(x: number, y: number): string | null;
      hitTestLabelDistance?(x: number, y: number): number | null;
    }>('containerLabels');
    let labelHitId = labels?.hitTestLabel(canvasX, canvasY) ?? null;

    // 2. Body grab resolver (world-space, deepest visible). Every element is
    //    grabbable from within GRAB_HIT_PADDING of the shape it draws; the
    //    current selection is passed so an already-selected slice is grabbable
    //    from its interior instead of falling through to the node underneath.
    //    Asked of the scene as DRAWN, so a press lands on what the user can see
    //    even while a gesture holds an element away from its committed place.
    const { graph, unindexed } = this.pointingScene();
    const selectedIds = selectedNodeIds(this.context.state.getSelection());
    const rawHitId = hitTestGrab(
      graph,
      worldPoint,
      viewport,
      this.context.spatialIndex,
      selectedIds,
      this.instanceEffectiveBox(),
      unindexed,
    );
    if (
      labelHitId &&
      this.labelYieldsTo(graph, labelHitId, rawHitId, worldPoint, selectedIds)
    )
      labelHitId = null;

    // Arbitrate only when a visible AL control overlaps the press. Other
    // selections retain the established control/label dispatch untouched.
    const spacingPress =
      this.context.state.isEditable() && this.isAutoLayoutPointerRelevant()
        ? this.spacingPressAt(
            worldPoint,
            { x: canvasX, y: canvasY },
            rawHitId,
            {
              graph,
              unindexed,
            },
          )
        : null;
    const spacingHit = spacingPress?.state.editHit;
    let spacingWinner: AutoLayoutCompetitor | null = null;
    const pressedLabelId = labelHitId;
    if (spacingPress && spacingHit) {
      spacingWinner = spacingPress.winner;
      if (spacingWinner !== 'label') labelHitId = null;
      const interaction =
        spacingWinner === 'spacing'
          ? this.spacingInteraction
          : spacingWinner === 'corner'
            ? this.cornerInteraction
            : spacingWinner === 'transform'
              ? this.transformInteraction
              : null;
      const started =
        interaction === this.spacingInteraction
          ? this.spacingInteraction.onResolvedPointerDown(
              event,
              worldPoint,
              spacingPress.state,
            )
          : interaction?.onPointerDown(event, worldPoint, canvasRect);
      if (started && interaction) {
        if (interaction === this.spacingInteraction) {
          this.autoLayoutVisualDwell.cancel();
          this.autoLayoutVisualHitKey = null;
        }
        this.updateAutoLayoutPointer({ x: canvasX, y: canvasY });
        this.activeInteraction = interaction;
        return;
      }
      // A spacing control that declined the press leaves it to the ordinary
      // label, control and body dispatch below.
      if (spacingWinner === 'spacing') {
        spacingWinner = null;
        labelHitId = pressedLabelId;
      }
    }

    // 3. Label hit short-circuits drill: clicking a container's name label
    //    selects that container directly. The only way to select a top-level
    //    frame with children is via its label (its body is label-only).
    //    Shift-label-click defers to pointerup for the toggle path.
    if (labelHitId) {
      const labelTarget = nodeSceneTarget(labelHitId);
      if (this.context.state.canSelectTarget?.(labelTarget) === false) return;
      if (event.shiftKey) {
        this.pendingShiftToggleTarget = labelTarget;
        this.pendingShiftStartPoint = worldPoint;
        this.pendingShiftDragTargetId = selectedIds.has(labelHitId)
          ? labelHitId
          : null;
        return;
      }
      this.lastPointerDownTime = Date.now();
      this.lastPointerDownTargetKey = sceneTargetKey(labelTarget);
      this.clickCount = 1;
      if (
        selectedIds.size > 1 &&
        !modifiers.primary &&
        this.tryGrabSelectionBox(
          worldPoint,
          modifiers,
          { target: labelTarget },
          true,
        )
      )
        return;

      this.context.state.select([labelTarget], 'preview');
      // A container's name label is a GRAB SURFACE for its node: it is painted
      // ABOVE the body (outside the hit-test), so arm the move gesture on it
      // directly through the same primitive the body hit funnels into. A plain
      // click stays a pure select (a zero-move drag commits nothing); a drag
      // moves the container — label and body share one drag path.
      if (this.context.state.getActiveTool().activeTool === 'move') {
        this.armDrag(labelHitId, worldPoint);
      }
      return;
    }

    // Controls are painted above the selected body, so they own the press
    // before body-level modifier semantics (the primary drill / Shift toggle).
    // This is also what lets a resize begin with either modifier already held.
    for (const interaction of spacingWinner || !this.context.state.isEditable()
      ? []
      : this.controlInteractions) {
      if (interaction.onPointerDown(event, worldPoint, canvasRect)) {
        this.activeInteraction = interaction;
        return;
      }
    }

    // 4. Step-by-step drill: ordinary nodes use the concrete graph hierarchy;
    //    an instance broad-phase hit resolves only that instance's virtual tree.
    const ordinaryHit = rawHitId
      ? resolveClickTarget(
          graph,
          rawHitId,
          pointingScopeIds(this.context.state.getSelection()),
        )
      : null;
    const ordinaryHitId = ordinaryHit?.target ?? null;
    const instanceHit =
      rawHitId !== null &&
      (modifiers.primary ||
        selectedIds.has(rawHitId) ||
        ordinaryHitId === rawHitId)
        ? this.resolveInstanceBodyHit(rawHitId, worldPoint)
        : null;
    const drilledTarget =
      instanceHit?.target ??
      (ordinaryHitId === null ? null : nodeSceneTarget(ordinaryHitId));

    // 5. Keep initial coincident-box entry protection. The hierarchy resolver
    // also supplies a direct child for any closed container, irrespective of
    // child type or size. Both use the same completed-click settlement below.
    // Once a child establishes a scope, siblings must stay reachable even if
    // their boxes coincide. The size-based guard only governs initial pointing.
    const childEntry = instanceHit
      ? instanceHit.childEntry
      : ordinaryHit?.childEntry
        ? nodeSceneTarget(ordinaryHit.childEntry)
        : null;
    const guarded =
      drilledTarget === null
        ? null
        : resolvePointingBodyTarget(
            { target: drilledTarget, childEntry },
            drawnSceneRead(this.context),
            this.context.state.getSelection().targets,
          );
    const child = guarded?.guardedChild ?? null;
    const pendingChild =
      child && this.context.state.canSelectTarget?.(child) !== false
        ? child
        : null;
    const hitTarget = guarded?.target ?? null;
    if (hitTarget && this.context.state.canSelectTarget?.(hitTarget) === false)
      return;
    const hitNodeId = hitTarget?.kind === 'node' ? hitTarget.nodeId : null;
    const hitKey = hitTarget === null ? null : sceneTargetKey(hitTarget);

    // Track click count for double/triple click on the effective hit.
    const previousPressAt = this.lastPointerDownTime;
    this.recordClick(hitTarget);

    // The primary modifier bypasses the drill gate and selects the raw hit. It
    // must also arm the move on it, or holding the modifier turns every drag
    // into a click.
    if (modifiers.primary && rawHitId && this.clickCount === 1) {
      const deepTarget = primaryTarget(rawHitId, instanceHit);
      this.context.state.select([deepTarget], 'preview');
      if (
        deepTarget.kind === 'node' &&
        this.context.state.getActiveTool().activeTool === 'move'
      ) {
        this.armDrag(deepTarget.nodeId, worldPoint);
      }
      return;
    }

    // Shift-click on a hit node → defer toggle until pointerup. If the pointer
    // moves past the drag threshold before that, we hand off to the marquee
    // interaction with the current selection as previousSelection (shift-drag
    // marquee-extend) and the toggle is cancelled.
    //
    // A GUARDED hit takes this branch on every press, not only the first.
    // Shift's target is the guarded parent, and a second Shift press inside the
    // double-click window would otherwise fall past here and be spent entering
    // the child — which is the one thing Shift must never do.
    if (
      event.shiftKey &&
      hitTarget &&
      (this.clickCount === 1 || pendingChild != null)
    ) {
      this.pendingShiftToggleTarget = hitTarget;
      this.pendingShiftStartPoint = worldPoint;
      this.pendingShiftDragTargetId =
        hitTarget.kind === 'node' && selectedIds.has(hitTarget.nodeId)
          ? hitTarget.nodeId
          : null;
      return;
    }

    // Click outside edited node — exit editing.
    // Clicks inside the edited node are handled natively by the PM EditorView
    // overlay (the product text-editor feature). No call into a renderer-side
    // text-editing manager — that was the pre-refactor architecture; PM now
    // owns the text-editing surface.
    if (
      editingState.nodeId &&
      (hitTarget?.kind !== 'node' || hitNodeId !== editingState.nodeId)
    ) {
      textEditing?.exitEditing();
    }

    // If already editing this node, let the PM EditorView overlay handle the click natively.
    if (editingState.nodeId && hitNodeId === editingState.nodeId) {
      return;
    }

    // A guarded pair owes its child a COMPLETED second click, so the entry is
    // only ARMED here and the press goes on to mean exactly what a press on the
    // parent means. That is what leaves the parent selected and owning the
    // gesture when this press turns out to be a drag or is cancelled.
    //
    // It reads `>= 2` where the plain double-click below reads `=== 2`. The
    // shared counter and its window are untouched — but that counter advances
    // on every PRESS, and a press that was cancelled or became a drag is
    // exactly the one this guard refuses to call a click. Reading the count
    // loosely is what keeps those presses from consuming the pair.
    //
    // It also requires the parent to ALREADY hold the selection, which is what
    // a first click leaves behind — by this guard, or by the ordinary drill
    // that bubbles to a group or an instance root. Without it a primary-
    // modifier press, which bypasses to the child and still advances the
    // counter, would leave the next ordinary click looking like a pair's second.
    //
    // Entering the child ends the pair. The selected-aware guard then keeps
    // subsequent ordinary clicks on that child instead of returning its parent.
    if (
      this.clickCount >= 2 &&
      pendingChild != null &&
      hitKey !== null &&
      this.context.state.getSelection().targets.has(hitKey)
    ) {
      this.pendingGuardedEntry = pendingChild;
    }

    const doubleClickTarget =
      this.clickCount === 2 && this.pendingGuardedEntry === null
        ? hitTarget
        : null;
    // A quick second press can turn into a move. Let the multi-selection own
    // it before double-click selection or inline editing can change the roots.
    if (
      doubleClickTarget &&
      selectedIds.size > 1 &&
      !modifiers.primary &&
      this.tryGrabSelectionBox(
        worldPoint,
        modifiers,
        { target: doubleClickTarget, doubleClickAt: this.lastPointerDownTime },
        rawHitId === hitNodeId,
      )
    ) {
      // The second press only counts after release without movement. Keep the
      // original click available for a retry without extending its window.
      this.clickCount = 1;
      this.lastPointerDownTime = previousPressAt;
      return;
    }

    if (
      doubleClickTarget && this.selectDoubleClickTarget(doubleClickTarget, graph)
    )
      return;

    // Instance descendants have no materialized node id to hand to a concrete
    // node drag. Position edits are restricted for this target profile, so the
    // body press selects the logical target and stops before legacy gestures.
    if (hitTarget?.kind === 'instance-layer') {
      this.context.state.select([hitTarget], 'preview');
      return;
    }

    // The selection box's interior: arm the move WITHOUT touching the selection
    // and leave what the press means to the release.
    if (this.tryGrabSelectionBox(worldPoint, modifiers, { target: hitTarget }))
      return;

    // A guarded press no selection box claimed. The parent is what this press
    // selects AND what any drag out of it must move, so both are settled here
    // rather than left to the body grab below, which would drill straight back
    // into the child the guard exists to keep behind a double click.
    if (pendingChild != null && hitTarget !== null) {
      this.context.state.select([hitTarget], 'preview');
      if (
        hitNodeId !== null &&
        this.context.state.getActiveTool().activeTool === 'move'
      ) {
        this.armDrag(hitNodeId, worldPoint);
      }
      return;
    }

    // Neither a control nor the selection — grab the element under the pointer…
    if (this.tryGrabBody(rawHitId, worldPoint, modifiers)) return;

    // …or rubber-band from empty canvas.
    if (this.marqueeInteraction.onPointerDown(event, worldPoint, canvasRect)) {
      this.activeInteraction = this.marqueeInteraction;
    }
  }

  /** Select a double-click target and report whether it consumed the press. */
  private selectDoubleClickTarget(
    target: SceneTarget,
    graph: SceneGraphLike,
  ): boolean {
    const { state, textEditing } = this.context;
    state.select([target], 'preview');
    if (target.kind === 'instance-layer' || !state.isEditable()) return true;

    const inlineEditMode = getInlineEditMode(graph.getNode(target.nodeId));
    if (inlineEditMode === 'text' && textEditing) {
      textEditing.enterEditing(target.nodeId);
      return true;
    }
    if (inlineEditMode === 'contour') {
      state.setEditingPathId(target.nodeId);
      return true;
    }
    return false;
  }

  /**
   * Arm the move on an already-resolved node. Roots are read after this press's
   * selection writes, so the gesture carries the selection the user sees.
   */
  private armDrag(primaryId: string, anchorWorld: Point): boolean {
    if (!this.context.state.isEditable()) return false;
    const origin: NodeDragOrigin = {
      primaryId,
      rootIds: [...selectedNodeIds(this.context.state.getSelection())],
      anchorWorld,
    };
    if (!this.nodeDrag.beginDragFor(origin)) return false;
    this.activeInteraction = this.nodeDrag;
    return true;
  }

  /**
   * Resolve the hit to what a press GRABS, then select and arm it. Returns false
   * when it resolved to nothing, so the marquee takes the press.
   */
  private tryGrabBody(
    rawHitId: string | null,
    worldPoint: Point,
    modifiers: CanvasModifiers,
  ): boolean {
    if (rawHitId === null) return false;
    const state = this.context.state;
    if (state.getActiveTool().activeTool !== 'move') return false;

    // Re-read the selection: a double-click that fell through to here has
    // already changed it, and the drill scope is a function of what is selected.
    const { graph } = this.pointingScene();
    const selectedIds = selectedNodeIds(state.getSelection());

    // A selected node is grabbed as itself, not drilled into. Its interior was
    // claimed by the selection-box grab; what arrives here is the forgiven reach.
    const nodeId = selectedIds.has(rawHitId)
      ? rawHitId
      : findClickTarget(
          graph,
          rawHitId,
          pointingScopeIds(state.getSelection()),
        );
    if (nodeId === null) return false;
    const target = nodeSceneTarget(nodeId);
    if (state.canSelectTarget?.(target) === false) return true;

    // Shift only reaches here for a hit the guarded branch above left unclaimed
    // (it returns for every `hitTarget`), and it keeps its toggle meaning.
    if (modifiers.axisLock) {
      state.toggleSelect(target, 'preview');
    } else if (!selectedIds.has(nodeId)) {
      state.select([target], 'preview');
    }

    if (!graph.getNode(nodeId)) return false;
    if (!state.isEditable()) return true;
    return this.armDrag(nodeId, worldPoint);
  }

  /**
   * Claim a press that landed inside one of the drawn selection boxes: begin a
   * move of the WHOLE selection and record what the release should select if the
   * pointer never travels. Returns false when the press was not on the box, and
   * the ordinary canvas interactions take it.
   *
   * SHIFT IS NOT OFFERED THE BOX. Shift means "extend or toggle the selection",
   * which is a selection operation and not a drag, so under Shift the box is not
   * a surface at all: a shift-press keeps its deferred toggle over a hit element
   * and its marquee-extend over empty space, both untouched by this path.
   *
   * WHICH ELEMENT LEADS THE MOVE. A drag needs one node as its primary — the one
   * whose reparenting is previewed — and every other selected node follows by the
   * same delta. The element under the pointer leads when it is itself selected,
   * which keeps grabbing a member of a multi-selection exactly the gesture it has
   * always been; otherwise the grabbed box's first member leads, because a press
   * on empty space (or on an element that is NOT part of the selection) names no
   * member of its own.
   *
   * A DRAG THAT STARTS ON AN UNSELECTED ELEMENT INSIDE THE BOX MOVES THE
   * SELECTION, not that element. The rule is what makes the box predictable: its
   * interior answers the same way everywhere, so what a press will do can be read
   * off what is drawn rather than off what happens to lie underneath. The element
   * is one click away from being the selection (that is the row above), and from
   * there it drags like anything else.
   */
  private tryGrabSelectionBox(
    worldPoint: Point,
    modifiers: CanvasModifiers,
    click: DeferredBoxClick,
    allowSelectedTargetOutsideBox = false,
  ): boolean {
    if (modifiers.axisLock) return false;
    if (this.context.state.getActiveTool().activeTool !== 'move') return false;

    const selection = this.context.state.getSelection();
    if (
      selection.targets.size > 1 &&
      this.context.state.isMultiSelectionBoxVisible?.() === false
    )
      return false;
    const selectedIds = selectedNodeIds(selection);
    if (selectedIds.size === 0) return false;
    const selectedTargetId =
      click.target?.kind === 'node' && selectedIds.has(click.target.nodeId)
        ? click.target.nodeId
        : null;

    // Labels and the forgiven reach of a selected member can be outside the
    // box. For other presses, grab the same box the chrome draws.
    let grabbed = allowSelectedTargetOutsideBox ? selectedTargetId : null;
    if (grabbed === null) {
      const scene = drawnSceneRead(this.context);
      const resolvedTargets = resolveSelectedInstanceTargets(
        selection,
        scene,
      );
      const scopes = selectionScopeBoxes({
        selectedIds,
        graph: scene.graph,
        presence: EVALUATED_SCENE_PRESENCE,
        worldTransformCache: this.context.worldTransformCache,
        resolvedNodeTargets: resolvedInstanceRootTargets(resolvedTargets),
      });
      const scopeIndex = hitTestSelectionScopeBoxes(worldPoint, scopes);
      if (scopeIndex === null) return false;
      grabbed =
        selectedTargetId ?? scopes[scopeIndex]!.scope.members[0]?.id ?? null;
    }

    if (grabbed === null || !this.armDrag(grabbed, worldPoint)) return false;
    this.deferredBoxClick = click;
    return true;
  }

  onPointerMove(event: PointerEvent, canvas: HTMLCanvasElement): void {
    if (this.disposed) return;
    this.lastHoverEvent = event;
    if (this.terminalTask !== null) {
      // New input cannot start an interaction while its predecessor commits.
      // Retain only the latest hover point; do not rebuild the selection's
      // handle geometry for every queued mouse move during that same boundary.
      const rect = canvas.getBoundingClientRect();
      this.lastHoverPoint = {
        canvasX: event.clientX - rect.left,
        canvasY: event.clientY - rect.top,
      };
      return;
    }
    this.processAvailablePointerMove(event, canvas);
  }

  private processAvailablePointerMove(
    event: PointerEvent,
    canvas: HTMLCanvasElement,
  ): void {
    const owner = this.selectionIntent;
    try {
      this.processPointerMove(event, canvas);
    } catch (error) {
      this.finishSelectionIntent(false, owner);
      throw error;
    }
  }

  private processPointerMove(
    event: PointerEvent,
    canvas: HTMLCanvasElement,
  ): void {
    const canvasRect = canvas.getBoundingClientRect();
    const viewport = this.context.state.getViewport();
    const canvasX = event.clientX - canvasRect.left;
    const canvasY = event.clientY - canvasRect.top;
    const worldPoint = screenToWorld(canvasX, canvasY, viewport);

    if (this.activeInteraction === this.nodeDrag) {
      // Let the gesture classify this sample first. A plain press keeps its
      // contour without re-hit-testing; the first real movement clears hover
      // immediately and takes the same cheap suppression path as later samples.
      this.nodeDrag.onPointerMove(event, worldPoint, canvasRect);
      if (this.nodeDrag.isDragging) {
        this.updateHover(
          canvasX,
          canvasY,
          worldPoint,
          normalizeCanvasModifiers(event).primary,
        );
      }
      return;
    }

    this.updateHover(
      canvasX,
      canvasY,
      worldPoint,
      normalizeCanvasModifiers(event).primary,
    );

    // An explicit command owns selection now; finish the old pointer stream
    // normally, but do not let its marquee or deferred Shift click publish.
    if (
      this.selectionIntent?.isCurrent?.() === false &&
      (this.pendingShiftToggleTarget !== null ||
        this.activeInteraction === this.marqueeInteraction)
    )
      return;

    // Pending shift-click on a hit node: if the pointer moves past the drag
    // threshold, cancel the toggle. An already-selected node becomes a
    // Shift-modified node drag; an unselected hit becomes marquee-extend with
    // the current selection preserved as previousSelection. Text-drag inside a
    // text node is handled by PM natively in the editor overlay.
    if (
      this.pendingShiftToggleTarget !== null &&
      this.pendingShiftStartPoint !== null
    ) {
      const dx = worldPoint.x - this.pendingShiftStartPoint.x;
      const dy = worldPoint.y - this.pendingShiftStartPoint.y;
      if (
        exceedsDragThreshold(dx, dy, this.context.state.getViewport().scale)
      ) {
        const startPoint = this.pendingShiftStartPoint;
        const dragTargetId = this.pendingShiftDragTargetId;
        this.clearPendingShiftState();

        if (dragTargetId !== null) {
          const armed = this.armDrag(dragTargetId, startPoint);
          if (armed) this.nodeDrag.onPointerMove(event, worldPoint, canvasRect);
          return;
        }

        this.activeInteraction = this.marqueeInteraction;
        this.marqueeInteraction.onPointerDown(event, startPoint, canvasRect);
        this.marqueeInteraction.onPointerMove(event, worldPoint, canvasRect);
        return;
      }
      return;
    }

    if (this.activeInteraction) {
      this.activeInteraction.onPointerMove(event, worldPoint, canvasRect);
      return;
    }
    // The cursor promises what a press here does, so it asks the press's own
    // arbitration; a winning knob keeps the controls beneath it silent. Knobs
    // exist only past the cheap relevance gate, so an idle move pays nothing.
    const spacingPress = this.autoLayoutPointerRelevant
      ? this.spacingPressAt(worldPoint, { x: canvasX, y: canvasY })
      : null;
    const spacingWins = spacingPress?.winner === 'spacing';
    this.spacingInteraction.updateHoverCursor(
      spacingWins ? spacingPress.state : null,
    );
    if (spacingWins) return;
    for (const interaction of this.interactions) {
      interaction.onHover?.(event, canvasRect);
    }
  }

  private updateHover(
    canvasX: number,
    canvasY: number,
    worldPoint: { x: number; y: number },
    primary: boolean,
  ): void {
    const state = this.context.state;
    this.lastHoverPoint = { canvasX, canvasY };
    if (this.isHoverSuppressed) {
      // Keep the spacing control being edited; other idle pointer chrome goes.
      if (!this.spacingInteraction?.activeHit) this.clearAutoLayoutPointer();
      this.setHoverTarget(null);
      return;
    }
    this.updateAutoLayoutPointer({ x: canvasX, y: canvasY });

    // Skip hover entirely when the user is in a non-move tool — creation,
    // pen, pencil all have their own preview UX. Reads activeTool through
    // CanvasStateProvider so the renderer doesn't depend on the web tool store.
    if (state.getActiveTool().activeTool !== 'move') {
      if (state.getSelection().hoveredTarget !== null) state.setHovered(null);
      return;
    }

    const indicatorId = this.context
      .getPlugin<{
        hitTestWorkingIndicator?(x: number, y: number): string | null;
      }>('containerLabels')
      ?.hitTestWorkingIndicator?.(canvasX, canvasY);
    this.setHoverTarget(
      indicatorId
        ? nodeSceneTarget(indicatorId)
        : this.resolvePointingTarget(canvasX, canvasY, worldPoint, primary),
    );
  }

  /** Resolve native pointing without publishing hover, selection or edit state. */
  resolveTarget(point: Point, primary = false): SceneTarget | null {
    if (this.disposed || !this.context) return null;
    return (
      this.resolvePointingHit(
        point.x,
        point.y,
        screenToWorld(point.x, point.y, this.context.state.getViewport()),
        primary,
      )?.target ?? null
    );
  }

  /** Completed read-only clicks use the same entry guard and clock as canvas presses. */
  resolveClickTarget(
    point: Point,
    primary = false,
    additive = false,
  ): SceneTarget | null {
    if (this.disposed || !this.context) return null;
    const hit = this.resolvePointingHit(
      point.x,
      point.y,
      screenToWorld(point.x, point.y, this.context.state.getViewport()),
      primary,
    );
    const target = hit?.target ?? null;
    this.recordClick(target);
    if (
      !primary &&
      !additive &&
      this.clickCount >= 2 &&
      hit?.guardedChild &&
      target &&
      this.context.state.getSelection().targets.has(sceneTargetKey(target))
    )
      return hit.guardedChild;
    return target;
  }

  cancelClickSequence(): void {
    this.clickCount = 0;
    this.lastPointerDownTargetKey = null;
    this.lastPointerDownTime = 0;
  }

  /** Read-only presentations publish through the same native hover owner. */
  hover(point: Point | null, primary = false): void {
    if (this.disposed || !this.context) return;
    this.setHoverTarget(point ? this.resolveTarget(point, primary) : null);
  }

  /** A completed click may select/enter a child, but cannot start an edit. */
  select(point: Point, additive: boolean, primary = false): void {
    if (this.disposed || !this.context) return;
    const target = this.resolveClickTarget(point, primary, additive);
    const state = this.context.state;
    if (target) {
      if (additive) state.toggleSelect(target);
      else state.select([target]);
    } else if (!additive) state.clearSelection();
  }

  clear(): void {
    this.cancelClickSequence();
    if (this.disposed || !this.context) return;
    this.context.state.clearSelection();
    this.setHoverTarget(null);
  }

  private recordClick(target: SceneTarget | null): void {
    const key = target ? sceneTargetKey(target) : null;
    const now = Date.now();
    this.clickCount =
      key &&
      key === this.lastPointerDownTargetKey &&
      now - this.lastPointerDownTime < DOUBLE_CLICK_THRESHOLD
        ? this.clickCount + 1
        : 1;
    this.lastPointerDownTime = now;
    this.lastPointerDownTargetKey = key;
  }

  private resolvePointingTarget(
    canvasX: number,
    canvasY: number,
    worldPoint: Point,
    primary: boolean,
  ): SceneTarget | null {
    return (
      this.resolvePointingHit(canvasX, canvasY, worldPoint, primary)?.target ??
      null
    );
  }

  private resolvePointingHit(
    canvasX: number,
    canvasY: number,
    worldPoint: Point,
    primary: boolean,
  ): GuardedBodyTarget | null {
    const state = this.context.state;
    // The scene as DRAWN — see `pointingScene`. Hover is the reason it exists:
    // the outline is built from the live gesture, so the question of what is
    // under the pointer has to be asked of the same picture.
    const { graph, unindexed } = this.pointingScene();

    // 1. The name is a pointing target before the frame body.
    const labels = this.context.getPlugin<{
      hitTestLabel(x: number, y: number): string | null;
    }>('containerLabels');
    // Engine hit-test (world-space, deepest visible): the label yields to it.
    const selectedIds = selectedNodeIds(state.getSelection());
    const rawId = hitTestGrab(
      graph,
      worldPoint,
      state.getViewport(),
      this.context.spatialIndex,
      selectedIds,
      this.instanceEffectiveBox(),
      unindexed,
    );
    let labelId = labels?.hitTestLabel(canvasX, canvasY) ?? null;
    if (
      labelId &&
      this.labelYieldsTo(graph, labelId, rawId, worldPoint, selectedIds)
    )
      labelId = null;
    // A control owns its full hit allowance, not only the painted handle.
    // Reuse press arbitration so labels and overlapping AL bodies keep priority.
    const spacing =
      state.isEditable() && this.isAutoLayoutPointerRelevant()
        ? this.spacingPressAt(worldPoint, { x: canvasX, y: canvasY }, rawId, {
            graph,
            unindexed,
          })
        : null;
    if (
      state.isEditable() &&
      (spacing
        ? spacing.winner !== 'body' && spacing.winner !== 'label'
        : !labelId &&
          (this.cornerInteraction.hitDistance(canvasX, canvasY) !== null ||
            this.transformInteraction.hitDistance(canvasX, canvasY) !== null))
    ) {
      return null;
    }
    if (labelId)
      return { target: nodeSceneTarget(labelId), guardedChild: null };

    // 2. Step-by-step drill from the engine hit. Hover follows what would
    //    actually be selected by a single click: walk up to the first ancestor
    //    whose parent is "open" (selected, or a top-level frame/section).
    const ordinary = rawId
      ? resolveClickTarget(graph, rawId, pointingScopeIds(state.getSelection()))
      : null;
    const ordinaryId = ordinary?.target ?? null;
    const instanceHit =
      rawId !== null &&
      (primary || selectedIds.has(rawId) || ordinaryId === rawId)
        ? this.resolveInstanceBodyHit(rawId, worldPoint)
        : null;
    // The primary modifier skips the drill and the guard, exactly as its press does.
    if (primary && rawId !== null) {
      return { target: primaryTarget(rawId, instanceHit), guardedChild: null };
    }
    const drilled =
      instanceHit?.target ??
      (ordinaryId === null ? null : nodeSceneTarget(ordinaryId));
    // Hover promises what a click delivers, so it goes through the SAME guard
    // the press does. For a coinciding pair the outline lands on the identical
    // box either way — but the node behind it decides the component accent the
    // outline is drawn in, and whether the container's name lights up. Naming
    // the child there would advertise both for an element the click is not
    // going to take.
    const next =
      drilled === null
        ? null
        : resolvePointingBodyTarget(
            {
              target: drilled,
              childEntry:
                instanceHit?.childEntry ??
                (ordinary?.childEntry
                  ? nodeSceneTarget(ordinary.childEntry)
                  : null),
            },
            drawnSceneRead(this.context),
            state.getSelection().targets,
          );
    return next;
  }

  /** Publish a hover target only when it differs from the current one. */
  private setHoverTarget(next: SceneTarget | null): void {
    const state = this.context.state;
    const current = state.getSelection().hoveredTarget;
    const unchanged =
      (current === null && next === null) ||
      (current !== null &&
        next !== null &&
        sceneTargetKey(current) === sceneTargetKey(next));
    if (!unchanged) state.setHovered(next);
  }

  onPointerUp(
    event: PointerEvent,
    canvas: HTMLCanvasElement,
  ): void | Promise<void> {
    if (this.disposed || this.terminalTask !== null) return;
    const owner = this.selectionIntent;
    try {
      const task = this.processPointerUp(event, canvas);
      if (task)
        return Promise.resolve(task).then(
          () =>
            this.finishSelectionIntent(event.type !== 'pointercancel', owner),
          (error) => {
            this.finishSelectionIntent(false, owner);
            throw error;
          },
        );
      this.finishSelectionIntent(event.type !== 'pointercancel', owner);
    } catch (error) {
      this.finishSelectionIntent(false, owner);
      throw error;
    }
  }

  private processPointerUp(
    event: PointerEvent,
    canvas: HTMLCanvasElement,
  ): void | Promise<void> {
    // A pointer stream ignored by the terminal barrier owes no second wait or
    // cleanup. The original task remains tracked by InteractionTaskScope.
    if (this.terminalTask !== null) return;
    // Resolve any deferred shift-click. pointercancel always clears without
    // toggling; pointerup commits the toggle. Text-drag end is handled by
    // PM natively in the editor overlay; no isDraggingText branch here.
    if (this.pendingShiftToggleTarget !== null) {
      const pendingTarget = this.pendingShiftToggleTarget;
      this.clearPendingShiftState();
      if (
        event.type !== 'pointercancel' &&
        this.selectionIntent?.isCurrent?.() !== false
      ) {
        this.context.state.toggleSelect(pendingTarget, 'preview');
        // A toggle moves the selection too, so it moves the hover answer with
        // it — see the note on the same call below.
        this.refreshHoverInPlace(event, canvas);
      }
      return;
    }

    const deferred = this.deferredBoxClick;
    this.deferredBoxClick = null;
    const guardedEntry = this.pendingGuardedEntry;
    this.pendingGuardedEntry = null;

    const interaction = this.activeInteraction;
    this.activeInteraction = null;

    // The gesture owns the movement threshold and tells whether this was a click.
    if (interaction === this.nodeDrag) {
      return this.refreshAfterRelease(
        this.settleNodeDragRelease(event, deferred, guardedEntry),
        event,
        canvas,
        interaction,
      );
    }

    const task = interaction?.onPointerUp(event);
    if (interaction === this.spacingInteraction) {
      const canvasRect = canvas.getBoundingClientRect();
      this.resumeAutoLayoutReveal({
        x: event.clientX - canvasRect.left,
        y: event.clientY - canvasRect.top,
      });
    }
    // A plain press or a control gesture (transform, spacing, corner, marquee):
    // none owes a travel check, so only a cancellation stops `settleClick` from
    // settling what the press left pending.
    this.settleClick(event.type !== 'pointercancel', {
      deferred,
      guardedEntry,
    });
    return this.refreshAfterRelease(task, event, canvas, interaction);
  }

  private refreshAfterRelease(
    task: void | Promise<void>,
    event: PointerEvent,
    canvas: HTMLCanvasElement,
    interaction: CanvasInteraction | null,
  ): void | Promise<void> {
    const terminal = this.trackTerminalTask(task);
    if (event.type === 'pointercancel') return terminal;
    this.lastHoverEvent = event;
    const rect = canvas.getBoundingClientRect();
    this.lastHoverPoint = {
      canvasX: event.clientX - rect.left,
      canvasY: event.clientY - rect.top,
    };
    const refresh = () => {
      if (this.disposed || this.isHoverSuppressed) return;
      const point = this.lastHoverPoint;
      if (!point) return;
      const modifiers = this.lastHoverEvent ?? event;
      // Only a released control needs to re-hit its resize/rotate cursor.
      // Other edits restore scene hover without re-running control geometry.
      if (!interaction || !this.controlInteractions.includes(interaction)) {
        this.updateHover(
          point.canvasX,
          point.canvasY,
          screenToWorld(
            point.canvasX,
            point.canvasY,
            this.context.state.getViewport(),
          ),
          normalizeCanvasModifiers(modifiers).primary,
        );
        return;
      }
      const currentRect = canvas.getBoundingClientRect();
      this.onPointerMove(
        new PointerEvent('pointermove', {
          clientX: currentRect.left + point.canvasX,
          clientY: currentRect.top + point.canvasY,
          ctrlKey: modifiers.ctrlKey,
          metaKey: modifiers.metaKey,
          shiftKey: modifiers.shiftKey,
          altKey: modifiers.altKey,
        }),
        canvas,
      );
    };
    // The terminal barrier must be released before resolving idle hover.
    if (terminal) return terminal.then(refresh);
    refresh();
  }

  /**
   * Land the drag, THEN settle the selection: `finish` resolves once the commit
   * has landed and its claims are gone, so nothing still reads the selection.
   */
  private async settleNodeDragRelease(
    event: PointerEvent,
    deferred: DeferredBoxClick | null,
    guardedEntry: SceneTarget | null,
  ): Promise<void> {
    const owner = this.selectionIntent;
    const outcome = await this.nodeDrag.finish(event);
    const completedClick = releasedAsClick(outcome);
    if (!completedClick && event.type === 'pointerup') {
      // A moved node is a drag, even if its next press arrives within the
      // double-click window. Keep the clock anchored to completed clicks only;
      // otherwise a fast second drag can drill into one selected member.
      this.cancelClickSequence();
    }
    // A later explicit selection (including paste) retires this gesture.
    // Its delayed empty-box click must not overwrite that newer intent.
    if (owner?.isCurrent?.() === false) return;
    this.settleClick(completedClick, {
      deferred,
      guardedEntry,
    });
  }

  /**
   * Both settlements below are owed to a press that turned out to be a plain
   * CLICK — it never travelled and was not cancelled.
   */
  private settleClick(
    completedClick: boolean,
    pending: {
      deferred: DeferredBoxClick | null;
      guardedEntry: SceneTarget | null;
    },
  ): void {
    if (!completedClick || this.selectionIntent?.isCurrent?.() === false)
      return;
    if (pending.guardedEntry !== null) {
      // The second click of a guarded pair, now complete: enter the child. It
      // outranks the deferred box click, which would re-select the parent this
      // press was already sitting on.
      this.context.state.select([pending.guardedEntry], 'preview');
    } else if (pending.deferred !== null) {
      this.applyDeferredBoxClick(pending.deferred);
    }
  }

  /**
   * A finished spacing edit re-arms the band reveal where the pointer rests;
   * the unchanged point would otherwise short-circuit the pointer update.
   */
  private resumeAutoLayoutReveal(
    point: Point | null = this.autoLayoutCanvasPoint,
  ): void {
    if (point && !this.spacingInteraction.activeHit)
      this.updateAutoLayoutPointer(point, true);
  }

  /** Re-derive hover for a pointer that has not moved, at its current position. */
  private refreshHoverInPlace(
    event: PointerEvent,
    canvas: HTMLCanvasElement,
  ): void {
    const canvasRect = canvas.getBoundingClientRect();
    const canvasX = event.clientX - canvasRect.left;
    const canvasY = event.clientY - canvasRect.top;
    this.updateHover(
      canvasX,
      canvasY,
      screenToWorld(canvasX, canvasY, this.context.state.getViewport()),
      normalizeCanvasModifiers(event).primary,
    );
  }

  private trackTerminalTask(
    task: void | Promise<void>,
  ): Promise<void> | undefined {
    if (!task) return;
    const terminalTask = Promise.resolve(task).finally(() => {
      if (this.terminalTask === terminalTask) this.terminalTask = null;
    });
    this.terminalTask = terminalTask;
    return terminalTask;
  }

  /** Deliver the click resolved at the press, once movement has been ruled out. */
  private applyDeferredBoxClick({
    target,
    doubleClickAt,
  }: DeferredBoxClick): void {
    if (target === null) {
      this.context.state.clearSelection('preview');
      return;
    }
    if (doubleClickAt !== undefined) {
      this.clickCount = 2;
      this.lastPointerDownTime = doubleClickAt;
      this.selectDoubleClickTarget(target, this.pointingScene().graph);
      return;
    }
    this.context.state.select([target], 'preview');
  }

  onEscape({ pointerEvent }: EscapeContext): EscapeResolution {
    if (this.terminalTask !== null) {
      return {
        handled: true,
        releasePointer: false,
        task: this.terminalTask,
      };
    }
    if (this.pendingShiftToggleTarget !== null) {
      this.finishSelectionIntent(false);
      this.clearPendingShiftState();
      return { handled: true, releasePointer: true };
    }
    // An aborted gesture is not a click: the selection it was armed on stays,
    // and a guarded pair keeps owing its child the completed press it never got.
    this.deferredBoxClick = null;
    this.pendingGuardedEntry = null;
    if (this.activeInteraction === this.marqueeInteraction) {
      return { handled: true, releasePointer: false };
    }
    const interaction = this.activeInteraction;
    this.activeInteraction = null;
    if (!interaction && this.spacingInteraction.activeHit) {
      this.spacingInteraction.cancel();
      this.resumeAutoLayoutReveal();
      return { handled: true, releasePointer: false };
    }
    if (!interaction) return { handled: false, releasePointer: false };
    this.finishSelectionIntent(false);
    const cancellationEvent = new PointerEvent('pointercancel', {
      pointerId: pointerEvent.pointerId,
      pointerType: pointerEvent.pointerType,
      isPrimary: pointerEvent.isPrimary,
      clientX: pointerEvent.clientX,
      clientY: pointerEvent.clientY,
      screenX: pointerEvent.screenX,
      screenY: pointerEvent.screenY,
      ctrlKey: pointerEvent.ctrlKey,
      altKey: pointerEvent.altKey,
      shiftKey: pointerEvent.shiftKey,
      metaKey: pointerEvent.metaKey,
      button: pointerEvent.button,
      buttons: 0,
    });
    const task = this.trackTerminalTask(
      interaction.onPointerUp(cancellationEvent),
    );
    if (interaction === this.spacingInteraction) this.resumeAutoLayoutReveal();
    return { handled: true, releasePointer: true, task };
  }

  private clearPendingShiftState(): void {
    this.pendingShiftToggleTarget = null;
    this.pendingShiftStartPoint = null;
    this.pendingShiftDragTargetId = null;
  }

  /**
   * Cancel a drag directly with the layer's cause: the base path drops the cause
   * and does nothing without a pointer event, leaving a preview (and duplicate
   * ghosts) behind. Pending click settlements are dropped, not applied.
   */
  onCancel(
    reason: InteractionCancelReason,
    event?: PointerEvent,
    canvas?: HTMLCanvasElement,
  ): void | Promise<void> {
    this.finishSelectionIntent(false);
    if (this.activeInteraction === this.nodeDrag) {
      this.activeInteraction = null;
      this.deferredBoxClick = null;
      this.pendingGuardedEntry = null;
      this.nodeDrag.cancel(reason);
      return;
    }
    return super.onCancel(reason, event, canvas);
  }

  get marquee(): MarqueeState | null {
    return this.marqueeInteraction?.getState() ?? null;
  }

  /** Active edits hide idle hover; an armed click keeps its existing contour. */
  get isHoverSuppressed(): boolean {
    return (
      (this.activeInteraction === this.nodeDrag
        ? this.nodeDrag.isDragging
        : this.activeInteraction !== null) ||
      this.terminalTask !== null ||
      this.pendingShiftToggleTarget !== null ||
      this.spacingInteraction?.activeHit != null
    );
  }

  get isTransforming(): boolean {
    return this.transformInteraction?.isActive ?? false;
  }

  destroy(): void {
    this.finishSelectionIntent(false);
    this.disposed = true;
    this.autoLayoutCanvasPoint = null;
    this.autoLayoutVisualDwell.cancel();
    this.autoLayoutVisualHitKey = null;
    this.unsubscribeRotationSession?.();
    this.unsubscribeRotationSession = null;
    this.unsubscribeModifierKeys?.();
    this.unsubscribeModifierKeys = null;
    this.rotationSession?.destroy();
    this.interactions.forEach((i) => i.destroy());
    this.activeInteraction = null;
    super.destroy();
  }
}
