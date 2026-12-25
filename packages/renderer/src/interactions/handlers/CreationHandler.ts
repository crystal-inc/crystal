import { canonicalTransformWriteFacts } from '../../systems/sceneGeometry/causalGeometry';
import {
  canonicalLinearSegment,
  snapSegmentEndpoint,
  boundsFromPoints,
  mapAffinePoint,
  IDENTITY_AFFINE,
  invertAffine,
  type Point,
} from '@repo/engine/geometry';
import {
  nodeHitDistance,
  nodeSceneTarget,
  type SceneGraphLike,
  type SceneChangeFact,
  type SceneTarget,
  type SceneTargetKey,
} from '@repo/engine/scene';
import {
  normalizeTransformForWrite,
  createNode as engineCreateNode,
  getCreationDefinitionByType,
  isTextEditable,
  type BaseNode,
  type CreateNodeInit,
  type NodeType,
  type TextCreationProperties,
} from '@repo/engine/nodes';
import {
  assignNumberedNodeNames,
  applyReversibleSiblingReparent,
  maybeCleanupNode,
  prepareContainedSiblingCapture,
  prepareReversibleSiblingReparent,
  prepareSiblingAbsorption,
  resolveContainedSiblingCaptureActivation,
  revertReversibleSiblingReparent,
  type ContainedSiblingCaptureActivation,
  type ReversibleSiblingReparent,
} from '@repo/engine/operations';
import { measureSnapWriteError } from '@repo/engine/snapping';
import { hasAutoLayout } from '@repo/engine/layout';
import type {
  CanvasHistoryReceipt,
  InteractionMode,
  TextEditingEntrySelection,
} from '../../types';
import {
  BaseInputHandler,
  type EscapeContext,
  type EscapeResolution,
} from '../InteractionLayer';
import { NodeLiveEditSession } from '../NodeLiveEditSession';
import { MIN_SIZE, LINE_ANGLE_SNAP_DEGREES } from '../../config';
import {
  resolveCreationParent,
  resolveCreationStart,
} from '../helpers/resolveCreationStart';
import { pointerWorld } from '../helpers/pointerWorld';
import { applyFramePlacementDefaults } from '../helpers/applyFramePlacementDefaults';
import { CreationSnapSession } from '../helpers/CreationSnapSession';
import { CreationInsertion } from '../helpers/CreationInsertion';
import type { SnapGuideStore } from '../../render-core/chrome/SnapGuideStore';
import { isLiveDestination } from '../../core/arrivalStaging/isLiveDestination';
import { DragTracker } from '../helpers/DragTracker';
import { parentPlacement } from '../helpers/parentPlacement';
import { resolveViewportBoxClickSize } from '../helpers/viewportBoxSize';
import { createAutoBothTextSeed } from '../helpers/createAutoBothTextSeed';
import {
  devTrace,
  devTraceId,
  devTraceObjectId,
  normalizeCanvasModifiers,
  type CanvasClickAction,
} from '@repo/shared';
import { hitTestGrab } from '../helpers/hitTestGrab';
import {
  SceneGeometryProjection,
  projectCommitGeometry,
  materializeEngineGeometry,
} from '../../systems/SceneGeometryProjection';
import { mergeGeometryPlans } from '../../systems/sceneGeometry/readPlan';
import { CreationGeometryHistory } from '../helpers/CreationGeometryHistory';
import {
  captureCreationPropertySession,
  type CreationPropertySession,
} from '../helpers/creationPropertySession';
import type { InputGesture } from '../../render-core/latency';
import { selectedNodeIds } from '../../selection/projectSceneSelection';
import type { NodeComponentOverride } from '../../core/PresenceProvider';
import {
  autoLayoutWorldAffine,
  publishAutoLayoutInsertion,
  watchAutoLayoutInsertion,
} from '../../render-core/chrome/AutoLayoutInsertionPreview';
import { effectiveSceneGraph } from '../../rendering/helpers/effectiveSceneGraph';

type StandardDirectCreationInteraction = Exclude<
  NonNullable<ReturnType<typeof getCreationDefinitionByType>['interaction']>,
  { kind: 'asset-placement' }
>;

interface ElementConfig {
  type: NodeType;
  interaction: StandardDirectCreationInteraction;
}

interface DiscreteCreateOptions {
  preserveFractionalPosition?: boolean;
  creationProperties?: TextCreationProperties;
  returnToMove: boolean;
}

interface CreationFinishOptions {
  returnToMove: boolean;
}

interface ExistingTextEntry {
  readonly nodeId: string;
  readonly selection: TextEditingEntrySelection;
}

type AuthoredGeometryPatch = NodeComponentOverride & {
  readonly transform: NonNullable<NodeComponentOverride['transform']>;
};

/**
 * Run a creation commit whose write may refuse at admission (its parent began
 * departing meanwhile), answering `null` then. An action that writes nothing
 * has no undo item, so its failure to produce a receipt is expected there.
 */
async function commitUnlessRefused<T>(
  commit: (refuse: () => void) => Promise<T>,
): Promise<T | null> {
  let refused = false;
  try {
    const result = await commit(() => {
      refused = true;
    });
    return refused ? null : result;
  } catch (error) {
    if (refused) return null;
    throw error;
  }
}

/** One threshold-authored node and every capability needed to settle it. */
interface AuthoredCreationLifecycle {
  readonly nodeId: string;
  readonly graph: SceneGraphLike;
  readonly gesture: NodeLiveEditSession;
  readonly geometryHistory: CreationGeometryHistory;
  readonly selectionKeysBeforeInsertion: ReadonlySet<SceneTargetKey>;
  /** `null` once settled: the creation was refused and wrote nothing. */
  insertion: Promise<CanvasHistoryReceipt | null> | null;
  gestureReady: boolean;
  readonly containedSiblingCaptureActivation: ContainedSiblingCaptureActivation | null;
  /** Persists the settled node's creation defaults, as a transform commit does. */
  readonly creationPropertyCapture:
    ((targets: readonly SceneTarget[]) => void) | null;
  latestPatch: AuthoredGeometryPatch;
}

function getElementConfig(
  tool: string,
  subTool?: string,
): ElementConfig | null {
  const type = resolveNodeType(tool, subTool);
  if (!type) return null;
  const interaction = getCreationDefinitionByType(type).interaction;
  if (!interaction || interaction.kind === 'asset-placement') return null;
  return { type, interaction };
}

function resolveNodeType(tool: string, subTool?: string): NodeType | null {
  switch (tool) {
    case 'frame':
      switch (subTool) {
        case 'slice':
          return 'slice';
        case 'section':
          return 'section';
        default:
          return 'frame';
      }
    case 'shapes':
      switch (subTool) {
        case 'rect':
          return 'rect';
        case 'ellipse':
          return 'ellipse';
        case 'line':
          return 'line';
        case 'arrow':
          return 'arrow';
        case 'polygon':
          return 'polygon';
        case 'star':
          return 'star';
        default:
          return null;
      }
    case 'text':
      return 'text';
    default:
      return null;
  }
}

/**
 * Shape creation (drag-to-size).
 *
 * - Direct drags insert one canonical node at the first valid
 *   threshold geometry, select it normally, then publish later parent-local
 *   geometry through `NodeLiveEditSession` without per-move graph writes.
 * - Pointer release writes final geometry once through the untracked live
 *   channel. The authored insertion remains the one creation undo item.
 * - Bare clicks retain their configured discrete-placement behavior.
 *
 * Pen/Pencil and frame-specific placement behavior remain owned elsewhere.
 */
export class CreationHandler extends BaseInputHandler {
  readonly name = 'creation';
  readonly priority = 75;

  latencyGesture(): InputGesture {
    return 'creation';
  }

  private readonly tracker = new DragTracker();
  private readonly geometry = new SceneGeometryProjection();
  private config: ElementConfig | null = null;
  private snapSession: CreationSnapSession | null = null;
  private snapBypass = false;
  private shiftConstrained = false;
  private lastRawPoint: Point | null = null;
  private unsubscribeInputs: (() => void)[] = [];

  private readonly onModifierChange = (event: KeyboardEvent): void => {
    const bypass = normalizeCanvasModifiers(event).snapBypass;
    if (bypass === this.snapBypass && event.shiftKey === this.shiftConstrained)
      return;
    this.snapBypass = bypass;
    this.shiftConstrained = event.shiftKey;
    if (this.authoredCreation && this.lastRawPoint)
      this.previewAuthoredGeometry(this.lastRawPoint);
  };
  private startX = 0;
  private startY = 0;
  private authoredCreation: AuthoredCreationLifecycle | null = null;
  private parentFrameId: string | null = null;
  private insertion = new CreationInsertion();
  private interactionId: string | null = null;
  /** Monotonic token used to suppress stale post-commit selection/tool UX. */
  private interactionGeneration = 0;
  private pointerMoveCount = 0;
  private creationPropertySession: CreationPropertySession | null = null;
  private existingTextEntry: ExistingTextEntry | null = null;
  private readonly createNodeFromDefinition: typeof engineCreateNode;

  constructor(
    createNodeFromDefinition: typeof engineCreateNode = engineCreateNode,
  ) {
    super();
    this.createNodeFromDefinition = createNodeFromDefinition;
  }

  isActiveInMode(mode: InteractionMode): boolean {
    return mode === 'draw' || mode === 'select';
  }

  canHandle(_event: PointerEvent, _canvas: HTMLCanvasElement): boolean {
    const { activeTool } = this.context.state.getActiveTool();
    return activeTool !== 'move';
  }

  clickAction(
    event: PointerEvent,
    canvas: HTMLCanvasElement,
  ): CanvasClickAction | null {
    const { activeTool, activeSubTool } = this.context.state.getActiveTool();
    const config = getElementConfig(activeTool, activeSubTool);
    if (!config) return null;
    if (
      config.interaction.kind === 'text-box' &&
      this.resolveExistingTextEntry(
        pointerWorld(this.context, event, canvas),
        event,
      )
    )
      return 'edit-element';
    return 'create-element';
  }

  onPointerDown(
    event: PointerEvent,
    canvas: HTMLCanvasElement,
  ): void | Promise<void> {
    const { activeTool, activeSubTool } = this.context.state.getActiveTool();
    this.config = getElementConfig(activeTool, activeSubTool);
    if (!this.config) {
      devTrace('creation.pointer-down-no-config', () => ({
        activeTool,
        activeSubTool,
      }));
      return;
    }
    const config = this.config;
    const worldPoint = pointerWorld(this.context, event, canvas);
    this.existingTextEntry =
      config.interaction.kind === 'text-box'
        ? this.resolveExistingTextEntry(worldPoint, event)
        : null;
    this.creationPropertySession = captureCreationPropertySession(
      config.type,
      this.context.state.getCreationProperties,
      this.createNodeFromDefinition,
    );
    this.interactionGeneration += 1;
    this.interactionId = devTraceId('create');
    this.pointerMoveCount = 0;

    this.snapBypass = normalizeCanvasModifiers(event).snapBypass;
    this.shiftConstrained = event.shiftKey;
    this.startX = worldPoint.x;
    this.startY = worldPoint.y;
    devTrace('creation.pointer-down', () => ({
      interactionId: this.interactionId,
      pointerId: event.pointerId,
      activeTool,
      activeSubTool,
      type: config.type,
      interaction: config.interaction.kind,
      client: { x: event.clientX, y: event.clientY },
      world: worldPoint,
      graph: devTraceObjectId(this.context.state.getGraph() as object, 'graph'),
      activePageId: this.context.state.getActivePageId?.() ?? null,
    }));

    // Defer authored insertion until the pointer crosses the drag threshold.
    // A plain click keeps its discrete-placement behavior.
    this.tracker.begin(worldPoint);
    this.lastRawPoint = worldPoint;
    this.unsubscribeInputs = [
      this.context.keyboard.onKeydown(this.onModifierChange),
      this.context.keyboard.onKeyup(this.onModifierChange),
      watchAutoLayoutInsertion(
        this.context,
        () => this.insertion.parentId,
        (parentId) => this.updateInsertionPreview(parentId),
      ),
    ];
    // The preview asks the commit's own placement rule about the would-be node.
    const parentId = this.resolveParent(() => this.buildCreationNode());
    this.updateInsertionPreview(parentId);
  }

  onPointerMove(
    event: PointerEvent,
    canvas: HTMLCanvasElement,
  ): void | Promise<void> {
    if (!this.config || !this.tracker.isActive) return;

    this.snapBypass = normalizeCanvasModifiers(event).snapBypass;
    this.shiftConstrained = event.shiftKey;
    this.pointerMoveCount += 1;
    const worldPoint = pointerWorld(this.context, event, canvas);
    this.lastRawPoint = worldPoint;
    const drag = this.tracker.update(
      worldPoint,
      this.context.state.getViewport().scale,
    );
    if (!drag?.pastThreshold) {
      if (this.pointerMoveCount === 1) {
        devTrace('creation.pointer-move-before-threshold', () => ({
          interactionId: this.interactionId,
          pointerId: event.pointerId,
          world: worldPoint,
        }));
      }
      return;
    }

    // First time past threshold → authored direct creation. The input settles
    // on the insertion, because its first visible effect is the committed node.
    let settlement: Promise<void> | undefined;
    if (this.authoredCreation === null) {
      devTrace('creation.threshold-crossed', () => ({
        interactionId: this.interactionId,
        pointerId: event.pointerId,
        pointerMoveCount: this.pointerMoveCount,
        world: worldPoint,
      }));
      settlement = this.beginAuthoredCreation(worldPoint)?.then(
        () => undefined,
      );
    }

    if (this.authoredCreation !== null) {
      this.previewAuthoredGeometry(worldPoint);
    }
    return settlement;
  }

  onPointerUp(event: PointerEvent, canvas: HTMLCanvasElement): Promise<void> {
    // A cancellation settles exactly as Escape does: the node is already in the
    // document and stays, and a text box goes on to open its editor. The one
    // thing it does NOT do is hand the tool back. That belongs to finishing a
    // stroke on purpose, and the pointer here was taken away.
    //
    // Every cancellation reason arrives as a normalized `pointercancel` (see
    // BaseInputHandler.onCancel), so this one read covers a lost capture, a
    // blurred window, a hidden page and a reset alike.
    return this.finishPointerSequence(event, canvas, {
      returnToMove: event.type !== 'pointercancel',
    });
  }

  onEscape({ pointerEvent, canvas }: EscapeContext): EscapeResolution {
    return {
      handled: true,
      releasePointer: true,
      task: this.finishPointerSequence(pointerEvent, canvas, {
        returnToMove: false,
      }),
    };
  }

  private async finishPointerSequence(
    event: PointerEvent,
    _canvas: HTMLCanvasElement,
    { returnToMove }: CreationFinishOptions,
  ): Promise<void> {
    const config = this.config;
    devTrace('creation.pointer-up', () => ({
      interactionId: this.interactionId,
      eventType: event.type,
      pointerId: event.pointerId,
      hasConfig: config !== null,
      trackerActive: this.tracker.isActive,
      authoredNodeId: this.authoredCreation?.nodeId ?? null,
      pointerMoveCount: this.pointerMoveCount,
    }));
    if (!config || !this.tracker.isActive) {
      this.reset();
      return;
    }

    const session = this.creationPropertySession;
    const creationProperties =
      session?.type === 'text' ? session.properties : undefined;

    if (this.authoredCreation !== null) {
      await this.finishAuthoredCreation({
        returnToMove,
        creationProperties,
      });
      return;
    }

    // A cancellation before authored insertion remains an ordinary cancel: it
    // must not turn a below-threshold pointer sequence into click creation.
    if (event.type === 'pointercancel') {
      devTrace('creation.cancelled-by-pointer', () => ({
        interactionId: this.interactionId,
      }));
      this.cancelCreation();
      return;
    }

    // Threshold never crossed → plain click. Each interaction uses its configured
    // discrete placement policy without starting authored/live creation.
    {
      devTrace('creation.pointer-up-before-threshold', () => ({
        interactionId: this.interactionId,
        type: config.type,
        interaction: config.interaction.kind,
      }));
      switch (config.interaction.kind) {
        case 'text-box': {
          const existingTextEntry = this.existingTextEntry;
          if (existingTextEntry) {
            this.reset();
            const state = this.context.state;
            state.select([nodeSceneTarget(existingTextEntry.nodeId)]);
            if (returnToMove) state.setActiveTool('move');
            this.context.textEditing?.enterEditing(
              existingTextEntry.nodeId,
              undefined,
              existingTextEntry.selection,
            );
            return;
          }
          await this.clickCreateText({ returnToMove });
          return;
        }
        case 'viewport-box':
          await this.clickCreateViewportBox(
            { x: this.startX, y: this.startY },
            config.interaction,
            { returnToMove },
          );
          return;
        case 'linear-segment':
          await this.clickCreateLinearSegment(
            { x: this.startX, y: this.startY },
            config.interaction,
            { returnToMove },
          );
          return;
        default: {
          const exhaustiveCheck: never = config.interaction;
          return exhaustiveCheck;
        }
      }
    }
  }

  /**
   * Insert direct-created nodes at their first valid drag geometry. The
   * insertion is the gesture's sole tracked action; later movement is projected
   * by NodeLiveEditSession and final geometry lands through the live channel.
   */
  private beginAuthoredCreation(
    worldPoint: Point,
  ): Promise<CanvasHistoryReceipt | null> | null {
    const config = this.config;
    if (!config) return null;

    const state = this.context.state;
    const graph = state.getGraph();
    const node = this.buildCreationNode();
    const start = resolveCreationStart(
      this.context,
      { x: this.startX, y: this.startY },
      node,
      this.snapBypass,
    );
    this.startX = start.anchor.x;
    this.startY = start.anchor.y;
    this.parentFrameId = start.parentId;
    // Keep the published slot shared with the mutation until insertion settles.
    this.updateInsertionPreview(this.parentFrameId);

    this.snapSession = new CreationSnapSession(
      this.context,
      graph,
      this.parentFrameId,
      node.id,
      { x: this.startX, y: this.startY },
    );
    const initialPatch = this.authoredGeometryPatch(worldPoint);
    node.components.transform = initialPatch.transform;
    if (initialPatch.points) node.components.points = initialPatch.points;
    const authoredNode = this.buildFinalNode(node, config.interaction);
    const nodeId = authoredNode.id;
    const parentId = this.parentFrameId;
    applyFramePlacementDefaults(authoredNode, parentId, graph);
    const containedSiblingCaptureActivation =
      resolveContainedSiblingCaptureActivation(
        graph,
        authoredNode.type,
        parentId,
      );
    const interactionGeneration = this.interactionGeneration;

    const overlay = this.context.localScene.forOwner(Symbol('shape-creation'));
    const gesture = new NodeLiveEditSession({
      presence: this.context.presence,
      state,
      localScene: overlay,
      overlay: 'presence',
      kind: 'creation',
    });
    const selectionBeforeInsertion = state.getSelection();
    const lifecycle: AuthoredCreationLifecycle = {
      nodeId,
      graph,
      gesture,
      geometryHistory: new CreationGeometryHistory(graph),
      selectionKeysBeforeInsertion: new Set(
        selectionBeforeInsertion.targets.keys(),
      ),
      insertion: null,
      gestureReady: false,
      containedSiblingCaptureActivation,
      creationPropertyCapture: state.createCreationPropertyCapture?.() ?? null,
      latestPatch: initialPatch,
    };
    this.authoredCreation = lifecycle;

    const insertion = this.insertion;
    const task = commitUnlessRefused((refuse) =>
      state.commitWithHistoryReceipt(
        `Create ${config.type}`,
        (mutationGraph) => {
          // Admission can wait behind another action; a parent departing since
          // the placement was decided would take the new node with it.
          if (!isLiveDestination(mutationGraph, this.context.staging, parentId))
            return refuse();
          assignNumberedNodeNames(mutationGraph, [authoredNode]);
          mutationGraph.addNode(
            authoredNode,
            parentId ?? undefined,
            insertion.indexIn(mutationGraph, parentId),
          );
          materializeEngineGeometry(this.context, mutationGraph, [nodeId], {
            facts: [{ kind: 'node', nodeId, change: 'added' }],
            beforeWrite: lifecycle.geometryHistory.capture,
          });
          lifecycle.geometryHistory.complete(graph);
          // The node now occupies its slot; the pre-placement line would sit at
          // a stale offset under center/end, space-between or wrap.
          if (this.authoredCreation === lifecycle) this.clearInsertionPreview();
          if (containedSiblingCaptureActivation) {
            overlay.overrideNode(nodeId, { fills: { fills: [] } });
          }
          const currentSelection = state.getSelection();
          const selectionIsUnchanged =
            currentSelection.targets.size ===
              lifecycle.selectionKeysBeforeInsertion.size &&
            [...lifecycle.selectionKeysBeforeInsertion].every((key) =>
              currentSelection.targets.has(key),
            );
          if (
            interactionGeneration !== this.interactionGeneration ||
            state.getGraph() !== graph ||
            !selectionIsUnchanged
          ) {
            return;
          }
          state.select([nodeSceneTarget(nodeId)]);
          if (this.authoredCreation !== lifecycle) return;
          gesture.begin([nodeId]);
          lifecycle.gestureReady = true;
          this.publishAuthoredGeometry(lifecycle);
        },
      ),
    );
    lifecycle.insertion = task;
    const tracked = this.context.interactionTasks.track(task);
    void tracked.catch((error: unknown) => {
      lifecycle.gesture.cancel();
      if (this.authoredCreation === lifecycle) this.reset();
      console.error('[CreationHandler] authored insertion failed', error);
    });
    return task;
  }

  private previewAuthoredGeometry(worldPoint: Point): void {
    const lifecycle = this.authoredCreation;
    if (!lifecycle) return;
    const patch = this.authoredGeometryPatch(worldPoint);
    lifecycle.latestPatch = patch;
    if (!lifecycle.gestureReady) return;
    this.publishAuthoredGeometry(lifecycle);
  }

  private publishAuthoredGeometry(lifecycle: AuthoredCreationLifecycle): void {
    const source = new Map([[lifecycle.nodeId, lifecycle.latestPatch]]);
    const derived = projectCommitGeometry(
      this.geometry,
      this.context.state,
      source,
      new Map(),
      lifecycle.graph,
    );
    const overrides = mergeGeometryPlans(source, derived ?? new Map());
    lifecycle.gesture.previewPresenceFrame({
      nodeIds: [...overrides.keys()],
      overrides,
      transformSpace: 'local',
    });
  }

  private authoredGeometryPatch(worldPoint: Point): AuthoredGeometryPatch {
    worldPoint =
      this.snapSession?.snap(worldPoint, this.snapBypass) ?? worldPoint;
    if (this.config?.interaction.kind !== 'linear-segment') {
      const rawPatch = this.boxGeometryPatch(worldPoint);
      const patch = {
        ...rawPatch,
        transform: this.config
          ? normalizeTransformForWrite(this.config.type, rawPatch.transform)
          : rawPatch.transform,
      };
      const origin = this.localCreationPoint({ x: 0, y: 0 });
      const worldBox = (transform: typeof rawPatch.transform) => ({
        x: transform.x - origin.x,
        y: transform.y - origin.y,
        width: transform.width,
        height: transform.height,
      });
      const written = worldBox(patch.transform);
      this.snapSession?.publishFinalBounds(
        written,
        measureSnapWriteError(worldBox(rawPatch.transform), written),
      );
      return patch;
    }
    const start = { x: this.startX, y: this.startY };
    if (this.shiftConstrained) {
      worldPoint = snapSegmentEndpoint(
        start,
        worldPoint,
        LINE_ANGLE_SNAP_DEGREES,
      );
    }
    this.snapSession?.publishFinalBounds(boundsFromPoints([start, worldPoint]));
    const graph = effectiveSceneGraph(
      this.context.state.getGraph(),
      this.context.localScene,
    );
    const toParent = invertAffine(
      this.parentFrameId
        ? autoLayoutWorldAffine(this.context, graph, this.parentFrameId)
        : IDENTITY_AFFINE,
    );
    const geometry = canonicalLinearSegment(
      mapAffinePoint(toParent, start),
      mapAffinePoint(toParent, worldPoint),
    );
    return {
      transform: geometry.transform,
      points: { points: geometry.points },
    };
  }

  private boxGeometryPatch(worldPoint: Point): AuthoredGeometryPatch {
    let width = Math.max(MIN_SIZE, Math.abs(worldPoint.x - this.startX));
    let height = Math.max(MIN_SIZE, Math.abs(worldPoint.y - this.startY));
    let x = Math.min(this.startX, worldPoint.x);
    let y = Math.min(this.startY, worldPoint.y);
    if (
      this.shiftConstrained &&
      this.config?.interaction.kind === 'viewport-box'
    ) {
      const side = Math.max(width, height);
      width = side;
      height = side;
      x = worldPoint.x < this.startX ? this.startX - width : this.startX;
      y = worldPoint.y < this.startY ? this.startY - height : this.startY;
    }
    return {
      transform: {
        ...this.localCreationPoint({ x, y }),
        width,
        height,
        rotation: 0,
      },
    };
  }

  private async finishAuthoredCreation({
    returnToMove,
    creationProperties,
  }: CreationFinishOptions & {
    creationProperties?: TextCreationProperties;
  }): Promise<void> {
    const lifecycle = this.authoredCreation;
    const config = this.config;
    if (!lifecycle?.insertion || !config) return;
    const { nodeId, graph, gesture, latestPatch: patch } = lifecycle;
    const task = lifecycle.insertion;

    const textEditable = config.interaction.kind === 'text-box';
    const interactionGeneration = this.interactionGeneration;
    const state = this.context.state;
    // Detach synchronously. All terminal paths now observe an idle handler while
    // this closure owns the exact one-shot settlement and its captured target.
    this.reset();

    let created: CanvasHistoryReceipt | null = null;
    try {
      const receipt = await task;
      // Refused at admission: nothing was written to settle.
      if (receipt !== null) {
        created = receipt;
        let firstApplication = true;
        let reparentPrepared = false;
        let reversibleSiblingReparent: ReversibleSiblingReparent | null = null;
        gesture.runAuthoredCommit(() =>
          receipt.amend({
            apply: () => {
              const includesBirth = firstApplication;
              firstApplication = false;
              if (!graph.getNode(nodeId)) return;
              const before = graph.getNode(nodeId)!;
              const geometry = new CreationGeometryHistory(
                graph,
                lifecycle.geometryHistory,
              );
              try {
                graph.updateComponent(nodeId, 'transform', patch.transform);
                if (patch.points)
                  graph.updateComponent(nodeId, 'points', patch.points);
                if (!reparentPrepared) {
                  const prepared = lifecycle.containedSiblingCaptureActivation
                    ? prepareContainedSiblingCapture(
                        graph,
                        nodeId,
                        lifecycle.containedSiblingCaptureActivation,
                      )
                    : prepareSiblingAbsorption(graph, nodeId);
                  reversibleSiblingReparent = prepared
                    ? prepareReversibleSiblingReparent(graph, prepared)
                    : null;
                  reparentPrepared = true;
                }
                if (reversibleSiblingReparent) {
                  applyReversibleSiblingReparent(
                    graph,
                    reversibleSiblingReparent,
                  );
                }
                // The exact receipt also owns this node's birth. Native redo may
                // already restore the final scalars, but still replays that membership.
                const facts: SceneChangeFact[] = [
                  { kind: 'node', nodeId, change: 'added' },
                  ...canonicalTransformWriteFacts(
                    before,
                    graph.getNode(nodeId),
                  ),
                ];
                materializeEngineGeometry(this.context, graph, [nodeId], {
                  facts,
                  beforeWrite: geometry.capture,
                });
                geometry.complete(graph);
                if (includesBirth) lifecycle.geometryHistory.merge(geometry);
                else lifecycle.geometryHistory.replace(geometry);
              } catch (error) {
                geometry.rollback(graph, lifecycle.geometryHistory);
                if (graph.getNode(nodeId))
                  graph.updateComponent(
                    nodeId,
                    'transform',
                    before.components.transform,
                    {
                      preserveFractionalTransform: true,
                    },
                  );
                if (reversibleSiblingReparent)
                  revertReversibleSiblingReparent(
                    graph,
                    reversibleSiblingReparent,
                  );
                if (patch.points && before.components.points)
                  graph.updateComponent(
                    nodeId,
                    'points',
                    before.components.points,
                  );
                throw error;
              }
            },
            revert: () => {
              lifecycle.geometryHistory.revert(graph);
              if (reversibleSiblingReparent) {
                revertReversibleSiblingReparent(
                  graph,
                  reversibleSiblingReparent,
                );
              }
            },
          }),
        );
        // Selection captured the threshold geometry; the settled size is the
        // one the user drew.
        if (graph.getNode(nodeId)) {
          lifecycle.creationPropertyCapture?.([nodeSceneTarget(nodeId)]);
        }
      }
    } finally {
      gesture.cancel();
    }
    if (interactionGeneration !== this.interactionGeneration) return;
    if (returnToMove) state.setActiveTool('move');
    if (created && textEditable && state.getGraph() === graph)
      await this.editCreatedText(nodeId, created, creationProperties);
  }

  /**
   * Open the editor on the text box just created. A play that began meanwhile
   * keeps it closed, and an empty box nobody can type into is taken back: it
   * would stay on the page unseen.
   */
  private async editCreatedText(
    nodeId: string,
    receipt: CanvasHistoryReceipt,
    creationProperties: TextCreationProperties | undefined,
  ): Promise<void> {
    const { state, textEditing } = this.context;
    if (state.isPresenting?.() !== true) {
      textEditing?.enterEditing(nodeId, creationProperties);
      return;
    }
    const graph = state.getGraph();
    if (await receipt.withdraw()) return;
    // Other work followed it: its own step then ends without the box.
    receipt.amend({
      apply: () => void maybeCleanupNode(graph, nodeId),
      revert: () => {},
    });
  }

  /** Build the first-valid authored node in world coordinates. */
  private buildCreationNode(): BaseNode {
    const { interaction } = this.config!;
    switch (interaction.kind) {
      case 'linear-segment':
        return this.createNode({
          transform: {
            x: this.startX,
            y: this.startY,
            width: 0,
            height: 0,
            rotation: 0,
          },
          points: {
            points: [
              [0, 0],
              [0, 0],
            ],
          },
        });
      case 'text-box':
        // Text components are populated by the engine definition from the
        // interaction-scoped property snapshot.
        this.requireTextCreationProperties();
        return this.createNode({
          transform: {
            x: this.startX,
            y: this.startY,
            width: 0,
            height: 0,
            rotation: 0,
          },
        });
      case 'viewport-box':
        return this.createNode({
          transform: {
            x: this.startX,
            y: this.startY,
            width: 0,
            height: 0,
            rotation: 0,
          },
        });
      default: {
        const exhaustiveCheck: never = interaction;
        return exhaustiveCheck;
      }
    }
  }

  private createNode(init: CreateNodeInit): BaseNode {
    const session = this.creationPropertySession;
    if (!session) {
      throw new Error('Node creation requires a captured property session');
    }
    return session.createNode(init);
  }

  /** Clone the authored seed and lock drag-created text to its box size. */
  private buildFinalNode(
    authoredSeed: BaseNode,
    interaction: StandardDirectCreationInteraction,
  ): BaseNode {
    const node: BaseNode = {
      ...authoredSeed,
      components: { ...authoredSeed.components },
    };
    switch (interaction.kind) {
      case 'text-box':
        if (node.components.text) {
          node.components.text = {
            ...node.components.text,
            autoResize: interaction.drag.autoResize,
          };
        }
        return node;
      case 'viewport-box':
      case 'linear-segment':
        return node;
      default: {
        const exhaustiveCheck: never = interaction;
        return exhaustiveCheck;
      }
    }
  }

  /** The container a click creates `child` in (`null` = page root). */
  private resolveParent(child: BaseNode | (() => BaseNode)): string | null {
    const parentId = resolveCreationParent(
      this.context,
      { x: this.startX, y: this.startY },
      child,
    );
    // A preview-only container cannot receive an authored child.
    return isLiveDestination(
      this.context.state.getGraph(),
      this.context.staging,
      parentId,
    )
      ? parentId
      : null;
  }

  private localCreationPoint(
    point: Point,
    parentId = this.parentFrameId,
  ): Point {
    const graph = this.context.state.getGraph();
    return parentPlacement(graph, parentId, (id) =>
      autoLayoutWorldAffine(this.context, graph, id),
    ).toLocal(point);
  }

  /** Offset a WORLD-space node to LOCAL coords under `parentId`. */
  private toLocalNode(node: BaseNode, parentId: string | null): BaseNode {
    if (!parentId) return node;
    const t = node.components.transform;
    const local = this.localCreationPoint(t, parentId);
    return {
      ...node,
      components: {
        ...node.components,
        transform: { ...t, ...local },
      },
    };
  }

  /**
   * Shape/container click creation resolves its configured size policy and
   * centers the resulting box on the pointer.
   */
  private async clickCreateViewportBox(
    worldPoint: Point,
    interaction: Extract<
      StandardDirectCreationInteraction,
      { kind: 'viewport-box' }
    >,
    finishOptions: CreationFinishOptions,
  ): Promise<void> {
    const view = this.context.canvas.ownerDocument.defaultView;
    if (!view) {
      throw new Error('Shape click creation requires an application window');
    }
    const viewport = this.context.state.getViewport();
    const shortestApplicationSide = Math.min(view.innerWidth, view.innerHeight);
    const session = this.creationPropertySession;
    if (!session) {
      throw new Error(
        'Viewport-box click creation requires sampled creation properties',
      );
    }
    const { width, height } = resolveViewportBoxClickSize(
      shortestApplicationSide,
      viewport.scale,
      interaction.click.size,
      session.properties,
    );
    const worldX = worldPoint.x - width / 2;
    const worldY = worldPoint.y - height / 2;
    const node = this.createNode({
      transform: {
        x: worldX,
        y: worldY,
        width,
        height,
        rotation: 0,
      },
    });
    // The general node factory pixel-snaps transforms. Restore only this
    // discrete click's pointer-derived position; SceneGraph's matching add
    // option persists x/y losslessly while size remains whole-world-pixel.
    node.components.transform = {
      ...node.components.transform,
      x: worldX,
      y: worldY,
    };
    const parentId = this.resolveParent(node);
    const localNode = this.toLocalNode(node, parentId);
    await this.discreteCreate(localNode, parentId, false, {
      preserveFractionalPosition: true,
      returnToMove: finishOptions.returnToMove,
    });
  }

  /** Linear-tool click placement: a fixed horizontal segment at the pointer. */
  private async clickCreateLinearSegment(
    worldPoint: Point,
    interaction: Extract<
      StandardDirectCreationInteraction,
      { kind: 'linear-segment' }
    >,
    finishOptions: CreationFinishOptions,
  ): Promise<void> {
    const { width, height } = interaction.click.size;
    const geometry = canonicalLinearSegment(
      { x: worldPoint.x - width / 2, y: worldPoint.y },
      { x: worldPoint.x + width / 2, y: worldPoint.y },
      height,
    );
    const node = this.createNode({
      transform: geometry.transform,
      points: {
        points: geometry.points,
      },
    });
    const parentId = this.resolveParent(node);
    const localNode = this.toLocalNode(node, parentId);
    await this.discreteCreate(localNode, parentId, false, {
      returnToMove: finishOptions.returnToMove,
    });
  }

  /** Text-tool click-to-create: an auto-both text node at the click point. */
  private async clickCreateText(
    finishOptions: CreationFinishOptions,
  ): Promise<void> {
    const config = this.config;
    if (!config || config.interaction.kind !== 'text-box') {
      throw new Error('Text click creation requires text-box interaction');
    }
    const creationProperties = this.requireTextCreationProperties();
    const node = createAutoBothTextSeed({
      x: this.startX,
      y: this.startY,
      creationProperties,
      createNodeFromDefinition: this.createNodeFromDefinition,
    });
    if (node.components.text) {
      node.components.text = {
        ...node.components.text,
        autoResize: config.interaction.click.autoResize,
      };
    }
    const parentId = this.resolveParent(node);
    const localNode = this.toLocalNode(node, parentId);
    await this.discreteCreate(localNode, parentId, true, {
      creationProperties,
      returnToMove: finishOptions.returnToMove,
    });
  }

  /**
   * Add a fully-built LOCAL node to the graph in one labeled atomic commit, then
   * run the post-create UX. A non-text node that lands degenerate is dropped.
   */
  private async discreteCreate(
    localNode: BaseNode,
    parentId: string | null,
    textEditable: boolean,
    options: DiscreteCreateOptions,
  ): Promise<void> {
    const interactionId = this.interactionId;
    const insertion = this.insertion;
    this.reset();
    const interactionGeneration = this.interactionGeneration;
    const state = this.context.state;
    applyFramePlacementDefaults(localNode, parentId, state.getGraph());
    const label = `Create ${localNode.type}`;
    devTrace('creation.discrete-commit-requested', () => ({
      interactionId,
      label,
      nodeId: localNode.id,
      type: localNode.type,
      parentId,
      transform: localNode.components.transform,
    }));
    const settled = await commitUnlessRefused((refuse) =>
      state.commitWithHistoryReceipt(label, (graph) => {
        devTrace('creation.discrete-finalize-entered', () => ({
          interactionId,
          nodeId: localNode.id,
          graph: devTraceObjectId(graph as object, 'graph'),
        }));
        if (!isLiveDestination(graph, this.context.staging, parentId))
          return refuse();
        assignNumberedNodeNames(graph, [localNode]);
        graph.addNode(
          localNode,
          parentId ?? undefined,
          insertion.indexIn(graph, parentId),
          {
            preserveFractionalPosition: options.preserveFractionalPosition,
          },
        );
        // Defensive cleanup for a degenerate (zero width/height) create; text is
        // legitimately content-driven so it's exempt.
        if (!textEditable && maybeCleanupNode(graph, localNode.id)) {
          devTrace('creation.discrete-cleaned-up', () => ({
            interactionId,
            nodeId: localNode.id,
          }));
          return;
        }
        const parent = graph.getParent(localNode.id);
        if (parent && hasAutoLayout(parent)) {
          materializeEngineGeometry(this.context, graph, [localNode.id]);
        }
      }),
    );
    if (settled === null) {
      // Refused at admission: the gesture still finished.
      if (
        interactionGeneration === this.interactionGeneration &&
        options.returnToMove
      )
        state.setActiveTool('move');
      return;
    }
    const committedNode = state.getGraph().getNode(localNode.id);
    devTrace('creation.discrete-commit-resolved', () => ({
      interactionId,
      nodeId: localNode.id,
      exists: committedNode !== undefined,
      node: committedNode,
    }));
    if (!committedNode) return; // cleaned up
    if (interactionGeneration !== this.interactionGeneration) {
      devTrace('creation.discrete-post-commit-ux-skipped-stale', () => ({
        interactionId,
        interactionGeneration,
        currentInteractionGeneration: this.interactionGeneration,
        nodeId: localNode.id,
      }));
      return;
    }
    state.select([nodeSceneTarget(localNode.id)]);
    if (options.returnToMove) state.setActiveTool('move');
    if (textEditable)
      await this.editCreatedText(
        localNode.id,
        settled,
        options.creationProperties,
      );
  }

  private cancelCreation(): void {
    devTrace('creation.cancelled', () => ({
      interactionId: this.interactionId,
      authoredNodeId: this.authoredCreation?.nodeId ?? null,
    }));
    this.authoredCreation?.gesture.cancel();
    this.reset();
  }

  private resolveExistingTextEntry(
    worldPoint: Point,
    event: PointerEvent,
  ): ExistingTextEntry | null {
    const state = this.context.state;
    const graph = state.getGraph();
    const hitNodeId = hitTestGrab(
      graph,
      worldPoint,
      state.getViewport(),
      this.context.spatialIndex,
      selectedNodeIds(state.getSelection()),
    );
    if (!hitNodeId || !isTextEditable(graph.getNode(hitNodeId))) return null;

    // Creation-tool entry is intentional only ON the block itself. The shared
    // grab resolver also has a small accessibility padding halo; that halo must
    // not turn an empty-canvas creation click into editing. So the question is
    // the grab resolver's own measurement asked with NO allowance at all,
    // rather than a second description of where the block is, which is how this
    // and the grab came to disagree the moment one of them learned to turn.
    if (nodeHitDistance(graph, hitNodeId, worldPoint) !== 0) return null;

    return {
      nodeId: hitNodeId,
      selection: {
        kind: 'screen-point',
        x: event.clientX,
        y: event.clientY,
      },
    };
  }

  private requireTextCreationProperties(): TextCreationProperties {
    const session = this.creationPropertySession;
    if (!session || session.type !== 'text') {
      throw new Error('Text creation requires sampled creation properties');
    }
    return session.properties;
  }

  private updateInsertionPreview(parentId: string | null): void {
    this.insertion.show(this.context, parentId, {
      x: this.startX,
      y: this.startY,
    });
  }

  private clearInsertionPreview(): void {
    this.insertion = new CreationInsertion();
    publishAutoLayoutInsertion(this.context, null);
  }

  private reset(): void {
    for (const unsubscribe of this.unsubscribeInputs) unsubscribe();
    this.unsubscribeInputs = [];
    this.lastRawPoint = null;
    this.snapSession = null;
    this.snapBypass = false;
    this.shiftConstrained = false;
    this.context.getPlugin<SnapGuideStore>('snap')?.clearGuides();
    this.clearInsertionPreview();
    if (this.interactionId !== null) {
      devTrace('creation.reset', () => ({
        interactionId: this.interactionId,
        type: this.config?.type ?? null,
        authoredNodeId: this.authoredCreation?.nodeId ?? null,
        pointerMoveCount: this.pointerMoveCount,
      }));
    }
    this.tracker.end();
    this.config = null;
    this.authoredCreation = null;
    this.parentFrameId = null;
    this.interactionId = null;
    this.pointerMoveCount = 0;
    this.creationPropertySession = null;
    this.existingTextEntry = null;
  }

  destroy(): void {
    if (this.authoredCreation !== null) {
      const session = this.creationPropertySession;
      const task = this.finishAuthoredCreation({
        returnToMove: false,
        creationProperties:
          session?.type === 'text' ? session.properties : undefined,
      });
      const tracked = this.context.interactionTasks.track(task);
      void tracked.catch((error: unknown) => {
        console.error('[CreationHandler] destruction settlement failed', error);
      });
      return;
    }
    this.cancelCreation();
  }
}
