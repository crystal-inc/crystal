import type { AwilixContainer } from 'awilix'
import type { BinaryUpdate, DocumentId, DocumentUpdate } from '../../domain/document.types'
import type { ApplyDocumentUpdateUseCase } from '../../application/apply-document-update.usecase'

/**
 * Inbound bridge from the realtime (WS) feature into the documents op-log. The realtime feature owns
 * the socket + the rebroadcast; when it accepts a raw Yjs update it hands it here to be applied to
 * the authoritative doc + appended to the op-log. This keeps op-log authority inside the documents
 * feature while realtime stays a neutral transport — the two meet only through this thin inbound
 * adapter resolving a documents use-case from a shared request scope (no cross-feature source import).
 *
 * SKELETON: resolves the inert `applyDocumentUpdate` use-case. Not mounted.
 */
export interface DocumentsRealtimeContext {
  scope: AwilixContainer
}

export function buildDocumentsRealtimeBridge(context: DocumentsRealtimeContext) {
  const applyUpdate = context.scope.resolve<ApplyDocumentUpdateUseCase>('applyDocumentUpdateUseCase')
  return {
    /** Persist an accepted raw update to the authoritative doc + op-log. */
    onAcceptedUpdate(documentId: DocumentId, update: BinaryUpdate): Promise<DocumentUpdate> {
      return applyUpdate(documentId, update)
    },
  }
}

export type DocumentsRealtimeBridge = ReturnType<typeof buildDocumentsRealtimeBridge>
