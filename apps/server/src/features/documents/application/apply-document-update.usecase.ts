import type { BinaryUpdate, DocumentId, DocumentUpdate } from '../domain/document.types'
import type { DocumentRuntimePort } from '../domain/ports/document-runtime.port'
import type { DocumentStorePort } from '../domain/ports/document-store.port'

export interface ApplyDocumentUpdateDeps {
  runtime: DocumentRuntimePort
  store: DocumentStorePort
}

/**
 * The low-level raw-update path (spec §8.2): accept a binary Yjs update only after coarse checks
 * (auth/size/rate-limit upstream + `documentRules.decideRawUpdate`), apply it to the authoritative
 * doc, append it to the op-log with the next seq, and return the persisted entry (the rebroadcast
 * diff is the realtime feature's concern). Post-apply invariant checks happen here where feasible.
 *
 * SKELETON: throws `not implemented`.
 */
export type ApplyDocumentUpdateUseCase = (
  documentId: DocumentId,
  update: BinaryUpdate,
) => Promise<DocumentUpdate>

export function createApplyDocumentUpdateUseCase(
  _deps: ApplyDocumentUpdateDeps,
): ApplyDocumentUpdateUseCase {
  return () => {
    throw new Error('applyDocumentUpdate: not implemented')
  }
}
