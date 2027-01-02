import type { TransportOutcome } from './ExportTransport';

export const RASTER_EXPORT_STATUS = {
  unknown: 0,
  queued: 1,
  active: 2,
  completed: 3,
  rejected: 4,
  cancelled: 5,
  failed: 6,
  sceneLimit: 7,
  sceneCycle: 8,
  byteLimit: 9,
  fileLimit: 10,
} as const;

export type RasterExportStatus =
  | { readonly kind: 'pending' }
  | { readonly kind: 'completed' }
  | { readonly kind: 'outcome'; readonly outcome: TransportOutcome }
  | { readonly kind: 'unknown' };

/** Decode the status vocabulary shared by the Rust raster engine and WASM adapter. */
export function decodeRasterExportStatus(status: number): RasterExportStatus {
  switch (status) {
    case RASTER_EXPORT_STATUS.queued:
    case RASTER_EXPORT_STATUS.active:
      return { kind: 'pending' };
    case RASTER_EXPORT_STATUS.completed:
      return { kind: 'completed' };
    case RASTER_EXPORT_STATUS.rejected:
      return { kind: 'outcome', outcome: { kind: 'rejected' } };
    case RASTER_EXPORT_STATUS.cancelled:
      return { kind: 'outcome', outcome: { kind: 'cancelled' } };
    case RASTER_EXPORT_STATUS.failed:
      return {
        kind: 'outcome',
        outcome: { kind: 'failed', detail: 'render-core export failed' },
      };
    case RASTER_EXPORT_STATUS.sceneLimit:
      return {
        kind: 'outcome',
        outcome: {
          kind: 'resource-limit',
          limit: 'scene',
          detail: 'render-core scene walk exceeded its export limit',
        },
      };
    case RASTER_EXPORT_STATUS.sceneCycle:
      return {
        kind: 'outcome',
        outcome: {
          kind: 'failed',
          detail: 'render-core export scene contains a cycle',
        },
      };
    case RASTER_EXPORT_STATUS.fileLimit:
    case RASTER_EXPORT_STATUS.byteLimit:
      return {
        kind: 'outcome',
        outcome: {
          kind: 'resource-limit',
          limit: 'bytes',
          ...(status === RASTER_EXPORT_STATUS.fileLimit && {
            fileBytes: true as const,
          }),
          detail: 'render-core raster export exceeded its byte budget',
        },
      };
    case RASTER_EXPORT_STATUS.unknown:
    default:
      return { kind: 'unknown' };
  }
}
