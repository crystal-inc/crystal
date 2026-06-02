import type { Logger } from 'pino'
import type {
  ExportDownload,
  ExportId,
  ExportResult,
  RenderedArtifact,
} from '../../domain/export.types'
import type { ExportStorePort } from '../../domain/ports/export-store.port'

export interface S3ExportStoreDeps {
  logger?: Logger
}

/**
 * Object-storage (S3) `ExportStorePort`. Future impl: store rendered artifact bytes under a
 * TTL-prefixed key (exports are ephemeral derived output, lifecycle-expired by a bucket rule), mint
 * presigned GET URLs for download, and keep the lightweight job-status record. Placeholder for the
 * real object-storage wiring (no AWS SDK dependency added yet).
 *
 * SKELETON: throws `not implemented`.
 */
export function createS3ExportStoreAdapter(_deps: S3ExportStoreDeps): ExportStorePort {
  return {
    createJob(_result: ExportResult): Promise<ExportResult> {
      throw new Error('exportStore.createJob: not implemented')
    },
    putArtifact(
      _exportId: ExportId,
      _artifact: RenderedArtifact,
      _ttlSeconds: number,
    ): Promise<ExportDownload> {
      throw new Error('exportStore.putArtifact: not implemented')
    },
    setStatus(_exportId: ExportId, _status: ExportResult['status']): Promise<void> {
      throw new Error('exportStore.setStatus: not implemented')
    },
    read(_exportId: ExportId): Promise<ExportResult | null> {
      throw new Error('exportStore.read: not implemented')
    },
  }
}
