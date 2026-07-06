import type { HostId } from '../host';
import type { Capabilities } from '../capabilities';
import type { CornerRadius, NodeId, NodeKind, NodeSnapshot } from '../ir/operation';
import type { Paint } from '../paint';
import type { Stroke } from '../stroke';

/**
 * The ENTIRE host-specific backend surface. The shared engine (`engine.ts`) owns
 * the op-kind dispatch, the atomic pre-flight, external-ref pre-hydration, and
 * the commit flow ONCE for every host; a new host writes ONLY this adapter.
 *
 * The mutating members (`createNode` / `set*` / `remove`) run in the engine's
 * apply pass. The pure validators (`assert*`) run in the engine's read-only
 * pre-flight over the WHOLE op stream BEFORE any mutation, so a stream that
 * degrades partway rejects before the first node is materialized (no orphan).
 * Each validator MUST throw EXACTLY what its paired mutator would throw.
 */
export interface HostAdapter<Handle> {
  readonly host: HostId;

  // --- create + mutate (used by the engine's apply pass) ---
  /** Create AND parent the node into the host's page/root; return the live handle. */
  createNode(kind: NodeKind): Handle;
  setScalar(handle: Handle, prop: string, value: number | string | boolean): void;
  setFills(handle: Handle, paints: Paint[]): void;
  setStrokes(handle: Handle, strokes: Stroke[]): void;
  setCorner(handle: Handle, value: CornerRadius): void;
  remove(handle: Handle): void;

  // --- pure validators (no handle; the engine's atomic pre-flight) ---
  assertNodeKind(kind: NodeKind): void;
  assertScalar(prop: string): void;
  assertFills(paints: Paint[]): void;
  assertStrokes(strokes: Stroke[]): void;
  assertCorner(value: CornerRadius): void;

  // --- reads + identity ---
  /** Live handle for an already-existing node (external-ref pre-hydration); null when absent. */
  resolveExisting(id: NodeId): Promise<Handle | null>;
  hydrate(ids: readonly NodeId[]): Promise<ReadonlyMap<NodeId, NodeSnapshot>>;
  selection(): Promise<readonly NodeId[]>;
  newId(): NodeId;
  capabilities: Capabilities;

  // --- optional: deferred / command hosts ---
  /**
   * Optional. Deferred hosts (async command surfaces) buffer mutations during
   * apply and translate them to awaited host calls here, after the whole op
   * stream is applied. Immediate hosts (live-handle mutation) omit it.
   */
  flush?(ctx: ReadonlyMap<NodeId, Handle>): Promise<void>;
}
