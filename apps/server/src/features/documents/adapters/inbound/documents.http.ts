import type { AwilixContainer } from 'awilix'
import { ORPCError, os } from '@orpc/server'
import { AppError } from '../../../../shared/errors/base-error'
import type { ApplyDocumentCommandUseCase } from '../../application/apply-document-command.usecase'
import type { CreateSnapshotUseCase } from '../../application/create-snapshot.usecase'
import type { ListVersionsUseCase } from '../../application/list-versions.usecase'
import type { LoadDocumentUseCase } from '../../application/load-document.usecase'

/**
 * The oRPC context for the documents router: the per-request Awilix scope. The verified `Principal`
 * (attached upstream by the auth principal hook) becomes the command `actorId` for audit + semantic
 * permission checks once auth is wired.
 */
export interface DocumentsRouterContext {
  scope: AwilixContainer
}

const base = os.$context<DocumentsRouterContext>()

/**
 * Contract-first router for documents, mirroring `capture.http.ts`'s error-mapping shape: resolve
 * the use-case from the request scope, map any thrown domain `AppError` onto an `ORPCError` with the
 * same stable `code` + HTTP status.
 *
 * The HTTP surface carries the AUTHORITY operations — `applyCommand` (the semantic mutation
 * entrypoint), document load, snapshot, version history. The high-frequency raw-update sync path is
 * the realtime feature's WS responsibility (`documents.realtime.ts` bridges accepted updates into
 * the op-log), NOT this HTTP router.
 *
 * SKELETON: handlers resolve inert use-cases, and a proper oRPC CONTRACT (zod schemas in
 * `@repo/api-contracts`) is intentionally not authored yet. NOT mounted by the transport.
 */
export function buildDocumentsRouter() {
  return base.router({
    applyCommand: base.handler(async ({ context }) => {
      const applyCommand = context.scope.resolve<ApplyDocumentCommandUseCase>(
        'applyDocumentCommandUseCase',
      )
      return withErrorMapping(() =>
        applyCommand({
          kind: 'agentAction',
          commandId: '' as never,
          documentId: '' as never,
          actorId: '' as never,
          baseServerSeq: 0,
          tool: '',
          action: {},
        }),
      )
    }),
    loadDocument: base.handler(async ({ context }) => {
      const loadDocument = context.scope.resolve<LoadDocumentUseCase>('loadDocumentUseCase')
      return withErrorMapping(() => loadDocument('' as never))
    }),
    createSnapshot: base.handler(async ({ context }) => {
      const createSnapshot = context.scope.resolve<CreateSnapshotUseCase>('createSnapshotUseCase')
      return withErrorMapping(() => createSnapshot('' as never))
    }),
    listVersions: base.handler(async ({ context }) => {
      const listVersions = context.scope.resolve<ListVersionsUseCase>('listVersionsUseCase')
      return withErrorMapping(() => listVersions('' as never))
    }),
  })
}

/** Map a thrown domain `AppError` onto an `ORPCError` with the same stable code + status. */
async function withErrorMapping<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (err) {
    if (err instanceof AppError) {
      throw new ORPCError(err.code, { status: err.httpStatus, message: err.message })
    }
    throw err
  }
}

export type DocumentsRouter = ReturnType<typeof buildDocumentsRouter>
