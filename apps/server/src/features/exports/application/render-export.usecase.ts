import type { ExportRequest, ExportResult } from '../domain/export.types'
import type { ExportRendererPort } from '../domain/ports/export-renderer.port'
import type { ExportStorePort } from '../domain/ports/export-store.port'
import type { RenderTargetResolverPort } from '../domain/ports/render-target-resolver.port'

export interface RenderExportDeps {
  resolver: RenderTargetResolverPort
  renderer: ExportRendererPort
  store: ExportStorePort
}

/**
 * The export entrypoint: validate the format is supported → resolve the target node ids against the
 * document (mapping a missing one to `RenderTargetNotFoundError`) → render to bytes per target →
 * store the artifacts + return the {@link ExportResult} with signed download refs. A render-engine
 * failure maps to `ExportFailedError`.
 *
 * SKELETON: returns the contract shape; throws `not implemented`. No resolution, render, or storage
 * happen yet.
 */
export type RenderExportUseCase = (request: ExportRequest) => Promise<ExportResult>

export function createRenderExportUseCase(_deps: RenderExportDeps): RenderExportUseCase {
  return () => {
    throw new Error('renderExport: not implemented')
  }
}
