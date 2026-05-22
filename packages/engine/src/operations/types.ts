/**
 * Scene-mutation operation specifications.
 *
 * The `Operation` discriminated union and its per-kind `*Input` shapes describe
 * what can be done to a scene. They are engine-level concepts — usable by any
 * consumer that needs to spec or interpret a scene mutation (bridge contracts,
 * preview interpreters, command-bus dispatchers, …) without coupling to a
 * specific framework or runtime.
 */
import type { BaseNode } from '../nodes/types';

export type NodeId = string;

/**
 * Standard envelope returned from every operation invocation. Pairs the
 * boolean outcome with an optional data payload (when the op produces ids
 * or other return values) or a structured error. Lives alongside the
 * operation specs so callers get both the input shape and the result shape
 * from a single import.
 */
export interface OperationResult<T = unknown> {
  ok: boolean;
  data?: T;
  error?: { code: string; message: string };
}

// ── Per-kind input shapes ──────────────────────────────────────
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

export interface MoveNodeInput {
  nodeId: NodeId;
  newParentId: string | null;
  index?: number;
}

export interface WrapInContainerInput {
  nodeIds: readonly NodeId[];
  type?: 'frame' | 'section';
}

export interface UnwrapContainerInput {
  readonly nodeIds: readonly NodeId[];
}

export interface ConvertNodeTypeInput {
  readonly nodeIds: readonly NodeId[];
  readonly targetType: BaseNode['type'];
}

export interface ApplyAutoLayoutInput {
  nodeIds: readonly NodeId[];
  config?: Record<string, unknown>;
}

export interface RemoveAutoLayoutInput {
  nodeIds: readonly NodeId[];
}

export interface ToggleAutoLayoutInput {
  nodeIds: readonly NodeId[];
  config?: Record<string, unknown>;
}

export interface CreateComponentInput {
  nodeIds: readonly NodeId[];
}

export interface CreateInstanceInput {
  componentSetId: NodeId;
  position: { x: number; y: number };
  variantId?: NodeId;
}

export interface ApplyVariableInput {
  nodeId: NodeId;
  variablePath: string;
  variableSetId: string;
  target?: { kind: 'transform' | 'fill' | 'stroke' | 'cornerRadius' | string; field?: string };
}

export interface ClearBindingInput {
  nodeId: NodeId;
  target: { kind: string; field?: string };
}

/** Shared by `setEscapeLock` / `setEnterLock` — the locked node and the frame
 *  parent that holds the lock. */
export interface NodeLockInput {
  nodeId: NodeId;
  parentId: NodeId;
}

// ── Generic op envelope (for dispatch / agent mode) ────────────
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
