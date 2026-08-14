import {
  canonicalLinearSegment,
  getNodeVisualBounds,
  screenToWorld,
  getParentWorldOffset,
  type Point,
} from '@repo/engine/geometry';
import {
  findFrameAtPoint,
  nodeSceneTarget,
  type OwnedLocalScene,
} from '@repo/engine/scene';
import {
  canAcceptChildInGraph,
  createNode as engineCreateNode,
  getCreationDefinitionByType,
  isTextEditable,
  type BaseNode,
  type CreateNodeInit,
  type NodeType,
  type TextCreationProperties,
} from '@repo/engine/nodes';
import {
  applyPreparedSiblingAbsorption,
  maybeAbsorbAfterPlace,
  maybeCleanupNode,
  prepareSiblingAbsorption,
} from '@repo/engine/operations';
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
import { MIN_SIZE } from '../../config';
import { DragTracker } from '../helpers/DragTracker';
import { resolveViewportBoxClickSize } from '../helpers/viewportBoxSize';
import { createAutoBothTextSeed } from '../helpers/createAutoBothTextSeed';
import { devTrace, devTraceId, devTraceObjectId } from '@repo/shared';
import { hitTestGrab } from '../helpers/hitTestGrab';
import {
  captureCreationPropertySession,
  type CreationPropertySession,
} from '../helpers/creationPropertySession';
import { selectedNodeIds } from '../../selection/projectSceneSelection';
import type { NodeComponentOverride } from '../../core/PresenceProvider';

type StandardDirectCreationInteraction = Exclude<
  NonNullable<ReturnType<typeof getCreationDefinitionByType>['interaction']>,
  { kind: 'asset-placement' }
>;

interface ElementConfig {
  type: NodeType;
  interaction: StandardDirectCreationInteraction;
}

interface DiscreteCreateOptions {
  interactionId?: string | null;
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
 * - Viewport-box and text drags insert one canonical node at the first valid
 *   threshold geometry, select it normally, then publish later parent-local
 *   geometry through `NodeLiveEditSession` without per-move graph writes.
 * - Pointer release writes final geometry once through the untracked live
 *   channel. The authored insertion remains the one creation undo item.
 * - Line/arrow drags retain their LocalScene ghost lifecycle until CRY-93.
 * - Bare clicks retain their configured discrete-placement behavior.
 *
 * Pen/Pencil and frame-specific placement behavior remain owned elsewhere.
 */
export class CreationHandler extends BaseInputHandler {
  readonly name = 'creation';
  readonly priority = 75;

  private readonly tracker = new DragTracker();
  private config: ElementConfig | null = null;
  private startX = 0;
  private startY = 0;
  private gesture: NodeLiveEditSession | null = null;
  private overlay: OwnedLocalScene | null = null;
  /** Id of the staged LocalScene ghost, once the drag crosses the threshold. */
  private ghostId: string | null = null;
  /** Canonical viewport-box/text node inserted when creation becomes visible. */
  private authoredNodeId: string | null = null;
  private authoredCreationPromise: Promise<void> | null = null;
  private authoredHistoryReceipt: CanvasHistoryReceipt | null = null;
  private authoredGestureReady = false;
  private latestAuthoredPatch: NodeComponentOverride | null = null;
  private parentFrameId: string | null = null;
  private parentOffset = { x: 0, y: 0 };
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
    const worldPoint = this.toWorld(event, canvas);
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

    // Defer the ghost until the pointer actually crosses the drag threshold.
    // A plain click never stages a ghost, so nothing is left behind.
    this.tracker.begin(worldPoint);
  }

  onPointerMove(event: PointerEvent, canvas: HTMLCanvasElement): void {
    if (!this.config || !this.tracker.isActive) return;

    this.pointerMoveCount += 1;
    const worldPoint = this.toWorld(event, canvas);
    const drag = this.tracker.update(worldPoint);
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

    // First time past threshold → authored viewport-box/text creation, while
    // linear nodes retain their staged lifecycle until CRY-93.
    if (this.ghostId === null && this.authoredNodeId === null) {
      devTrace('creation.threshold-crossed', () => ({
        interactionId: this.interactionId,
        pointerId: event.pointerId,
        pointerMoveCount: this.pointerMoveCount,
        world: worldPoint,
      }));
      if (this.config.interaction.kind === 'linear-segment') {
        this.stageGhost();
      } else {
        this.beginAuthoredCreation(worldPoint);
      }
    }

    if (this.authoredNodeId !== null) {
      this.previewAuthoredGeometry(worldPoint);
      return;
    }
    if (this.ghostId === null || !this.gesture) return;

    this.previewGeometry(worldPoint);
    if (this.pointerMoveCount === 1 || this.pointerMoveCount % 10 === 0) {
      devTrace('creation.preview-progress', () => ({
        interactionId: this.interactionId,
        ghostId: this.ghostId,
        pointerMoveCount: this.pointerMoveCount,
        world: worldPoint,
      }));
    }
  }

  onPointerUp(event: PointerEvent, canvas: HTMLCanvasElement): Promise<void> {
    return this.finishPointerSequence(event, canvas, { returnToMove: true });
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
      ghostId: this.ghostId,
      hasGesture: this.gesture !== null,
      pointerMoveCount: this.pointerMoveCount,
    }));
    if (!config || !this.tracker.isActive) {
      this.reset();
      return;
    }

    const gesture = this.gesture;
    const overlay = this.overlay;
    const ghostId = this.ghostId;
    const parentId = this.parentFrameId;
    const session = this.creationPropertySession;
    const creationProperties =
      session?.type === 'text' ? session.properties : undefined;

    // pointercancel handling for the staged linear lifecycle remains unchanged;
    // authored interruption settlement is completed by CRY-93.
    if (event.type === 'pointercancel') {
      devTrace('creation.cancelled-by-pointer', () => ({
        interactionId: this.interactionId,
        ghostId,
      }));
      this.cancelCreation();
      return;
    }

    if (this.authoredNodeId !== null || this.authoredCreationPromise !== null) {
      await this.finishAuthoredCreation({
        returnToMove,
        creationProperties,
      });
      return;
    }

    // Threshold never crossed → plain click. Each interaction uses its configured
    // discrete placement policy without starting authored/live creation.
    if (ghostId === null || gesture === null) {
      devTrace('creation.pointer-up-without-ghost', () => ({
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

    // Drag create — snapshot the ghost's final state, then land the REAL node in
    // a single atomic commit. The ghost's transform is already LOCAL.
    const ghost = overlay?.getEffectiveNode(ghostId);
    const textEditable = config.interaction.kind === 'text-box';
    const label = `Create ${config.type}`;
    const interactionId = this.interactionId;
    const interactionGeneration = this.interactionGeneration;
    devTrace('creation.ghost-snapshot', () => ({
      interactionId,
      ghostId,
      overlay: devTraceObjectId(overlay as object | null, 'overlay'),
      found: ghost !== undefined,
      parentId,
      transform: ghost?.components.transform,
    }));
    // Idle the handler up front so a fresh gesture can begin cleanly while this
    // commit resolves; the captured locals drive the rest.
    this.reset();

    if (!ghost) {
      devTrace('creation.commit-aborted-missing-ghost', () => ({
        interactionId,
        ghostId,
      }));
      gesture.cancel();
      return;
    }

    const realNode = this.buildFinalNode(ghost, config.interaction);
    const state = this.context.state;
    devTrace('creation.commit-requested', () => ({
      interactionId,
      label,
      nodeId: realNode.id,
      type: realNode.type,
      parentId,
      transform: realNode.components.transform,
      graphBeforeCommit: devTraceObjectId(state.getGraph() as object, 'graph'),
    }));
    try {
      await gesture.commit(label, (graph) => {
        devTrace('creation.finalize-entered', () => ({
          interactionId,
          nodeId: realNode.id,
          graph: devTraceObjectId(graph as object, 'graph-capability'),
          existedBeforeAdd: graph.getNode(realNode.id) !== undefined,
        }));
        graph.addNode(realNode, parentId ?? undefined);
        devTrace('creation.finalize-after-add', () => ({
          interactionId,
          nodeId: realNode.id,
          exists: graph.getNode(realNode.id) !== undefined,
          transform: graph.getNode(realNode.id)?.components.transform,
        }));
        maybeAbsorbAfterPlace(graph, realNode.id);
        devTrace('creation.finalize-after-absorb', () => ({
          interactionId,
          nodeId: realNode.id,
          exists: graph.getNode(realNode.id) !== undefined,
          parentId: graph.getNode(realNode.id)?.parentId ?? null,
        }));
      });
    } catch (error) {
      devTrace('creation.commit-rejected', () => ({
        interactionId,
        nodeId: realNode.id,
        error,
        currentGraph: devTraceObjectId(state.getGraph() as object, 'graph'),
      }));
      throw error;
    }
    devTrace('creation.commit-resolved', () => ({
      interactionId,
      nodeId: realNode.id,
      currentGraph: devTraceObjectId(state.getGraph() as object, 'graph'),
      exists: state.getGraph().getNode(realNode.id) !== undefined,
      node: state.getGraph().getNode(realNode.id),
    }));
    if (interactionGeneration !== this.interactionGeneration) {
      devTrace('creation.post-commit-ux-skipped-stale', () => ({
        interactionId,
        interactionGeneration,
        currentInteractionGeneration: this.interactionGeneration,
        nodeId: realNode.id,
      }));
      return;
    }
    // Session-state (not graph writes) — after the commit resolves.
    state.select([nodeSceneTarget(realNode.id)]);
    if (returnToMove) state.setActiveTool('move');
    if (textEditable) {
      this.context.textEditing?.enterEditing(realNode.id, creationProperties);
    }
  }

  /**
   * Insert viewport-box/text nodes at their first valid drag geometry. The
   * insertion is the gesture's sole tracked action; later movement is projected
   * by NodeLiveEditSession and final geometry lands through the live channel.
   */
  private beginAuthoredCreation(worldPoint: Point): void {
    const config = this.config;
    if (!config || config.interaction.kind === 'linear-segment') return;

    const state = this.context.state;
    const graph = state.getGraph();
    const node = this.buildCreationNode();
    this.parentFrameId = this.resolveParent(node);
    this.parentOffset = this.parentFrameId
      ? getParentWorldOffset(graph, this.parentFrameId)
      : { x: 0, y: 0 };

    const initialPatch = this.boxGeometryPatch(worldPoint);
    node.components.transform = initialPatch.transform!;
    const authoredNode = this.buildFinalNode(node, config.interaction);
    const nodeId = authoredNode.id;
    const parentId = this.parentFrameId;
    const interactionGeneration = this.interactionGeneration;

    this.authoredNodeId = nodeId;
    this.latestAuthoredPatch = initialPatch;
    const overlay = this.context.localScene.forOwner(Symbol('shape-creation'));
    this.overlay = overlay;
    const gesture = new NodeLiveEditSession({
      presence: this.context.presence,
      state,
      localScene: overlay,
      overlay: 'presence',
      kind: 'creation',
    });
    this.gesture = gesture;

    const task = state
      .commitWithHistoryReceipt(`Create ${config.type}`, (mutationGraph) => {
        mutationGraph.addNode(authoredNode, parentId ?? undefined);
        if (
          interactionGeneration !== this.interactionGeneration ||
          this.authoredNodeId !== nodeId
        ) {
          return;
        }
        gesture.begin([nodeId]);
        this.authoredGestureReady = true;
        state.select([nodeSceneTarget(nodeId)]);
        const latestPatch = this.latestAuthoredPatch;
        if (latestPatch) {
          gesture.preview({
            kind: 'node',
            id: nodeId,
            patch: latestPatch,
            transformSpace: 'local',
          });
        }
      })
      .then((receipt) => {
        if (
          interactionGeneration === this.interactionGeneration &&
          this.authoredNodeId === nodeId
        ) {
          this.authoredHistoryReceipt = receipt;
        }
      });
    this.authoredCreationPromise = task;
    const tracked = this.context.interactionTasks?.track?.(task) ?? task;
    void tracked.catch((error: unknown) => {
      if (this.authoredNodeId === nodeId) this.reset();
      console.error('[CreationHandler] authored insertion failed', error);
    });
  }

  private previewAuthoredGeometry(worldPoint: Point): void {
    const nodeId = this.authoredNodeId;
    const gesture = this.gesture;
    if (nodeId === null || !gesture) return;
    const patch = this.boxGeometryPatch(worldPoint);
    this.latestAuthoredPatch = patch;
    if (!this.authoredGestureReady) return;
    gesture.preview({
      kind: 'node',
      id: nodeId,
      patch,
      transformSpace: 'local',
    });
  }

  private boxGeometryPatch(worldPoint: Point): NodeComponentOverride & {
    transform: NonNullable<NodeComponentOverride['transform']>;
  } {
    const x = Math.min(this.startX, worldPoint.x);
    const y = Math.min(this.startY, worldPoint.y);
    return {
      transform: {
        x: x - this.parentOffset.x,
        y: y - this.parentOffset.y,
        width: Math.max(MIN_SIZE, Math.abs(worldPoint.x - this.startX)),
        height: Math.max(MIN_SIZE, Math.abs(worldPoint.y - this.startY)),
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
    const nodeId = this.authoredNodeId;
    const task = this.authoredCreationPromise;
    const gesture = this.gesture;
    const patch = this.latestAuthoredPatch;
    const config = this.config;
    if (!nodeId || !task || !gesture || !patch?.transform || !config) return;

    await task;
    const graph = this.context.state.getGraph();
    this.context.state.commitEphemeral(() => {
      if (graph.getNode(nodeId)) {
        graph.updateComponent(nodeId, 'transform', patch.transform!);
      }
    });
    const prepared = prepareSiblingAbsorption(graph, nodeId);
    const receipt = this.authoredHistoryReceipt;
    if (prepared && receipt) {
      const originals = prepared.children.flatMap(({ id }) => {
        const child = graph.getNode(id);
        if (!child) return [];
        const siblings = [...graph.getChildIds(child.parentId)];
        return [
          {
            id,
            parentId: child.parentId,
            index: siblings.indexOf(id),
            transform: { ...child.components.transform },
          },
        ];
      });
      receipt.amend({
        apply: () => applyPreparedSiblingAbsorption(graph, prepared),
        revert: () => {
          for (const original of originals) {
            const child = graph.getNode(original.id);
            if (!child || child.parentId !== nodeId) continue;
            graph.moveNode(original.id, original.parentId, original.index);
            graph.updateComponent(
              original.id,
              'transform',
              original.transform,
            );
          }
        },
      });
    }
    gesture.cancel();
    const textEditable = config.interaction.kind === 'text-box';
    this.reset();
    if (returnToMove) this.context.state.setActiveTool('move');
    if (textEditable) {
      this.context.textEditing?.enterEditing(nodeId, creationProperties);
    }
  }

  /** Stage the LocalScene ghost + arm the gesture on the first threshold-cross. */
  private stageGhost(): void {
    const state = this.context.state;
    const graph = state.getGraph();
    const node = this.buildCreationNode();
    devTrace('creation.stage-ghost.begin', () => ({
      interactionId: this.interactionId,
      nodeId: node.id,
      type: node.type,
      graph: devTraceObjectId(graph as object, 'graph'),
      worldTransform: node.components.transform,
    }));

    this.parentFrameId = this.resolveParent(node);
    this.parentOffset = this.parentFrameId
      ? getParentWorldOffset(graph, this.parentFrameId)
      : { x: 0, y: 0 };

    // The ghost renders in LOCAL space — offset the initial world transform.
    const t = node.components.transform;
    node.components.transform = {
      ...t,
      x: t.x - this.parentOffset.x,
      y: t.y - this.parentOffset.y,
    };

    const overlay = this.context.localScene.forOwner(Symbol('shape-creation'));
    this.overlay = overlay;
    overlay.addGhost(node, this.parentFrameId);
    this.ghostId = node.id;
    devTrace('creation.stage-ghost.added', () => ({
      interactionId: this.interactionId,
      ghostId: node.id,
      parentId: this.parentFrameId,
      parentOffset: this.parentOffset,
      localTransform: node.components.transform,
      overlay: devTraceObjectId(overlay, 'overlay'),
      effectiveGhostExists: overlay.getEffectiveNode(node.id) !== undefined,
    }));

    this.gesture = new NodeLiveEditSession({
      presence: this.context.presence,
      state,
      localScene: this.overlay,
      overlay: 'localScene',
    });
    this.gesture.begin();
    devTrace('creation.gesture-begun', () => ({
      interactionId: this.interactionId,
      ghostId: node.id,
      gesture: devTraceObjectId(this.gesture, 'node-live-edit'),
    }));
  }

  /** Preview the current drag geometry onto the ghost (LOCAL coords). */
  private previewGeometry(worldPoint: Point): void {
    const config = this.config;
    const ghostId = this.ghostId;
    const gesture = this.gesture;
    if (!config || ghostId === null || !gesture) return;

    switch (config.interaction.kind) {
      case 'viewport-box':
      case 'text-box': {
        const x = Math.min(this.startX, worldPoint.x);
        const y = Math.min(this.startY, worldPoint.y);
        // Clamp to MIN_SIZE — guarantees a visible shape even on pure
        // horizontal/vertical drags where one dimension would otherwise be 0.
        const width = Math.max(MIN_SIZE, Math.abs(worldPoint.x - this.startX));
        const height = Math.max(MIN_SIZE, Math.abs(worldPoint.y - this.startY));

        gesture.preview({
          kind: 'node',
          id: ghostId,
          patch: {
            transform: {
              x: x - this.parentOffset.x,
              y: y - this.parentOffset.y,
              width,
              height,
              rotation: 0,
            },
          },
        });
        return;
      }
      case 'linear-segment': {
        const geometry = canonicalLinearSegment(
          { x: this.startX, y: this.startY },
          worldPoint,
        );

        gesture.preview({
          kind: 'node',
          id: ghostId,
          patch: {
            transform: {
              ...geometry.transform,
              x: geometry.transform.x - this.parentOffset.x,
              y: geometry.transform.y - this.parentOffset.y,
            },
            points: {
              points: geometry.points,
            },
          },
        });
        return;
      }
      default: {
        const exhaustiveCheck: never = config.interaction;
        return exhaustiveCheck;
      }
    }
  }

  /**
   * Build the node the ghost is staged from, at WORLD coords. `stageGhost`
   * converts it to LOCAL; the first `previewGeometry` overrides its geometry.
   */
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

  /**
   * Snapshot the ghost into the real final node (reusing the ghost id so the
   * handoff carries no id churn). Drag-created text locks its box size.
   */
  private buildFinalNode(
    ghost: BaseNode,
    interaction: StandardDirectCreationInteraction,
  ): BaseNode {
    const node: BaseNode = { ...ghost, components: { ...ghost.components } };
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

  /**
   * The frame the drag started inside, when the guard rules allow this child
   * type there (e.g. slice must live at root). `null` = document root.
   */
  private resolveParent(node: BaseNode): string | null {
    const graph = this.context.state.getGraph();
    const candidateParentId = findFrameAtPoint(graph, this.startX, this.startY);
    const candidateParent = candidateParentId
      ? graph.getNode(candidateParentId)
      : null;
    return candidateParent &&
      canAcceptChildInGraph(graph, candidateParent, node)
      ? candidateParentId
      : null;
  }

  /** Offset a WORLD-space node to LOCAL coords under `parentId`. */
  private toLocalNode(node: BaseNode, parentId: string | null): BaseNode {
    if (!parentId) return node;
    const offset = getParentWorldOffset(
      this.context.state.getGraph(),
      parentId,
    );
    const t = node.components.transform;
    return {
      ...node,
      components: {
        ...node.components,
        transform: { ...t, x: t.x - offset.x, y: t.y - offset.y },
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
    const interactionId = this.interactionId;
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
    this.reset();
    await this.discreteCreate(localNode, parentId, false, {
      interactionId,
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
    const interactionId = this.interactionId;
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
    this.reset();
    await this.discreteCreate(localNode, parentId, false, {
      interactionId,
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
    const interactionId = this.interactionId;
    this.reset();
    await this.discreteCreate(localNode, parentId, true, {
      interactionId,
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
    const interactionId = options.interactionId ?? this.interactionId;
    const interactionGeneration = this.interactionGeneration;
    const state = this.context.state;
    const label = `Create ${localNode.type}`;
    devTrace('creation.discrete-commit-requested', () => ({
      interactionId,
      label,
      nodeId: localNode.id,
      type: localNode.type,
      parentId,
      transform: localNode.components.transform,
    }));
    await state.commit(label, () => {
      const graph = state.getGraph();
      devTrace('creation.discrete-finalize-entered', () => ({
        interactionId,
        nodeId: localNode.id,
        graph: devTraceObjectId(graph as object, 'graph'),
      }));
      graph.addNode(localNode, parentId ?? undefined, undefined, {
        preserveFractionalPosition: options.preserveFractionalPosition,
      });
      // Defensive cleanup for a degenerate (zero width/height) create; text is
      // legitimately content-driven so it's exempt.
      if (!textEditable && maybeCleanupNode(graph, localNode.id)) {
        devTrace('creation.discrete-cleaned-up', () => ({
          interactionId,
          nodeId: localNode.id,
        }));
        return;
      }
      maybeAbsorbAfterPlace(graph, localNode.id);
    });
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
    if (textEditable) {
      this.context.textEditing?.enterEditing(
        localNode.id,
        options.creationProperties,
      );
    }
  }

  private cancelCreation(): void {
    devTrace('creation.cancelled', () => ({
      interactionId: this.interactionId,
      ghostId: this.ghostId,
    }));
    this.gesture?.cancel();
    this.reset();
  }

  private toWorld(event: PointerEvent, canvas: HTMLCanvasElement): Point {
    const rect = canvas.getBoundingClientRect();
    const viewport = this.context.state.getViewport();
    return screenToWorld(
      event.clientX - rect.left,
      event.clientY - rect.top,
      viewport,
    );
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

    // Creation-tool entry is intentional only over the node's real bounds.
    // The shared grab resolver also has a small accessibility padding halo;
    // that halo must not turn an empty-canvas creation click into editing.
    const bounds = getNodeVisualBounds(graph, hitNodeId);
    if (
      worldPoint.x < bounds.x ||
      worldPoint.x > bounds.x + bounds.width ||
      worldPoint.y < bounds.y ||
      worldPoint.y > bounds.y + bounds.height
    ) {
      return null;
    }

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

  private reset(): void {
    if (this.interactionId !== null) {
      devTrace('creation.reset', () => ({
        interactionId: this.interactionId,
        type: this.config?.type ?? null,
        ghostId: this.ghostId,
        hadGesture: this.gesture !== null,
        hadOverlay: this.overlay !== null,
        pointerMoveCount: this.pointerMoveCount,
      }));
    }
    this.tracker.end();
    this.config = null;
    this.gesture = null;
    this.overlay = null;
    this.ghostId = null;
    this.authoredNodeId = null;
    this.authoredCreationPromise = null;
    this.authoredHistoryReceipt = null;
    this.authoredGestureReady = false;
    this.latestAuthoredPatch = null;
    this.parentFrameId = null;
    this.parentOffset = { x: 0, y: 0 };
    this.interactionId = null;
    this.pointerMoveCount = 0;
    this.creationPropertySession = null;
    this.existingTextEntry = null;
  }

  destroy(): void {
    // Mid-creation — the gesture owns and releases the staged projection.
    this.cancelCreation();
  }
}
