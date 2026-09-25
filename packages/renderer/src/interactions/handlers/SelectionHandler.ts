import {
  screenDistanceToWorld,
  screenToWorld,
  type Point,
} from '@repo/engine/geometry';
import {
  findClickTarget,
  nodeSceneTarget,
  resolveInstanceTree,
  sceneTargetKey,
  type ResolvedInstanceTree,
  type ResolvedSceneTarget,
  type SceneTarget,
  type SceneTargetKey,
} from '@repo/engine/scene';
import { hasComponent, isTextEditable } from '@repo/engine/nodes';
import { normalizeCanvasModifiers, type CanvasModifiers } from '@repo/shared';
import type { InputGesture } from '../../render-core/latency';
import type { SharedEngineContext } from '../../core/EnginePlugin';
import type { InteractionMode } from '../../types';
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
import { releasedAsClick } from '../gestures/NodeDragInteraction/CanvasNodeDragSession';
import type { NodeDragOrigin } from '../gestures/NodeDragInteraction/NodeDragOrigin';
import {
  MarqueeInteraction,
  type MarqueeState,
} from '../gestures/MarqueeInteraction';
import { hitTestGrab } from '../helpers/hitTestGrab';
import {
  hitTestInstanceTree,
  resolveInstanceClickTarget,
} from '../helpers/hitTestInstanceTree';
import { resolveGuardedBodyTarget } from '../helpers/parentEntryGuard';
import {
  hitTestSelectionScopeBoxes,
  selectionScopeBoxes,
} from '../../rendering/helpers/selectionScopeBoxes';
import {
  DOUBLE_CLICK_THRESHOLD,
  GRAB_HIT_PADDING,
  MIN_DRAG_THRESHOLD,
  SLICE_OUTLINE_HIT_PX,
} from '../../config';
import { SelectionRotationSession } from '../SelectionRotationSession';
import {
  instanceEffectiveHitBox,
  resolvedInstanceRootTargets,
  resolveSelectedTargets,
  selectedNodeIds,
} from '../../selection/projectSceneSelection';
import {
  drawnScene,
  type DrawnScene,
} from '../../rendering/helpers/presenceSceneGraph';
import { drawnSceneRead } from '../helpers/drawnSceneRead';

/**
 * What a press inside the selection box owes its release.
 *
 * The box is a DRAG surface, so the press selected nothing; if the pointer never
 * travels, the release has to select whatever a press on that point WOULD have
 * selected had the box not been there. That answer is resolved once, at the
 * press, by the very steps a press outside the box takes — the selection cannot
 * change in between, so re-resolving at the release would be the same read of
 * the same graph, taken later.
 */
interface DeferredBoxClick {
  /** The container label under the press, if any. Outranks the body hit, as at pointerdown. */
  labelHitId: string | null;
  /** The drilled body hit under the press, if any. */
  hitNodeId: string | null;
}

interface InstanceBodyHit {
  readonly tree: ResolvedInstanceTree;
  readonly raw: ResolvedSceneTarget;
  readonly target: SceneTarget;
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
 * THIS IS THE ONLY POINTING ADAPTER. Which element a press is on, what it
 * selects, and what a drag out of it will carry are one answer, resolved here
 * and handed to `NodeDragInteraction` as a `NodeDragOrigin`. The drag module
 * used to hit-test and drill again inside its own `onPointerDown`, which made
 * it a second adapter that agreed with this one only until either changed —
 * a press this handler resolved to a guarded parent was re-resolved there
 * straight back into the child the guard exists to keep behind a double click.
 *
 * Modifier state machine for hit-node interactions:
 * - primary-click (Cmd on Apple, Ctrl elsewhere)
 *               → select(rawHitId), drill past component-set wrappers
 *                 (single-step, identical to double-click but on a single
 *                 click with the modifier held), and arm the move on it
 * - Option/Alt  → NOT a selection modifier at all. It says the gesture is a
 *                 DUPLICATE rather than a Move, so a press carrying it selects
 *                 and grabs exactly what an unmodified press would, and a click
 *                 that never travels is an ordinary click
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
  private transformInteraction!: TransformInteraction;
  private rotationSession!: SelectionRotationSession;
  private unsubscribeRotationSession: (() => void) | null = null;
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

  /** Set on a press inside a selection box; consumed by a pointerup that never became a drag. */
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
    this.rotationSession = new SelectionRotationSession();
    const observeRotationSession = () =>
      this.rotationSession.observeSelection(
        context.state.getGraph(),
        new Set(selectedNodeIds(context.state.getSelection())),
      );
    observeRotationSession();
    this.unsubscribeRotationSession = context.state.subscribe(
      observeRotationSession,
    );
    this.marqueeInteraction = new MarqueeInteraction(context);
    this.transformInteraction = new TransformInteraction(
      context,
      this.rotationSession,
    );
    this.nodeDrag = new NodeDragInteraction(context);
    this.controlInteractions = [
      new PathEditInteraction(context),
      new CornerRadiusInteraction(context),
      this.transformInteraction,
    ];
  }

  private get interactions(): CanvasInteraction[] {
    return [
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
    const graph = state.getGraph();
    const root = graph.getNode(rawHitId);
    if (!root || !hasComponent(root, 'instance')) return null;
    const tree = resolveInstanceTree({
      pageId: state.getActivePageId(),
      graph,
      components: state.getComponentIndex(),
      instanceId: root.id,
    });
    if (!tree) return null;
    // The layers inside an instance get the SAME allowance as anything else on
    // the canvas — `hitTestGrab` has already forgiven that much reaching the
    // instance itself, and a user cannot see the boundary that would explain
    // why the hairline inside one is harder to point at than the hairline
    // beside it.
    const raw = hitTestInstanceTree(
      tree,
      worldPoint,
      screenDistanceToWorld(SLICE_OUTLINE_HIT_PX, state.getViewport()),
      screenDistanceToWorld(GRAB_HIT_PADDING, state.getViewport()),
    );
    if (!raw) return null;
    return {
      tree,
      raw,
      target: resolveInstanceClickTarget(
        tree,
        raw,
        new Set(state.getSelection().targets.keys()),
      ),
    };
  }

  onPointerDown(event: PointerEvent, canvas: HTMLCanvasElement): void {
    if (this.terminalTask !== null) return;
    // A new press supersedes whatever the previous one had earned but never
    // collected, so an abandoned stream can never settle onto this one.
    this.pendingGuardedEntry = null;
    const canvasRect = canvas.getBoundingClientRect();
    const viewport = this.context.state.getViewport();
    const canvasX = event.clientX - canvasRect.left;
    const canvasY = event.clientY - canvasRect.top;
    const worldPoint = screenToWorld(canvasX, canvasY, viewport);
    // What the held keys MEAN, read once for this press and passed on to the
    // gesture it arms. Every modifier question below is asked of this record
    // rather than of a raw key, so "Option duplicates" is stated in one place.
    const modifiers = normalizeCanvasModifiers(event);

    const textEditing = this.context.textEditing;
    const editingState = this.context.state.getEditingState();

    // 1. Label hit (screen-space) — clicking a container's name label always
    //    selects that container, regardless of drill scope. This is the only
    //    way to select a top-level frame or any section (their bodies are
    //    label-only).
    const labels = this.context.getPlugin<{
      hitTestLabel(x: number, y: number): string | null;
    }>('containerLabels');
    const labelHitId = labels?.hitTestLabel(canvasX, canvasY) ?? null;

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

    // 3. Label hit short-circuits drill: clicking a container's name label
    //    selects that container directly. The only way to select a top-level
    //    frame or a section is via its label (their bodies are label-only).
    //    Shift-label-click defers to pointerup for the toggle path.
    if (labelHitId) {
      const labelTarget = nodeSceneTarget(labelHitId);
      if (event.shiftKey) {
        this.pendingShiftToggleTarget = labelTarget;
        this.pendingShiftStartPoint = worldPoint;
        this.pendingShiftDragTargetId = selectedIds.has(labelHitId)
          ? labelHitId
          : null;
        return;
      }
      this.context.state.select([labelTarget]);
      this.lastPointerDownTime = Date.now();
      this.lastPointerDownTargetKey = sceneTargetKey(labelTarget);
      this.clickCount = 1;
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
    for (const interaction of this.controlInteractions) {
      if (interaction.onPointerDown(event, worldPoint, canvasRect)) {
        this.activeInteraction = interaction;
        return;
      }
    }

    // 4. Step-by-step drill: ordinary nodes use the concrete graph hierarchy;
    //    an instance broad-phase hit resolves only that instance's virtual tree.
    const ordinaryHitId = rawHitId
      ? findClickTarget(graph, rawHitId, selectedIds)
      : null;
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

    // 5. Parent-coverage entry guard, resolved ONCE for this press and shared
    //    by every path it can still take — the ordinary body click, the
    //    deferred selection-box click, and the logical instance target. A
    //    second resolution in any of those branches is a second chance for
    //    them to disagree about what the pointer is on.
    const guarded =
      drilledTarget === null
        ? null
        : resolveGuardedBodyTarget(drilledTarget, drawnSceneRead(this.context));
    const hitTarget = guarded?.target ?? null;
    const hitNodeId = hitTarget?.kind === 'node' ? hitTarget.nodeId : null;
    const hitKey = hitTarget === null ? null : sceneTargetKey(hitTarget);

    // Track click count for double/triple click on the effective hit.
    const now = Date.now();
    if (
      hitKey &&
      hitKey === this.lastPointerDownTargetKey &&
      now - this.lastPointerDownTime < DOUBLE_CLICK_THRESHOLD
    ) {
      this.clickCount++;
    } else {
      this.clickCount = 1;
    }
    this.lastPointerDownTime = now;
    this.lastPointerDownTargetKey = hitKey;

    // The PRIMARY modifier (Cmd on Apple, Ctrl elsewhere) bypasses the drill
    // gate: it selects whatever the raw hit was, including containers with
    // children. This is the explicit "select the thing I am pointing at"
    // escape hatch (also reachable via the label).
    //
    // It ARMS THE MOVE on that deep target too, which the Alt branch this
    // replaced never did — and that omission was the bug. A press that returns
    // without arming a gesture cannot become a drag at all, so holding the
    // modifier turned every drag into a click. The drill decides WHICH element
    // the gesture is on; it does not decide that there is no gesture.
    if (modifiers.primary && rawHitId && this.clickCount === 1) {
      const deepTarget = instanceHit?.raw.target ?? nodeSceneTarget(rawHitId);
      this.context.state.select([deepTarget]);
      if (
        deepTarget.kind === 'node' &&
        this.context.state.getActiveTool().activeTool === 'move'
      ) {
        this.armDrag(deepTarget.nodeId, worldPoint);
      }
      return;
    }

    // Shift-click on a hit node → defer toggle until pointerup. If the pointer
    // moves past MIN_DRAG_THRESHOLD before that, we hand off to the marquee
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
      (this.clickCount === 1 || guarded?.guardedChild != null)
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
    // that bubbles to a group or an instance root. Without it an Alt press,
    // which bypasses to the child and still advances the counter, would leave
    // the very next ordinary click looking like the second half of a pair.
    //
    // Together those two say that entering the child ENDS the pair: the child
    // now holds the selection, so a third click is an ordinary click on a
    // covering child again and takes the parent, and a fourth enters once more.
    // Alternating is the rule applied consistently rather than a special case —
    // every ordinary click takes the parent, including one that lands on the
    // child it just entered, which is also how the selection box behaves.
    // Pinned by "hands a third click back to the parent".
    if (
      this.clickCount >= 2 &&
      guarded?.guardedChild != null &&
      hitKey !== null &&
      this.context.state.getSelection().targets.has(hitKey)
    ) {
      this.pendingGuardedEntry = guarded.guardedChild;
    } else if (this.clickCount === 2 && hitTarget) {
      // Double-click: select the inner node (enters component) + handle text/path editing
      this.context.state.select([hitTarget]);

      if (hitTarget.kind === 'instance-layer') return;

      const node = graph.getNode(hitTarget.nodeId);
      if (isTextEditable(node) && textEditing) {
        textEditing.enterEditing(hitTarget.nodeId);
        return;
      }
      if (node && hasComponent(node, 'path')) {
        this.context.state.setEditingPathId(hitTarget.nodeId);
        return;
      }
    }

    // Instance descendants have no materialized node id to hand to a concrete
    // node drag. Position edits are restricted for this target profile, so the
    // body press selects the logical target and stops before legacy gestures.
    if (hitTarget?.kind === 'instance-layer') {
      this.context.state.select([hitTarget]);
      return;
    }

    // The selection box's interior: arm the move WITHOUT touching the selection
    // and leave what the press means to the release.
    if (
      this.tryGrabSelectionBox(worldPoint, modifiers, {
        labelHitId,
        hitNodeId,
      })
    )
      return;

    // A guarded press no selection box claimed. The parent is what this press
    // selects AND what any drag out of it must move, so both are settled here
    // rather than left to the body grab below, which would drill straight back
    // into the child the guard exists to keep behind a double click.
    if (guarded?.guardedChild != null && hitTarget !== null) {
      this.context.state.select([hitTarget]);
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

  /**
   * Arm the move gesture on an ALREADY-RESOLVED node, from the press that
   * resolved it. The roots are read here, after every selection write this
   * press was going to make, so what the gesture carries is the selection the
   * user is looking at rather than the one held a moment earlier.
   */
  private armDrag(primaryId: string, anchorWorld: Point): boolean {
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
   * The element under the pointer, resolved to what a press on it GRABS, then
   * selected and armed. Returns false when the press resolved to nothing, and
   * the marquee takes it.
   *
   * This is the rule the drag module used to state for itself. It reuses the
   * ONE hit already taken at the top of `onPointerDown`, so the press and the
   * gesture it starts cannot disagree about which element they are on.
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

    // An already-selected node is grabbed as ITSELF rather than drilled into —
    // no press on a selected element resolves to something else. The interior of
    // a selected element is normally claimed before this by the selection-box
    // grab; what still arrives here is the reach OUTSIDE the drawn shape that
    // `hitTestGrab` forgives — the grab allowance, and the band a visible stroke
    // paints past the transform box.
    const nodeId = selectedIds.has(rawHitId)
      ? rawHitId
      : findClickTarget(graph, rawHitId, selectedIds);
    if (nodeId === null) return false;

    // Shift only reaches here for a hit the guarded branch above left unclaimed
    // (it returns for every `hitTarget`), and it keeps its toggle meaning.
    if (modifiers.axisLock) {
      state.toggleSelect(nodeSceneTarget(nodeId));
    } else if (!selectedIds.has(nodeId)) {
      state.select([nodeSceneTarget(nodeId)]);
    }

    if (!graph.getNode(nodeId)) return false;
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
    hits: DeferredBoxClick,
  ): boolean {
    if (modifiers.axisLock) return false;
    if (this.context.state.getActiveTool().activeTool !== 'move') return false;

    const selectedIds = new Set(
      selectedNodeIds(this.context.state.getSelection()),
    );
    if (selectedIds.size === 0) return false;

    // The very derivation the chrome draws and the handles ride, so the surface
    // the user can grab is the box the user can see.
    const selection = this.context.state.getSelection();
    const resolvedTargets = resolveSelectedTargets(
      selection,
      drawnSceneRead(this.context),
    );
    const scopes = selectionScopeBoxes({
      selectedIds,
      graph: this.context.state.getGraph(),
      presence: this.context.presence,
      worldTransformCache: this.context.worldTransformCache,
      resolvedNodeTargets: resolvedInstanceRootTargets(resolvedTargets),
    });
    const scopeIndex = hitTestSelectionScopeBoxes(worldPoint, scopes);
    if (scopeIndex === null) return false;

    const grabbed =
      hits.hitNodeId !== null && selectedIds.has(hits.hitNodeId)
        ? hits.hitNodeId
        : (scopes[scopeIndex]!.scope.members[0]?.id ?? null);
    if (grabbed === null) return false;

    if (!this.armDrag(grabbed, worldPoint)) return false;
    this.deferredBoxClick = hits;
    return true;
  }

  onPointerMove(event: PointerEvent, canvas: HTMLCanvasElement): void {
    const canvasRect = canvas.getBoundingClientRect();
    const viewport = this.context.state.getViewport();
    const canvasX = event.clientX - canvasRect.left;
    const canvasY = event.clientY - canvasRect.top;
    const worldPoint = screenToWorld(canvasX, canvasY, viewport);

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
      if (Math.hypot(dx, dy) > MIN_DRAG_THRESHOLD) {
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

    // Hover update — runs alongside gesture dispatch. Suppressed only during
    // marquee (cursor is "selecting empty space", not pointing at anything).
    const isMarquee = this.activeInteraction === this.marqueeInteraction;
    if (isMarquee) {
      if (this.context.state.getSelection().hoveredTarget !== null) {
        this.context.state.setHovered(null);
      }
    } else {
      this.updateHover(canvasX, canvasY, worldPoint);
    }

    if (this.activeInteraction) {
      this.activeInteraction.onPointerMove(event, worldPoint, canvasRect);
      return;
    }
    for (const interaction of this.interactions) {
      interaction.onHover?.(event, canvasRect);
    }
  }

  private updateHover(
    canvasX: number,
    canvasY: number,
    worldPoint: { x: number; y: number },
  ): void {
    const state = this.context.state;

    // Skip hover entirely when the user is in a non-move tool — creation,
    // pen, pencil all have their own preview UX. Reads activeTool through
    // CanvasStateProvider so the renderer doesn't depend on the web tool store.
    if (state.getActiveTool().activeTool !== 'move') {
      if (state.getSelection().hoveredTarget !== null) state.setHovered(null);
      return;
    }

    // The scene as DRAWN — see `pointingScene`. Hover is the reason it exists:
    // the outline is built from the live gesture, so the question of what is
    // under the pointer has to be asked of the same picture.
    const { graph, unindexed } = this.pointingScene();

    // 1. Label hit (screen-space) — priority over body hit. Lets the user grab
    //    a parent frame / section by its name even when hovering over a child.
    const labels = this.context.getPlugin<{
      hitTestLabel(x: number, y: number): string | null;
    }>('containerLabels');
    const labelId = labels?.hitTestLabel(canvasX, canvasY) ?? null;
    if (labelId) {
      const target = nodeSceneTarget(labelId);
      const current = state.getSelection().hoveredTarget;
      if (
        current === null ||
        sceneTargetKey(current) !== sceneTargetKey(target)
      ) {
        state.setHovered(target);
      }
      return;
    }

    // 2. Engine hit-test (world-space, deepest visible) → step-by-step drill.
    //    Hover follows what would actually be selected by a single click:
    //    walk up to the first ancestor whose parent is "open" (selected, or a
    //    top-level frame/section).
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
    const ordinaryId = rawId
      ? findClickTarget(graph, rawId, selectedIds)
      : null;
    const instanceHit =
      rawId !== null && (selectedIds.has(rawId) || ordinaryId === rawId)
        ? this.resolveInstanceBodyHit(rawId, worldPoint)
        : null;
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
        : resolveGuardedBodyTarget(drilled, drawnSceneRead(this.context))
            .target;
    const current = state.getSelection().hoveredTarget;
    const unchanged =
      (current === null && next === null) ||
      (current !== null &&
        next !== null &&
        sceneTargetKey(current) === sceneTargetKey(next));
    if (!unchanged) {
      state.setHovered(next);
    }
  }

  onPointerUp(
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
      if (event.type !== 'pointercancel') {
        this.context.state.toggleSelect(pendingTarget);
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

    // WHETHER THIS RELEASE WAS A CLICK IS THE GESTURE'S ANSWER, not a second
    // measurement taken here. The drag knows whether the pointer ever
    // travelled; this handler used to read a flag off it moments before its
    // terminal path erased the tracker that answered, which made the ordering
    // of two lines the whole difference between a click and a drag.
    //
    // It is NOT the same question as "did the gesture write anything". A nudge
    // shorter than the drag threshold still moves the element and still commits
    // a Move, and it is still a click as far as the selection is concerned —
    // see `releasedAsClick`.
    if (interaction === this.nodeDrag) {
      return this.trackTerminalTask(
        this.settleNodeDragRelease(event, canvas, deferred, guardedEntry),
      );
    }

    const task = interaction?.onPointerUp(event);
    // No drag ran, so nothing can have travelled: only a cancellation stops
    // this release from being a click.
    this.settleClick(event.type !== 'pointercancel', canvas, {
      event,
      deferred,
      guardedEntry,
    });
    return this.trackTerminalTask(task);
  }

  /**
   * Land the drag, then settle what the release owed the selection.
   *
   * ORDER IS THE POINT. The gesture is released FIRST — `finish` resolves only
   * once its commit has landed and its presence and overlay claims are gone —
   * so the selection it was measured against changes only when nothing is
   * reading it any more. That was true when the settlement ran synchronously
   * beside a fire-and-forget commit, and it has to stay true now that the
   * settlement waits for the outcome.
   */
  private async settleNodeDragRelease(
    event: PointerEvent,
    canvas: HTMLCanvasElement,
    deferred: DeferredBoxClick | null,
    guardedEntry: SceneTarget | null,
  ): Promise<void> {
    const outcome = await this.nodeDrag.finish(event);
    this.settleClick(releasedAsClick(outcome), canvas, {
      event,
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
    canvas: HTMLCanvasElement,
    pending: {
      event: PointerEvent;
      deferred: DeferredBoxClick | null;
      guardedEntry: SceneTarget | null;
    },
  ): void {
    if (!completedClick) return;
    if (pending.guardedEntry !== null) {
      // The second click of a guarded pair, now complete: enter the child. It
      // outranks the deferred box click, which would re-select the parent this
      // press was already sitting on.
      this.context.state.select([pending.guardedEntry]);
    } else if (pending.deferred !== null) {
      this.applyDeferredBoxClick(pending.deferred);
    }

    // WHAT THE POINTER IS OVER IS A FUNCTION OF WHAT IS SELECTED — the drill
    // scope opens as the selection moves, so a click that changes the selection
    // changes the hover answer for a pointer that never moved. Clicking a group
    // enters it, and the very same point now points at the child inside.
    //
    // Only `pointermove` re-derives hover, so until this ran the outline
    // appeared a nudge late: the user clicked, saw nothing, and had to jiggle
    // the mouse to be shown what the click had already made reachable. Asking
    // again here, from the release's own coordinates, lands the click and the
    // highlight together.
    //
    // Gated on the same completed click as the settlements above. A drag is
    // excluded deliberately: its commit can still be in flight, so hover
    // resolved now would read geometry the release has not finished moving.
    this.refreshHoverInPlace(pending.event, canvas);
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

  /**
   * Select what the press was over — the container label outranking the body
   * hit, exactly as at pointerdown — or clear when it was over nothing.
   */
  private applyDeferredBoxClick({
    labelHitId,
    hitNodeId,
  }: DeferredBoxClick): void {
    const clicked = labelHitId ?? hitNodeId;
    if (clicked === null) {
      this.context.state.clearSelection();
      return;
    }
    this.context.state.select([nodeSceneTarget(clicked)]);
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
    if (!interaction) return { handled: false, releasePointer: false };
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
    return {
      handled: true,
      releasePointer: true,
      task: this.trackTerminalTask(interaction.onPointerUp(cancellationEvent)),
    };
  }

  private clearPendingShiftState(): void {
    this.pendingShiftToggleTarget = null;
    this.pendingShiftStartPoint = null;
    this.pendingShiftDragTargetId = null;
  }

  /**
   * Abandon what is in flight, keeping the CAUSE the layer named.
   *
   * The base class turns every cancellation into a synthetic pointercancel and
   * routes it back through `onPointerUp`. That is right for a gesture whose
   * only two endings are "released" and "not released", and it loses two things
   * a drag needs: which of the layer's seven causes ended it, and — when the
   * layer has no pointer event to synthesize from, as a window blur or a reset
   * does not — the cancellation itself, because the base returns without doing
   * anything at all. A drag holds a live preview and, under Option, a whole
   * projected duplicate forest, so being left holding both is not an option.
   *
   * An abandoned stream settles nothing, so the deferred box click and the
   * guarded entry are dropped rather than applied — exactly what
   * `settleClick(false, …)` would have done on the base's path.
   */
  onCancel(
    reason: InteractionCancelReason,
    event?: PointerEvent,
    canvas?: HTMLCanvasElement,
  ): void | Promise<void> {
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

  get isTransforming(): boolean {
    return this.transformInteraction?.isActive ?? false;
  }

  destroy(): void {
    this.unsubscribeRotationSession?.();
    this.unsubscribeRotationSession = null;
    this.rotationSession?.destroy();
    this.interactions.forEach((i) => i.destroy());
    this.activeInteraction = null;
    super.destroy();
  }
}
