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
import type { Bounds } from '@repo/engine/geometry';
import type { UserId } from '@repo/workspace';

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
export interface VariableView { setId: string; path: string; name: string; type: string; value: unknown }
export interface ModeView { id: string; collectionId: string; name: string }
export interface ViewportState { x: number; y: number; scale: number }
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

// ── Awareness (keyed presence, generic) ─────────────────────────
export interface WorkspaceAwareness {
  set<T>(key: string, value: T | null): void;
  setLocal<T>(key: string, value: T | null): void;
  read(): Map<UserId, Record<string, unknown>>;
}

// ── Mutations (canonical typed surface) ─────────────────────────
export interface OperationResult<T = unknown> {
  ok: boolean;
  data?: T;
  error?: { code: string; message: string };
}

export interface InsertNodeInput {
  parentId: string | null;
  node: Partial<BaseNode> & { type: BaseNode['type'] };
  index?: number;
}
export interface InsertNodeAtPointInput {
  worldX: number;
  worldY: number;
  node: Partial<BaseNode> & { type: BaseNode['type'] };
}
export interface CreatePresetFrameInput {
  preset: { name: string; width: number; height: number };
  position: { x: number; y: number };
}
export interface MoveNodeInput { nodeId: NodeId; newParentId: string | null; index?: number }
export interface WrapInContainerInput { nodeIds: readonly NodeId[]; type?: 'frame' | 'section' }
export interface ApplyAutoLayoutInput { nodeIds: readonly NodeId[]; config?: Record<string, unknown> }
export interface RemoveAutoLayoutInput { nodeIds: readonly NodeId[] }
export interface ToggleAutoLayoutInput { nodeIds: readonly NodeId[]; config?: Record<string, unknown> }
export interface CreateComponentInput { nodeIds: readonly NodeId[] }
export interface CreateInstanceInput { componentSetId: NodeId; position: { x: number; y: number }; variantId?: NodeId }
export interface ApplyVariableInput {
  nodeId: NodeId; variablePath: string; variableSetId: string;
  target?: { kind: string; field?: string };
}
export interface ClearBindingInput { nodeId: NodeId; target: { kind: string; field?: string } }
export interface ConvertNodeTypeInput {
  readonly nodeIds: readonly NodeId[];
  readonly targetType: BaseNode['type'];
}
export interface UnwrapContainerInput {
  readonly nodeIds: readonly NodeId[];
}
/** Shared by `setEscapeLock` / `setEnterLock` — the locked node and the frame
 *  parent that holds the lock. */
export interface NodeLockInput { nodeId: NodeId; parentId: NodeId }

export type Operation =
  | { kind: 'insertNode'; input: InsertNodeInput }
  | { kind: 'insertNodeAtPoint'; input: InsertNodeAtPointInput }
  | { kind: 'createPresetFrame'; input: CreatePresetFrameInput }
  | { kind: 'moveNode'; input: MoveNodeInput }
  | { kind: 'wrapInContainer'; input: WrapInContainerInput }
  | { kind: 'unwrapContainer'; input: UnwrapContainerInput }
  | { kind: 'applyAutoLayout'; input: ApplyAutoLayoutInput }
  | { kind: 'removeAutoLayout'; input: RemoveAutoLayoutInput }
  | { kind: 'toggleAutoLayout'; input: ToggleAutoLayoutInput }
  | { kind: 'setEscapeLock'; input: NodeLockInput }
  | { kind: 'setEnterLock'; input: NodeLockInput }
  | { kind: 'clearLocks'; input: { nodeId: NodeId } }
  | { kind: 'createComponent'; input: CreateComponentInput }
  | { kind: 'addVariant'; input: { setId: NodeId } }
  | { kind: 'createInstance'; input: CreateInstanceInput }
  | { kind: 'detachInstance'; input: { instanceId: NodeId } }
  | { kind: 'applyVariable'; input: ApplyVariableInput }
  | { kind: 'clearVariableBinding'; input: ClearBindingInput }
  | { kind: 'convertNodeType'; input: ConvertNodeTypeInput };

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
  applyVariable(input: ApplyVariableInput): Promise<OperationResult>;
  clearVariableBinding(input: ClearBindingInput): Promise<OperationResult>;
  unwrapContainer(input: UnwrapContainerInput): Promise<OperationResult<{ childIds: NodeId[] }>>;
  convertNodeType(input: ConvertNodeTypeInput): Promise<OperationResult>;
  dispatch(op: Operation): Promise<OperationResult>;
}

// ── Controls (session-state mutators, per-user, non-collaborative) ─
export interface FocusBoundsOptions {
  /** Fraction of canvas the bounds should occupy. Default 0.8. */
  fillRatio?: number;
  /** Maximum scale; default 2. */
  maxScale?: number;
  /** Minimum scale; default 0.05. */
  minScale?: number;
  /** Animation duration in milliseconds; default 200. */
  durationMs?: number;
}

export interface WorkspaceControls {
  /**
   * Animate the local viewport to fit `bounds` (world space) inside the
   * canvas, centered. Cancels any in-flight animation and is itself
   * cancelled by direct viewport gestures (pan, scroll-zoom, setViewport).
   * Session-state — not persisted, not collaborative.
   */
  focusBounds(bounds: Bounds, options?: FocusBoundsOptions): void;
}

// ── The full surface ─────────────────────────────────────────────
export interface WorkspaceSurface {
  events: WorkspaceEvents;
  reads: WorkspaceReads;
  awareness: WorkspaceAwareness;
  actions: WorkspaceActions;
  controls: WorkspaceControls;
  transact<T>(label: string, fn: (actions: WorkspaceActions) => Promise<T>): Promise<T>;
  signal: AbortSignal;
}
