import { asFunction, type AwilixContainer } from 'awilix'
import type { Logger } from 'pino'
import { createDocumentProtocolAdapter } from './adapters/outbound/document-protocol.adapter'
import { createDocumentYjsRuntimeAdapter } from './adapters/outbound/document-yjs-runtime.adapter'
import { createPostgresOpLogAdapter } from './adapters/outbound/postgres-op-log.adapter'
import { createS3SnapshotStoreAdapter } from './adapters/outbound/s3-snapshot-store.adapter'
import { createApplyDocumentCommandUseCase } from './application/apply-document-command.usecase'
import { createApplyDocumentUpdateUseCase } from './application/apply-document-update.usecase'
import { createCreateSnapshotUseCase } from './application/create-snapshot.usecase'
import { createListVersionsUseCase } from './application/list-versions.usecase'
import { createLoadDocumentUseCase } from './application/load-document.usecase'
import { createRunMigrationsUseCase } from './application/run-migrations.usecase'

/**
 * Wire the documents feature's ports → adapters into the root container.
 *
 * SKELETON + UNWIRED: complete + ready, but intentionally NOT called from `main/compose.ts`, and
 * neither the HTTP router nor the realtime bridge is mounted. Every adapter/use-case throws
 * `not implemented`.
 *
 * Lifetimes: the runtime (holds open authoritative `Y.Doc`s), the op-log store (DB pool), the
 * snapshot store (object-storage client), and protocol migration chain are process-lived →
 * SINGLETON. Use-cases are SCOPED (built per request, pick up the scoped logger). Matches the spec's
 * DI lifetime guidance.
 */
export function registerDocumentsModule(container: AwilixContainer): void {
  container.register({
    // outbound adapters → SINGLETON
    documentRuntime: asFunction(({ logger }: { logger: Logger }) =>
      createDocumentYjsRuntimeAdapter({ logger }),
    ).singleton(),
    documentStore: asFunction(({ logger }: { logger: Logger }) =>
      createPostgresOpLogAdapter({ logger }),
    ).singleton(),
    snapshotStore: asFunction(({ logger }: { logger: Logger }) =>
      createS3SnapshotStoreAdapter({ logger }),
    ).singleton(),
    documentProtocol: asFunction(() => createDocumentProtocolAdapter()).singleton(),

    // use-cases → SCOPED
    applyDocumentCommandUseCase: asFunction(({ documentRuntime, documentStore }) =>
      createApplyDocumentCommandUseCase({ runtime: documentRuntime, store: documentStore }),
    ).scoped(),
    applyDocumentUpdateUseCase: asFunction(({ documentRuntime, documentStore }) =>
      createApplyDocumentUpdateUseCase({ runtime: documentRuntime, store: documentStore }),
    ).scoped(),
    loadDocumentUseCase: asFunction(
      ({ snapshotStore, documentStore, runMigrationsUseCase, documentRuntime }) =>
        createLoadDocumentUseCase({
          snapshots: snapshotStore,
          store: documentStore,
          migrate: runMigrationsUseCase,
          runtime: documentRuntime,
        }),
    ).scoped(),
    createSnapshotUseCase: asFunction(({ documentRuntime, snapshotStore, documentStore }) =>
      createCreateSnapshotUseCase({
        runtime: documentRuntime,
        snapshots: snapshotStore,
        store: documentStore,
      }),
    ).scoped(),
    listVersionsUseCase: asFunction(({ snapshotStore }) =>
      createListVersionsUseCase({ snapshots: snapshotStore }),
    ).scoped(),
    runMigrationsUseCase: asFunction(({ documentProtocol }) =>
      createRunMigrationsUseCase({ protocol: documentProtocol }),
    ).scoped(),
  })
}
