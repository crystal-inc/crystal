import type { Capabilities } from '../capabilities';
import { type NodeId, type NodeSnapshot, type Operation } from '../ir/operation';
import type { PageNodeRead, PageSnapshot, RichNodeSnapshot } from '../ir/read';
import type { DegradeWarning } from '../degrade';

/**
 * Told the host's real id for each `ref` a LANDED commit materialized.
 *
 * An optional out-channel rather than a change to what `commit` resolves to: a
 * caller that does not create nodes — every caller until now — should not have
 * to read past a field it has no use for. Never called for a commit that rolled
 * back, because nothing was created.
 */
export type CreatedSink = (created: ReadonlyMap<NodeId, NodeId>) => void;

/**
 * The shared frontend↔backend contract: the read/write port every host backend
 * satisfies. The engine (`createBackend`) RETURNS one; the universal frontend
 * (`createUniversal`) CONSUMES one. Host-agnostic — figma/crystal/penpot each
 * provide an adapter the engine wraps into this shape.
 *
 * The RICH read members are OPTIONAL and forwarded straight off the adapter's
 * read port (R1): a backend built from a reading adapter (crystal) carries them, so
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
  commit(label: string, ops: Operation[], onCreated?: CreatedSink): Promise<DegradeWarning[]>;
  newId(): NodeId;

  getNodeRich?(id: NodeId): Promise<RichNodeSnapshot | null>;
  findAll?(filter?: (n: RichNodeSnapshot) => boolean): Promise<RichNodeSnapshot[]>;
  getSelectionRich?(): Promise<RichNodeSnapshot[]>;
  getPageRoot?(): Promise<RichNodeSnapshot | null>;
  /** One page's whole tree, by identity, placement and carried values. */
  getPageSnapshot?(pageId?: string): Promise<PageSnapshot>;
  /** The same read, narrowed to an id list. */
  getPageNodes?(ids: readonly NodeId[]): Promise<PageNodeRead>;
}
