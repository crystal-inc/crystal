import type {
  BinaryUpdate,
  CommandResult,
  DocumentCommand,
  DocumentId,
  DocumentSnapshot,
} from '../document.types'

/**
 * The runtime seam (spec §8.1 `document-runtime`). Turns a typed {@link DocumentCommand} into
 * authoritative document mutation(s), applies raw binary updates, and produces snapshots — all
 * WITHOUT exposing Yjs types in its signatures. The only Yjs-aware implementation is the
 * `document-yjs` adapter; a future custom server-authoritative core is a sibling implementation.
 *
 * Applying a command is DETERMINISTIC and produces a {@link CommandResult} (command id, actor, base
 * version, resulting update reference, optional inverse).
 *
 * SKELETON: interface only.
 */
export interface DocumentRuntimePort {
  /** Ensure the authoritative runtime doc for a document is loaded/ready. */
  open(documentId: DocumentId): Promise<void>

  /**
   * Apply a typed command to the authoritative doc as ONE atomic action (one Yjs transaction / one
   * undo unit). Returns the deterministic result + the produced update. Rejects on semantic
   * validation failure or version conflict (mapped to domain errors upstream).
   */
  applyCommand(command: DocumentCommand): Promise<CommandResult>

  /**
   * Apply a raw binary update (low-level local-edit sync path) to the authoritative doc, after the
   * caller's coarse checks. Returns the rebroadcast diff (or null for a no-op).
   */
  applyUpdate(documentId: DocumentId, update: BinaryUpdate): Promise<BinaryUpdate | null>

  /** Encode the document's current state vector (opaque). */
  encodeStateVector(documentId: DocumentId): Promise<BinaryUpdate>

  /** Compute the missing diff for a client given its state vector (opaque in, opaque out). */
  computeDiff(documentId: DocumentId, clientStateVector: BinaryUpdate): Promise<BinaryUpdate>

  /** Produce a full snapshot of the document's current state for persistence/compaction. */
  createSnapshot(documentId: DocumentId): Promise<DocumentSnapshot>

  /** Rehydrate the authoritative doc from a persisted snapshot + trailing updates. */
  loadSnapshot(snapshot: DocumentSnapshot, trailingUpdates: readonly BinaryUpdate[]): Promise<void>

  /** Release the authoritative doc. */
  close(documentId: DocumentId): Promise<void>
}
