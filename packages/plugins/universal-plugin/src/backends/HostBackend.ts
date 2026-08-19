import type { Capabilities } from '../capabilities';
import { type NodeId, type NodeSnapshot, type Operation } from '../ir/operation';
import type { PageSnapshot, RichNodeSnapshot } from '../ir/read';
import type { DegradeWarning } from '../degrade';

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
  /**
   * Apply the op stream as one labeled commit; resolve to the SOFT degrade
   * warnings the commit LANDED (empty for a clean commit). A commit that ROLLS
   * BACK (a throw during apply) rejects and reports no warnings. Consumers that
   * don't surface degrades simply discard the array.
   */
  commit(label: string, ops: Operation[]): Promise<DegradeWarning[]>;
  newId(): NodeId;

  getNodeRich?(id: NodeId): Promise<RichNodeSnapshot | null>;
  findAll?(filter?: (n: RichNodeSnapshot) => boolean): Promise<RichNodeSnapshot[]>;
  getSelectionRich?(): Promise<RichNodeSnapshot[]>;
  getPageRoot?(): Promise<RichNodeSnapshot | null>;
  /** The current page, read flat by identity and placement. */
  getPageSnapshot?(): Promise<PageSnapshot>;
}
