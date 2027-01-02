// packages/renderer/src/types.ts
import {
  resolveCreationPropertiesForType,
  type BaseNode,
  type CreationPropertiesFor,
  type NodeComponents,
  type NodeType,
  type OptionalComponentKey,
  type TextCreationProperties,
} from '@repo/engine/nodes';
import type { Point, ViewportState } from '@repo/engine/geometry';
import type { EditIntent } from '@repo/engine/operations';
import type {
  ComponentIndexReader,
  SceneGraphLike,
  SceneChangeSource,
  SceneGraphsByPage,
  CollectionKey,
  CollectionItem,
  SceneTarget,
} from '@repo/engine/scene';
import type { ProgramDefinition, Stroke } from '@repo/paint';
import type { RendererSceneSelection } from './selection/projectSceneSelection';

/**
 * The document's program definitions, as the renderer reads them: the
 * shaders program fills and program effects name by `programId`. The
 * product passes its document registry (`doc.programs`); a usage whose id
 * this answers nothing for draws nothing. `subscribe` reports the ids each
 * committed change touched, so the users of a definition that arrives or
 * changes can be re-encoded.
 */
export interface ProgramDefinitionLookup {
  get(id: string): ProgramDefinition | undefined;
  subscribe(listener: (changedIds: readonly string[]) => void): () => void;
}

/**
 * Every program definition of the open document, for the channel that keeps
 * render-core's program table in step with it (`programPushChannel`). The
 * product passes its document registry (`doc.programs`).
 */
export interface ProgramDefinitionSource {
  /** Every valid definition, ordered by id. */
  list(): readonly ProgramDefinition[];
  subscribe(listener: (changedIds: readonly string[]) => void): () => void;
}

type StickyCreationPropertySources = {
  [
    Type in NodeType as CreationPropertiesFor<Type> extends null ? never : Type
  ]: () => CreationPropertiesFor<Type>;
};

/**
 * Build the generic renderer-facing creation-property lookup from optional
 * product-owned sticky sources, falling back to engine-configured baselines.
 */
export function createCreationPropertiesResolver(
  sources: Partial<StickyCreationPropertySources> = {},
): <Type extends NodeType>(type: Type) => CreationPropertiesFor<Type> {
  return <Type extends NodeType>(type: Type) => {
    const source = sources[type as keyof StickyCreationPropertySources] as
      (() => CreationPropertiesFor<Type>) | undefined;
    return source?.() ?? resolveCreationPropertiesForType(type, undefined);
  };
}

export type InteractionMode =
  'select' | 'draw' | 'pan' | 'hand' | 'eyedropper' | 'pathEdit';

export interface EditingState {
  nodeId: string | null;
  cursorPos: number;
  selectionStart: number | null;
  selectionEnd: number | null;
}

export type TextEditingEntrySelection = {
  readonly kind: 'screen-point';
  readonly x: number;
  readonly y: number;
};

/**
 * Renderer-owned structural view of the local canvas-background preference.
 * The web host stores it per user and projects it through `getTheme()` plus the
 * local gesture-preview slot.
 */
export interface CanvasBackgroundState {
  pattern: 'dots' | 'plain';
  color: string;
}

/** Completion and freshness of one host-owned selection gesture. */
export interface SelectionInteractionCompletion {
  (committed: boolean): void;
  isCurrent?(): boolean;
}

/** A new camera, or a step computed from the exact current one. */
export type ViewportUpdate =
  Partial<ViewportState> | ((camera: ViewportState) => Partial<ViewportState>);

/**
 * `zooming`: one step of a scale that is still changing (a pinch, a wheel zoom).
 * Such a camera is shown exactly as given; it goes onto device pixels once the
 * steps stop.
 */
export type ViewportMotion = 'zooming';

export interface CanvasStateProvider {
  /** Current host permission; read-only navigation and remote updates remain available. */
  isEditable(): boolean;
  /** Editor command ownership; pointer events remain local to the canvas. */
  acceptsCommands?(): boolean;
  /** Capture a document/page operation owner before async input. Null rejects new input from a retired view. */
  captureOperationState?(options?: {
    readonly snapshotSelection?: boolean;
  }): CanvasStateProvider | null;
  /** Admit an independent UI command behind earlier canonical document work. Domain commits remain direct. */
  submitCommand?<T>(command: () => T | Promise<T>): Promise<T>;
  // Scene reads
  getScene(): {
    nodes: ReadonlyMap<string, BaseNode>;
    rootIds: readonly string[];
  };
  getGraph(): SceneGraphLike;

  // Selection reads
  getSelection(): RendererSceneSelection;
  getComponentIndex(): ComponentIndexReader;
  /**
   * The open document's program definitions. Omitted (or `null`) by a host
   * without any: every program usage then draws nothing.
   */
  getProgramDefinitions?():
    (ProgramDefinitionLookup & ProgramDefinitionSource) | null;

  // Other reads
  /** The camera as shown: everything on screen is placed and hit-tested by it. */
  getViewport(): ViewportState;
  /** Session-local Pen/Pencil preferences. Only a live draft subscribes. */
  readonly drawingStroke?: {
    get(tool: 'pen' | 'pencil'): Stroke;
    subscribe(tool: 'pen' | 'pencil', listener: () => void): () => void;
  };
  getActiveTool(): { activeTool: string; activeSubTool: string };
  getCreationProperties<Type extends NodeType>(
    type: Type,
  ): CreationPropertiesFor<Type>;
  /**
   * The selection did not change, but its members may have been edited:
   * creation defaults follow them as they followed the action that selected
   * them. The host decides whether anything it captured from moved.
   */
  followCreationProperties?(): void;
  /**
   * A duplicate gesture (Alt-drag) landed these copies of these originals.
   * The host may remember them, e.g. so a repeated duplicate continues the
   * same offset. Called once per committed duplicate, after the write.
   */
  rememberDuplicate?(
    pairs: readonly { readonly sourceId: string; readonly copyId: string }[],
  ): void;
  /** Optional host capability for persisting post-transform creation defaults. */
  createCreationPropertyCapture?():
    ((targets: readonly SceneTarget[]) => void) | null;
  getTheme(): {
    theme: 'light' | 'dark';
    /** Dot-grid color, 0xRRGGBB (the background pass is opaque). */
    dotColor: number;
    /** Canvas background fill, 0xRRGGBB. */
    background: number;
    /** Selection accent, 0xRRGGBBAA straight: the chrome-wire format (carries alpha). */
    selectionColor: number;
    backgroundPattern: 'dots' | 'plain';
    canvasColor: string;
  };
  getEditingPathId(): string | null;
  // Page reads
  getPages(): readonly { id: string; name: string }[];
  getActivePageId(): string;

  getLocks(): {
    isEscapeLocked(nodeId: string, frameId: string): boolean;
    isEnterLocked(nodeId: string, frameId: string): boolean;
  };

  // Scene mutations
  addNode(node: BaseNode, parentId?: string | null, index?: number): void;
  removeNode(nodeId: string): void;
  moveNode(nodeId: string, newParentId: string | null, index?: number): void;
  reorderChildren(parentId: string, newOrder: readonly string[]): void;
  updateNode(nodeId: string, partial: Partial<Pick<BaseNode, 'name'>>): void;
  updateComponent<K extends keyof NodeComponents>(
    nodeId: string,
    key: K,
    partial: Partial<NonNullable<NodeComponents[K]>>,
  ): void;

  /**
   * Patch a single item in an array-backed component (`fills`/`strokes`/
   * `effects`), addressed by its `referenceId`, never by position, which
   * names a neighbour once a peer inserts or removes a sibling. Preserves
   * CRDT semantics: only the touched fields are mutated, concurrent peer
   * edits to other items or other fields merge cleanly.
   *
   * `updateComponent(nodeId, 'fills'|'strokes'|'effects', ...)` is a NO-OP
   * in the Yjs-backed SceneGraph: callers must use these collection
   * methods instead.
   */
  updateCollectionItem<K extends CollectionKey>(
    nodeId: string,
    collection: K,
    itemId: string,
    partial: Partial<CollectionItem<K>>,
  ): void;
  insertCollectionItem<K extends CollectionKey>(
    nodeId: string,
    collection: K,
    item: CollectionItem<K>,
    index?: number,
  ): void;
  removeCollectionItem<K extends CollectionKey>(
    nodeId: string,
    collection: K,
    itemId: string,
  ): void;

  /**
   * Run `fn` as a single labeled write batch. All mutations inside appear as
   * one entry in the undo stack with the given label. Used by gestures on
   * pointerup to commit the accumulated drag/resize state atomically.
   */
  commit(
    label: string,
    fn: (
      scene: SceneGraphLike,
      scenes: SceneGraphsByPage,
    ) => void | Promise<void>,
  ): Promise<void>;

  /** Commit one action and return an opaque receipt for its exact undo item. */
  commitWithHistoryReceipt(
    label: string,
    fn: (
      scene: SceneGraphLike,
      scenes: SceneGraphsByPage,
    ) => void | Promise<void>,
  ): Promise<CanvasHistoryReceipt>;

  /**
   * Settle, inside the running `commit`, the bindings drawn through nodes a
   * removal there rewrote to change what a slot renders (the removal's
   * `sourceChangedNodes`). `scenes` is the commit's own scene capability.
   * Optional: a host without Token bindings has nothing to settle.
   */
  settleRemovedComponentSources?(
    scenes: SceneGraphsByPage,
    nodes: readonly { readonly pageId: string; readonly nodeId: string }[],
  ): void;

  /** Commit exact semantic edits as one undoable workspace action. */
  commitEditIntents(
    label: string,
    intents: readonly EditIntent[],
  ): Promise<void>;

  /**
   * Run `fn` as an ephemeral (non-undoable) write batch. Used by gestures
   * during pointermove to mutate the scene graph every frame without
   * polluting history. The gesture pairs this with a single `commit(label, …)`
   * on pointerup (revert-then-reapply) so the whole gesture lands as one
   * undo entry.
   */
  commitEphemeral(fn: () => void): void;

  /** Gate background geometry persistence without disabling explicit user edits. */
  canCommitDerivedGeometry?(): boolean;
  /** Projection readiness is independent of document edit permission. */
  canProjectDerivedGeometry?(): boolean;
  /**
   * Capture exact local authorship now; retain only this revocable permission.
   * `source` is the document-classified source of one causal batch, handed
   * back to the document that classified it.
   */
  getGeometryPublicationPermit?(
    source: SceneChangeSource,
  ): (() => boolean) | null;

  // Selection mutations
  /** Host-owned completion of one accepted selection gesture, not a document write. */
  beginSelectionInteraction?(): SelectionInteractionCompletion;
  select(
    targets: readonly SceneTarget[],
    presentation?: 'preview' | 'settled',
  ): void;
  deselect(target: SceneTarget, presentation?: 'preview' | 'settled'): void;
  toggleSelect(target: SceneTarget, presentation?: 'preview' | 'settled'): void;
  clearSelection(presentation?: 'preview' | 'settled'): void;
  setHovered(target: SceneTarget | null): void;
  setDropTargetFrame(id: string | null): void;

  // Other mutations
  /**
   * Move the camera. `getViewport` answers the camera as shown, on whole device
   * pixels at rest; a step relative to the current position therefore passes a
   * function, which is given the exact camera and loses nothing to rounding.
   */
  setViewport(update: ViewportUpdate, motion?: ViewportMotion): void;
  /** A change of display density is not a request to stop an animation. */
  refreshViewportDensity?(): void;
  setActiveTool(tool: string): void;
  setActiveSubTool(tool: string, subTool: string): void;
  setCursor(cursor: string | null): void;
  // Page mutations
  setActivePage(pageId: string): void;

  setLock(nodeId: string, frameId: string, kind: 'escape' | 'enter'): void;
  clearLock(nodeId: string): void;
  tryReleaseLock(nodeId: string, pointerWorld?: Point): void;
  tryReleaseLocks(nodeIds: readonly string[], pointerWorld?: Point): void;
  setEditingPathId(id: string | null): void;

  // Component operations
  createComponentFromSelection(): void | Promise<unknown>;
  createInstance(
    componentSetId: string,
    position: { x: number; y: number },
    variantId?: string,
    /** Name already reserved by the current synchronous insertion batch. */
    reservedName?: string,
  ): string | null;
  removeComponent<K extends OptionalComponentKey>(nodeId: string, key: K): void;

  // Auto-layout
  toggleAutoLayoutOnSelection(): void;

  /**
   * Arrow-key nudge of the current selection: pixels for free layers, one
   * flow position for auto layout children. The product owns the distances
   * and the policy; the renderer only reports which arrow and whether Shift
   * asked for the big step.
   */
  nudgeSelection(
    direction: 'left' | 'right' | 'up' | 'down',
    step: 'nudge' | 'big-nudge',
  ): void | Promise<unknown>;

  // Editing
  getEditingState(): EditingState;
  enterEditing(
    nodeId: string,
    initialTextCreationProperties?: TextCreationProperties,
    entrySelection?: TextEditingEntrySelection,
  ): void;
  exitEditing(): void;
  updateEditingCursor(
    cursorPos: number,
    selectionStart: number | null,
    selectionEnd: number | null,
  ): void;

  // Observation
  subscribe(listener: () => void): () => void;

  // Tokens
  getTokenStore?(): {
    getVersion(): number;
    /**
     * Subscribe to any token-store mutation. Used by the render-on-demand
     * loop to wake on token edits (mode switch, token value change): the
     * DirtyTracker only POLLS the store version, so without a push the canvas
     * would stay asleep through a token change. Optional so test mocks can
     * omit it; the engine guards on its presence.
     */
    subscribe?(cb: () => void): () => void;
  } | null;
}

/** Document-owned capability for one exact, currently applied history item. */
export interface CanvasHistoryReceipt {
  amend(amendment: {
    readonly apply: () => void;
    readonly revert: () => void;
  }): void;
}

export interface DirtyFlags {
  readonly isEmpty: boolean;
  readonly nodes: Set<string>;
  /**
   * Per-node precise component changes for the dirty ids, drained from the
   * touched rows in the engine's `getRecentNodeChanges()` snapshot. Semantics:
   *   - `nodeTouches.get(id)` present + non-empty → EXACTLY these components
   *     changed (incremental edit): consumers can skip work for untouched
   *     phases (e.g. a `{'transform'}`-only move skips geometry re-tessellation).
   *   - An overlay change that only overrides components says so the same way
   *     (`LocalSceneChange.touched`), for the effective node.
   *   - ABSENT for a dirty id → FULL update (the node was structurally added /
   *     recreated, or the change is a synthetic dirty that bypasses the graph,
   *     e.g. a viewport-scale-dependent or editing-driven id).
   * Never populated for the `'__all__'` sentinel: `__all__` is always a full
   * resync.
   */
  readonly nodeTouches: Map<string, Set<keyof NodeComponents>>;
  /**
   * True only if every transform write in this flush was x/y. Like nodeTouches,
   * this owned per-flush map is mutable: derived geometry must revoke a prior
   * position witness when it adds size/basis fields later in the systems pass.
   */
  readonly transformPositionOnly?: Map<string, boolean>;
  /** Full placement updates caused solely by reordering existing siblings. */
  readonly siblingOrderOnlyNodes?: Set<string>;
  /**
   * Dirty ids whose only change this flush was a LocalScene overlay (a
   * gesture or edit preview): the committed node did not change. Consumers of
   * the effective scene treat them like any dirty id; a consumer that reads
   * only the committed scene has nothing to redo for them.
   */
  readonly overlayOnlyNodes?: ReadonlySet<string>;
  /** Physical paragraphs requiring remeasurement after font registration. Their
   * authored wire records are current unless a geometry stage writes a patch. */
  readonly fontOnlyNodes?: Set<string>;
  /** Ids that changed this flush but belong to a staged landing: accounted
   * for, and deliberately kept from the systems (`core/arrivalStaging`). */
  readonly stagedNodes?: ReadonlySet<string>;
  /** Deleted while a landing still owned the node. It may never have entered the geometry index. */
  readonly removedLandingNodes?: ReadonlySet<string>;
  /** Parents gaining visible Flex children this frame, even when the graph did not change. */
  readonly revealedFlexParents?: ReadonlySet<string>;
  readonly viewport: boolean;
  readonly selection: boolean;
  readonly background: boolean;
  readonly cursor: boolean;
  readonly editing: boolean;
  readonly tokens: boolean;
  readonly presence: boolean;
}
