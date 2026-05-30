import type { Logger } from 'pino'
import type {
  ActorId,
  DocumentId,
  DocumentUpdate,
  ServerSeq,
} from '../../domain/document.types'
import type { DocumentStorePort } from '../../domain/ports/document-store.port'

export interface PostgresOpLogDeps {
  logger?: Logger
}

/**
 * Postgres-backed append-only op-log (`DocumentStorePort`). The seq assignment + append run in one
 * transaction so the op-log is gap-free and totally ordered. Placeholder for the real DB wiring (no
 * `pg`/Prisma dependency added yet).
 *
 * SKELETON: throws `not implemented`.
 */
export function createPostgresOpLogAdapter(_deps: PostgresOpLogDeps): DocumentStorePort {
  return {
    exists(_documentId: DocumentId): Promise<boolean> {
      throw new Error('documentStore.exists: not implemented')
    },
    createDocument(_documentId: DocumentId, _actorId: ActorId): Promise<void> {
      throw new Error('documentStore.createDocument: not implemented')
    },
    append(_update: Omit<DocumentUpdate, 'serverSeq'>): Promise<DocumentUpdate> {
      throw new Error('documentStore.append: not implemented')
    },
    readUpdatesSince(
      _documentId: DocumentId,
      _afterSeq: ServerSeq,
    ): Promise<readonly DocumentUpdate[]> {
      throw new Error('documentStore.readUpdatesSince: not implemented')
    },
    latestSeq(_documentId: DocumentId): Promise<ServerSeq> {
      throw new Error('documentStore.latestSeq: not implemented')
    },
    compactUpTo(_documentId: DocumentId, _throughSeq: ServerSeq): Promise<void> {
      throw new Error('documentStore.compactUpTo: not implemented')
    },
  }
}
