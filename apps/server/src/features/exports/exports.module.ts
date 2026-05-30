import { asFunction, type AwilixContainer } from 'awilix'
import type { Logger } from 'pino'
import { createDocumentsRenderTargetResolverAdapter } from './adapters/outbound/documents-render-target-resolver.adapter'
import { createHeadlessExportRendererAdapter } from './adapters/outbound/headless-export-renderer.adapter'
import { createS3ExportStoreAdapter } from './adapters/outbound/s3-export-store.adapter'
import { createGetExportUseCase } from './application/get-export.usecase'
import { createRenderExportUseCase } from './application/render-export.usecase'

/**
 * Wire the exports feature's ports → adapters into the root container.
 *
 * SKELETON + UNWIRED: complete + ready, but intentionally NOT called from `main/compose.ts`, and the
 * router is NOT mounted by the transport. Every adapter/use-case throws `not implemented`, so the
 * running server is unaffected until exports is implemented.
 *
 * Lifetimes: the headless renderer (managed browser pool) + export store (object-storage client) hold
 * per-PROCESS resources, so they are SINGLETON. The render-target resolver is stateless (it calls a
 * DI-injected documents read port) and the use-cases are SCOPED (built per request, scoped logger).
 */
export function registerExportsModule(container: AwilixContainer): void {
  container.register({
    // outbound adapters — process-lived resources → SINGLETON
    exportRenderer: asFunction(({ logger }: { logger: Logger }) =>
      createHeadlessExportRendererAdapter({ logger }),
    ).singleton(),
    exportStore: asFunction(({ logger }: { logger: Logger }) =>
      createS3ExportStoreAdapter({ logger }),
    ).singleton(),
    renderTargetResolver: asFunction(() =>
      createDocumentsRenderTargetResolverAdapter(),
    ).singleton(),

    // use-cases (close over the ports above) → SCOPED
    renderExportUseCase: asFunction(({ renderTargetResolver, exportRenderer, exportStore }) =>
      createRenderExportUseCase({
        resolver: renderTargetResolver,
        renderer: exportRenderer,
        store: exportStore,
      }),
    ).scoped(),
    getExportUseCase: asFunction(({ exportStore }) =>
      createGetExportUseCase({ store: exportStore }),
    ).scoped(),
  })
}
