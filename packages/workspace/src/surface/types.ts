/**
 * WorkspaceSurface contract — what apps/web (host) exposes to plugins (@repo/ai
 * and others). Pure types, no runtime. Zero AI vocabulary.
 *
 * The surface has six fields:
 *   - events     : AsyncIterable streams of workspace deltas
 *   - reads      : current state snapshots
 *   - awareness  : keyed per-user presence (generic, not preview-specific)
 *   - actions    : typed mutation methods (single source of truth for ops)
 *   - controls   : session-state mutators (per-user, non-collaborative)
 *   - transact   : labeled undo grouping
 *   plus a lifecycle `signal` that fires when the workspace exits.
 */
import type { BaseNode, NodeId } from '@repo/engine/nodes';
import type { Bounds, FitBoundsOptions, ViewportState } from '@repo/engine/geometry';
import type {
  Operation,
  OperationResult,
  InsertNodeInput,
  InsertNodeAtPointInput,
  CreatePresetFrameInput,
  MoveNodeInput,
  WrapInContainerInput,
  UnwrapContainerInput,
  ApplyAutoLayoutInput,
  RemoveAutoLayoutInput,
  ToggleAutoLayoutInput,
  NodeLockInput,
  CreateComponentInput,
  CreateInstanceInput,
  ApplyVariableInput,
  ClearBindingInput,
  ConvertNodeTypeInput,
  RemoveNodeInput,
  ReorderChildrenInput,
  UpdateComponentInput,
  UpdateNodeInput,
  InsertCollectionItemInput,
  UpdateCollectionItemInput,
  RemoveCollectionItemInput,
  ReplaceCollectionItemsInput,
  SetTextContentInput,
  MoveSelectionInput,
  RenameSelectionInput,
  AlignSelectionInput,
  DistributeSelectionInput,
  DuplicateNodesInput,
  ApplyTextMarkInput,
  ApplyParagraphAttrInput,
  ApplyListKindInput,
  WrapVariantInComponentSetInput,
  SetInstancePropertyInput,
  AddComponentPropertyInput,
  EditComponentPropertyInput,
  DeleteComponentPropertyInput,
  SetComponentPropertyRefInput,
  CreateVariableSetInput,
  SetVariableInput,
  RemoveVariableInput,
  RenameVariableInput,
  CreateVariableCollectionInput,
  AddVariableModeInput,
  SetActiveVariableModeInput,
} from '../operations';
import type { UserId } from '@repo/workspace';
import type { VariableId } from '@repo/engine/variables';

// ── Subscriptions ───────────────────────────────────────────────
export interface SubscriptionOptions { signal?: AbortSignal }

export interface NodeFilter {
  type?: BaseNode['type'] | BaseNode['type'][];
  hasComponent?: keyof BaseNode['components'] | (keyof BaseNode['components'])[];
  custom?: (node: BaseNode) => boolean;
}

// ── Event shapes ────────────────────────────────────────────────
export interface NodeAddedEvent { kind: 'nodeAdded'; nodeId: NodeId; node: BaseNode }
export interface NodeChangedEvent { kind: 'nodeChanged'; nodeId: NodeId; changedKeys: readonly string[] }
export interface NodeRemovedEvent { kind: 'nodeRemoved'; nodeId: NodeId }
export interface SelectionChangedEvent { kind: 'selectionChanged'; selectedIds: readonly NodeId[]; hoveredId: NodeId | null }
export interface ViewportChangedEvent { kind: 'viewportChanged'; viewport: { x: number; y: number; scale: number } }
export interface ToolChangedEvent { kind: 'toolChanged'; tool: { activeTool: string; activeSubTool: string | null } }
export interface PageChangedEvent { kind: 'pageChanged'; activePageId: string }
export interface VariableChangedEvent { kind: 'variableChanged'; setId: string; path: string; changeType: 'added' | 'changed' | 'removed' }
export interface RemoteAwarenessEvent { kind: 'awareness'; userId: UserId; key: string; value: unknown }

export interface WorkspaceEvents {
  nodeAdded(filter?: NodeFilter, opts?: SubscriptionOptions): AsyncIterable<NodeAddedEvent>;
  nodeChanged(filter?: NodeFilter, opts?: SubscriptionOptions): AsyncIterable<NodeChangedEvent>;
  nodeRemoved(filter?: NodeFilter, opts?: SubscriptionOptions): AsyncIterable<NodeRemovedEvent>;
  selectionChanged(opts?: SubscriptionOptions): AsyncIterable<SelectionChangedEvent>;
  viewportChanged(opts?: SubscriptionOptions): AsyncIterable<ViewportChangedEvent>;
  toolChanged(opts?: SubscriptionOptions): AsyncIterable<ToolChangedEvent>;
  pageChanged(opts?: SubscriptionOptions): AsyncIterable<PageChangedEvent>;
  variableChanged(opts?: SubscriptionOptions): AsyncIterable<VariableChangedEvent>;
  awareness(keyPattern: string, opts?: SubscriptionOptions): AsyncIterable<RemoteAwarenessEvent>;
}

// ── Read shapes (current state snapshots) ───────────────────────
export interface SceneSnapshot {
  nodes: ReadonlyMap<NodeId, BaseNode>;
  rootIds: readonly NodeId[];
}
export interface VariableView { variableId: VariableId; setId: string; path: string; name: string; type: string; value: unknown }
export interface ModeView { id: string; collectionId: string; name: string }
export interface PageMeta { id: string; name: string }
export interface WorkspaceMeta { workspaceId: string; workspaceName: string; baseFontSize: number }

// NOTE: getActiveTool() returns an anonymous shape rather than a named
// ToolState — tool is an editor UI concept, not a workspace concept. apps/web
// keeps its own named ToolState type next to the tool store; it satisfies the
// anonymous shape structurally.

export interface WorkspaceReads {
  snapshot(): Promise<SceneSnapshot>;
  getNode(id: NodeId): Promise<BaseNode | null>;
  getSiblings(id: NodeId): Promise<BaseNode[]>;
  getDescendants(id: NodeId): Promise<BaseNode[]>;
  getAncestors(id: NodeId): Promise<BaseNode[]>;
  /**
   * World-space RENDERED bounds of a node: the node's world position (ancestor
   * transforms accumulated) with the RENDERED width/height. For
   * `autoResize: 'fixed'` text whose content overflows its fixed box,
   * width/height report the measured content extent (which the transform —
   * pinned to the fixed box — can't reveal). For every other node, and when no
   * renderer is mounted, this falls back to the world bounds of the transform
   * box. Read-only — never writes back to the graph. Returns `null` when the
   * node doesn't exist.
   */
  getRenderedBounds(id: NodeId): Promise<Bounds | null>;
  getVariables(setId?: string): Promise<VariableView[]>;
  getVariable(setId: string, path: string): Promise<VariableView | null>;
  getModes(): Promise<ModeView[]>;
  getActiveModes(): Promise<Record<string, string>>;
  getSelection(): Promise<NodeId[]>;
  getHovered(): Promise<NodeId | null>;
  getViewport(): Promise<ViewportState>;
  getActiveTool(): Promise<{ activeTool: string; activeSubTool: string | null }>;
  getActivePage(): Promise<string>;
  getPages(): Promise<PageMeta[]>;
  getTheme(): Promise<'light' | 'dark'>;
  getWorkspaceMeta(): Promise<WorkspaceMeta>;
}

/** Metadata for one saved sample — a top-level frame-clone on the hidden samples page. */
export interface SavedSampleMeta {
  /** The clone root's node id on the samples page. */
  id: string;
  /** Display name (the original frame's name at save time). */
  name: string;
}

/**
 * Save / list / delete / replay-instantiate design samples. Backed by a hidden
 * `__samples__` page in the doc (lossless `deepCloneSubtree`, persists via Yjs).
 */
export interface WorkspaceSavedSamples {
  /** Clone the selected subtree onto the samples page. Returns its meta, or
   *  null if `selectedId` doesn't exist on the active page. */
  save(selectedId: string): Promise<SavedSampleMeta | null>;
  /** List saved samples (the samples page's top-level frames). */
  list(): Promise<SavedSampleMeta[]>;
  /** Remove a saved sample (recursive). */
  delete(id: string): Promise<void>;
  /** Clone a saved sample onto the ACTIVE page at its original position.
   *  Returns the new active-page root id, or null if the sample is missing. */
  instantiate(id: string): Promise<string | null>;
}

// ── Awareness (keyed presence, generic) ─────────────────────────
export interface WorkspaceAwareness {
  set<T>(key: string, value: T | null): void;
  setLocal<T>(key: string, value: T | null): void;
  read(): Map<UserId, Record<string, unknown>>;
}

// ── Mutations (canonical typed surface) ─────────────────────────
// `OperationResult<T>` lives in `@repo/workspace/operations` alongside
// the `Operation` union and `*Input` shapes — see the import at the top.

export interface WorkspaceActions {
  insertNode(input: InsertNodeInput): Promise<OperationResult<{ nodeId: NodeId }>>;
  insertNodeAtPoint(input: InsertNodeAtPointInput): Promise<OperationResult<{ nodeId: NodeId }>>;
  createPresetFrame(input: CreatePresetFrameInput): Promise<OperationResult<{ frameId: NodeId }>>;
  moveNode(input: MoveNodeInput): Promise<OperationResult>;
  wrapInContainer(input: WrapInContainerInput): Promise<OperationResult<{ containerId: NodeId }>>;
  applyAutoLayout(input: ApplyAutoLayoutInput): Promise<OperationResult<{ frameIds: NodeId[] }>>;
  removeAutoLayout(input: RemoveAutoLayoutInput): Promise<OperationResult<{ frameIds: NodeId[] }>>;
  toggleAutoLayout(input: ToggleAutoLayoutInput): Promise<OperationResult<{ frameIds: NodeId[] }>>;
  setEscapeLock(input: NodeLockInput): Promise<OperationResult>;
  setEnterLock(input: NodeLockInput): Promise<OperationResult>;
  clearLocks(input: { nodeId: NodeId }): Promise<OperationResult>;
  createComponent(input: CreateComponentInput): Promise<OperationResult<{ setId: NodeId; variantIds: NodeId[] }>>;
  addVariant(input: { setId: NodeId }): Promise<OperationResult<{ variantId: NodeId }>>;
  createInstance(input: CreateInstanceInput): Promise<OperationResult<{ instanceId: NodeId }>>;
  detachInstance(input: { instanceId: NodeId }): Promise<OperationResult>;
  setInstanceProperty(input: SetInstancePropertyInput): Promise<OperationResult>;
  addComponentProperty(input: AddComponentPropertyInput): Promise<OperationResult<{ defId: string }>>;
  editComponentProperty(input: EditComponentPropertyInput): Promise<OperationResult>;
  deleteComponentProperty(input: DeleteComponentPropertyInput): Promise<OperationResult>;
  setComponentPropertyRef(input: SetComponentPropertyRefInput): Promise<OperationResult>;
  applyVariable(input: ApplyVariableInput): Promise<OperationResult>;
  clearVariableBinding(input: ClearBindingInput): Promise<OperationResult>;
  unwrapContainer(input: UnwrapContainerInput): Promise<OperationResult<{ childIds: NodeId[] }>>;
  convertNodeType(input: ConvertNodeTypeInput): Promise<OperationResult>;
  removeNode(input: RemoveNodeInput): Promise<OperationResult>;
  reorderChildren(input: ReorderChildrenInput): Promise<OperationResult>;
  updateComponent(input: UpdateComponentInput): Promise<OperationResult>;
  updateNode(input: UpdateNodeInput): Promise<OperationResult>;
  insertCollectionItem(input: InsertCollectionItemInput): Promise<OperationResult>;
  updateCollectionItem(input: UpdateCollectionItemInput): Promise<OperationResult>;
  removeCollectionItem(input: RemoveCollectionItemInput): Promise<OperationResult>;
  replaceCollectionItems(input: ReplaceCollectionItemsInput): Promise<OperationResult>;
  setTextContent(input: SetTextContentInput): Promise<OperationResult>;
  moveSelection(input: MoveSelectionInput): Promise<OperationResult>;
  renameSelection(input: RenameSelectionInput): Promise<OperationResult>;
  alignSelection(input: AlignSelectionInput): Promise<OperationResult>;
  distributeSelection(input: DistributeSelectionInput): Promise<OperationResult>;
  duplicateNodes(input: DuplicateNodesInput): Promise<OperationResult<{ rootIds: string[] }>>;
  applyTextMark(input: ApplyTextMarkInput): Promise<OperationResult>;
  applyParagraphAttr(input: ApplyParagraphAttrInput): Promise<OperationResult>;
  applyListKind(input: ApplyListKindInput): Promise<OperationResult>;
  wrapVariantInComponentSet(input: WrapVariantInComponentSetInput): Promise<OperationResult<{ setId: NodeId }>>;
  createVariableSet(input: CreateVariableSetInput): Promise<OperationResult>;
  setVariable(input: SetVariableInput): Promise<OperationResult>;
  removeVariable(input: RemoveVariableInput): Promise<OperationResult>;
  renameVariable(input: RenameVariableInput): Promise<OperationResult>;
  createVariableCollection(input: CreateVariableCollectionInput): Promise<OperationResult>;
  addVariableMode(input: AddVariableModeInput): Promise<OperationResult>;
  setActiveVariableMode(input: SetActiveVariableModeInput): Promise<OperationResult>;
  dispatch(op: Operation): Promise<OperationResult>;
}

// ── Controls (session-state mutators, per-user, non-collaborative) ─
export interface FocusBoundsOptions extends FitBoundsOptions {
  /** Animation duration in milliseconds; default 200. */
  durationMs?: number;
}

export interface SnapshotOptions {
  /** Extract resolution multiplier; default 1 (a critique needs no DPR). */
  resolution?: number;
  format?: 'png' | 'jpg' | 'webp';
  /** 0–1 for lossy formats. */
  quality?: number;
}

export interface WorkspaceControls {
  /**
   * Animate the local viewport to fit `bounds` (world space) inside the
   * canvas, centered. Cancels any in-flight animation and is itself
   * cancelled by direct viewport gestures (pan, scroll-zoom, setViewport).
   * Session-state — not persisted, not collaborative.
   */
  focusBounds(bounds: Bounds, options?: FocusBoundsOptions): void;
  /**
   * Capture a node's rendered subtree (e.g. a screen frame) as an image data
   * URL via the renderer. Resolves `null` when no renderer is mounted (headless)
   * or the node isn't rendered on the active page. OPTIONAL — surfaces without a
   * live renderer (test stubs) omit it; callers degrade gracefully. Used by AI
   * vision features.
   */
  snapshot?(nodeId: string, options?: SnapshotOptions): Promise<string | null>;
  /**
   * Force-load and wait for every font the active page's text uses to be baked
   * into the renderer's MSDF atlas, so text paints its REAL font immediately
   * instead of racing the async load/bake (which can flash blank or fall back).
   * Resolves when all used fonts are ready OR `timeoutMs` elapses (whichever
   * first) — callers proceed regardless so a stuck/unavailable font never hangs
   * the flow. OPTIONAL — headless/test surfaces omit it. Used by the AI replay
   * to prewarm fonts during the phase-1 pulse before revealing text.
   */
  awaitFontsReady?(options?: { timeoutMs?: number; signal?: AbortSignal }): Promise<void>;
  /**
   * Report whether a generation is in progress (an agent run or a sample
   * replay), so the host can show its generation indicator for the WHOLE run —
   * from the first call with `true` until the matching `false`. Session-state,
   * per-user. OPTIONAL — headless/test surfaces omit it; callers invoke it
   * defensively (`controls.setGenerating?.(true)`).
   */
  setGenerating?(on: boolean): void;
}

// ── The full surface ─────────────────────────────────────────────
export interface WorkspaceSurface {
  events: WorkspaceEvents;
  reads: WorkspaceReads;
  awareness: WorkspaceAwareness;
  actions: WorkspaceActions;
  controls: WorkspaceControls;
  savedSamples: WorkspaceSavedSamples;
  transact<T>(label: string, fn: (actions: WorkspaceActions) => Promise<T>): Promise<T>;
  /**
   * Run an async write that should NOT appear in the undo stack — the
   * untracked counterpart of `transact`. Used for transient scaffolding
   * (e.g. offscreen thumbnail-capture clones) that mutates the scene but must
   * never pollute the user's history.
   *
   * CONSTRAINT: must NOT overlap an in-flight `transact` — they share the
   * document origin, so a tracked write landing during an open ephemeral
   * window would be silently dropped from undo history. Intended for
   * self-contained transient work that doesn't run concurrently with
   * user-driven actions.
   */
  ephemeral<T>(fn: (actions: WorkspaceActions) => Promise<T>): Promise<T>;
  signal: AbortSignal;
}
