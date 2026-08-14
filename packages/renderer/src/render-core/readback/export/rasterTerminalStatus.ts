import type { TransportOutcome } from './ExportTransport';

export const RASTER_TERMINAL_STATUS = {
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
} as const;

export type RasterTerminalStatus =
  | { readonly kind: 'pending' }
  | { readonly kind: 'completed' }
  | { readonly kind: 'outcome'; readonly outcome: TransportOutcome }
  | { readonly kind: 'unknown' };

/** Decode the status vocabulary shared by the Rust raster engine and WASM adapter. */
export function decodeRasterTerminalStatus(status: number): RasterTerminalStatus {
  switch (status) {
    case RASTER_TERMINAL_STATUS.queued:
    case RASTER_TERMINAL_STATUS.active:
      return { kind: 'pending' };
    case RASTER_TERMINAL_STATUS.completed:
      return { kind: 'completed' };
    case RASTER_TERMINAL_STATUS.rejected:
      return { kind: 'outcome', outcome: { kind: 'rejected' } };
    case RASTER_TERMINAL_STATUS.cancelled:
      return { kind: 'outcome', outcome: { kind: 'cancelled' } };
    case RASTER_TERMINAL_STATUS.failed:
      return {
        kind: 'outcome',
        outcome: { kind: 'failed', detail: 'render-core export failed' },
      };
    case RASTER_TERMINAL_STATUS.sceneLimit:
      return {
        kind: 'outcome',
        outcome: {
          kind: 'resource-limit',
          limit: 'scene',
          detail: 'render-core scene walk exceeded its export limit',
        },
      };
    case RASTER_TERMINAL_STATUS.sceneCycle:
      return {
        kind: 'outcome',
        outcome: {
          kind: 'failed',
          detail: 'render-core export scene contains a cycle',
        },
      };
    case RASTER_TERMINAL_STATUS.byteLimit:
      return {
        kind: 'outcome',
        outcome: {
          kind: 'resource-limit',
          limit: 'bytes',
          detail: 'render-core raster export exceeded its byte budget',
        },
      };
    case RASTER_TERMINAL_STATUS.unknown:
    default:
      return { kind: 'unknown' };
  }
}
