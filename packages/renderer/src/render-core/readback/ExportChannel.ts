import { createExportChannel } from './export/createExportChannel';
import { EMPTY_REPORT } from './export/result';
import type {
  ExportChannel,
  ExportNodeIdResolver,
  ExportPreparation,
} from './export/types';
import {
  WasmExportTransport,
  type ExportScheduler,
  type RenderCoreExportExports,
} from './export/web/WasmExportTransport';
import { exportError, type ExportResult } from '@repo/engine/export';

export { createExportChannel } from './export/createExportChannel';
export {
  NativeExportTransport,
  type NativeExportInvoke,
  type NativeExportTransportOptions,
} from './export/native/NativeExportTransport';
export type {
  ExportRequest,
  ExportTicket,
  ExportTransport,
  TransportOutcome,
} from './export/ExportTransport';
export { DEFAULT_JPEG_QUALITY, EXPORT_FORMAT_CODE } from './export/types';
export type {
  ExportChannel,
  ExportFormat,
  ExportNodeIdResolver,
  ExportNodeOptions,
  PdfExportNodeOptions,
  PdfExportResourceLimits,
  RasterExportNodeOptions,
  ExportRegionOptions,
  RasterExportFormat,
  ResolvedExportNode,
} from './export/types';
export {
  WasmExportTransport,
  type ExportScheduler,
  type RenderCoreExportExports,
} from './export/web/WasmExportTransport';
export { ExportStepScheduler } from './export/web/ExportStepScheduler';

export function createRenderCoreExportChannel(
  mod: RenderCoreExportExports,
  idResolver: ExportNodeIdResolver,
  scheduler?: ExportScheduler,
  prepare?: ExportPreparation,
): ExportChannel {
  return createExportChannel(
    new WasmExportTransport(mod, scheduler),
    idResolver,
    prepare,
  );
}

export function createStubExportChannel(): ExportChannel {
  const unavailable = (): Promise<ExportResult> =>
    Promise.resolve(
      exportError(
        { kind: 'failed', detail: 'no render-core export channel registered' },
        EMPTY_REPORT,
      ),
    );
  return {
    exportNode: unavailable,
    exportSelection: unavailable,
    exportRegion: unavailable,
    dispose() {},
  };
}

export { decodeRasterExportGeometry } from './export/rasterExportGeometry';
export { decodeNativePdfExportFrame } from './export/native/nativePdfExportFrame';
