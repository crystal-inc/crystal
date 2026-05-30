import type { Logger } from 'pino'
import type {
  BinaryUpdate,
  CommandResult,
  DocumentCommand,
  DocumentId,
  DocumentSnapshot,
} from '../../domain/document.types'
import type { DocumentRuntimePort } from '../../domain/ports/document-runtime.port'

export interface DocumentYjsRuntimeDeps {
  logger?: Logger
}

/**
 * The Yjs-backed `DocumentRuntimePort` — spec §8.1 `document-yjs`, the ONLY Yjs-aware piece of the
 * documents feature. It owns the authoritative server-side `Y.Doc` per document: translate a typed
 * {@link DocumentCommand} into Yjs transaction(s) (one atomic action / undo unit), apply raw updates,
 * encode state vectors + snapshots. A future custom server-authoritative core is a SIBLING adapter
 * implementing this same port — everything above it (use-cases, store, protocol) is untouched.
 *
 * SKELETON: implements {@link DocumentRuntimePort} with `not implemented` throws. NO `yjs` import is
 * added yet — the dependency lands when the adapter is implemented.
 */
export function createDocumentYjsRuntimeAdapter(
  _deps: DocumentYjsRuntimeDeps,
): DocumentRuntimePort {
  return {
    open(_documentId: DocumentId): Promise<void> {
      throw new Error('documentRuntime.open: not implemented')
    },
    applyCommand(_command: DocumentCommand): Promise<CommandResult> {
      throw new Error('documentRuntime.applyCommand: not implemented')
    },
    applyUpdate(_documentId: DocumentId, _update: BinaryUpdate): Promise<BinaryUpdate | null> {
      throw new Error('documentRuntime.applyUpdate: not implemented')
    },
    encodeStateVector(_documentId: DocumentId): Promise<BinaryUpdate> {
      throw new Error('documentRuntime.encodeStateVector: not implemented')
    },
    computeDiff(_documentId: DocumentId, _clientStateVector: BinaryUpdate): Promise<BinaryUpdate> {
      throw new Error('documentRuntime.computeDiff: not implemented')
    },
    createSnapshot(_documentId: DocumentId): Promise<DocumentSnapshot> {
      throw new Error('documentRuntime.createSnapshot: not implemented')
    },
    loadSnapshot(
      _snapshot: DocumentSnapshot,
      _trailingUpdates: readonly BinaryUpdate[],
    ): Promise<void> {
      throw new Error('documentRuntime.loadSnapshot: not implemented')
    },
    close(_documentId: DocumentId): Promise<void> {
      throw new Error('documentRuntime.close: not implemented')
    },
  }
}
