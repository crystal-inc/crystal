import type {
  ExportDownload,
  ExportId,
  ExportResult,
  RenderedArtifact,
} from '../export.types'

/**
 * Persists rendered export artifacts + their job metadata, and mints short-lived signed download
 * URLs (clients download bytes straight from storage, not through the app). Object storage in prod, a
 * stub in tests. Distinct from the assets feature's store — exports are derived, ephemeral output
 * (TTL'd), not user-uploaded source assets.
 *
 * SKELETON: interface only.
 */
export interface ExportStorePort {
  /** Record a new export job (status `pending`). */
  createJob(result: ExportResult): Promise<ExportResult>

  /** Store one rendered artifact's bytes against an export job; returns its signed download ref. */
  putArtifact(exportId: ExportId, artifact: RenderedArtifact, ttlSeconds: number): Promise<ExportDownload>

  /** Mark a job's terminal status (`ready` / `failed`). */
  setStatus(exportId: ExportId, status: ExportResult['status']): Promise<void>

  /** Read a job (and its download refs) back. Null when absent. */
  read(exportId: ExportId): Promise<ExportResult | null>
}
