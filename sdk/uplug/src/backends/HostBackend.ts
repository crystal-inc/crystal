import type { Capabilities } from '../capabilities';
import { type NodeId, type NodeSnapshot, type Operation } from '../ir/operation';
import type { RichNodeSnapshot } from '../ir/read';

/**
 * The shared frontend↔backend contract: the read/write port every host backend
 * satisfies. The engine (`createBackend`) RETURNS one; the universal frontend
 * (`createUniversal`) CONSUMES one. Host-agnostic — figma/glaze/penpot each
 * provide an adapter the engine wraps into this shape.
 *
 * The RICH read members are OPTIONAL and forwarded straight off the adapter's
 * read port (R1): a backend built from a reading adapter (glaze) carries them, so
 * the façade rich-read harness can pick them up; a one-shot recorder backend
 * (figma / penpot today) omits them, exactly as its adapter does.
 */
export interface HostBackend {
  readonly capabilities: Capabilities;
  hydrate(ids: readonly NodeId[]): Promise<ReadonlyMap<NodeId, NodeSnapshot>>;
  selection(): Promise<readonly NodeId[]>;
  commit(label: string, ops: Operation[]): Promise<void>;
  newId(): NodeId;

  getNodeRich?(id: NodeId): Promise<RichNodeSnapshot | null>;
  findAll?(filter?: (n: RichNodeSnapshot) => boolean): Promise<RichNodeSnapshot[]>;
  getSelectionRich?(): Promise<RichNodeSnapshot[]>;
  getPageRoot?(): Promise<RichNodeSnapshot | null>;
}
