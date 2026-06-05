import type { ExportId, ExportResult } from '../domain/export.types'
import type { ExportStorePort } from '../domain/ports/export-store.port'

export interface GetExportDeps {
  store: ExportStorePort
}

/**
 * Read an export job's current status + (once `ready`) its signed download refs. Drives the client's
 * "export ready / still rendering" polling for the async render path. Maps a missing job to
 * `RenderTargetNotFoundError`-adjacent absence (surfaced as a 404 by the use-case once implemented).
 *
 * SKELETON: throws `not implemented`.
 */
export type GetExportUseCase = (exportId: ExportId) => Promise<ExportResult>

export function createGetExportUseCase(_deps: GetExportDeps): GetExportUseCase {
  return () => {
    throw new Error('getExport: not implemented')
  }
}
