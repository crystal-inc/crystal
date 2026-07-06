import type { Capabilities } from '../capabilities';
import { type NodeId, type NodeSnapshot, type Operation } from '../ir/operation';

/**
 * The shared frontend↔backend contract: the read/write port every host backend
 * satisfies. The engine (`createBackend`) RETURNS one; the universal frontend
 * (`createUniversal`) CONSUMES one. Host-agnostic — figma/glaze/penpot each
 * provide an adapter the engine wraps into this shape.
 */
export interface HostBackend {
  readonly capabilities: Capabilities;
  hydrate(ids: readonly NodeId[]): Promise<ReadonlyMap<NodeId, NodeSnapshot>>;
  selection(): Promise<readonly NodeId[]>;
  commit(label: string, ops: Operation[]): Promise<void>;
  newId(): NodeId;
}
