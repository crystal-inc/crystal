import { AsyncExportTransport, type RenderCoreAsyncExport } from './export/AsyncExportTransport';
import { createExportChannel } from './export/createExportChannel';
import { EMPTY_REPORT } from './export/result';
import type { ExportChannel, ExportNodeIdResolver } from './export/types';
import {
  WasmExportTransport,
  type ExportScheduler,
  type RenderCoreExportExports,
} from './export/web/WasmExportTransport';
import { exportError, type ExportResult } from '@repo/engine/export';

export { createExportChannel } from './export/createExportChannel';
export { AsyncExportTransport, type RenderCoreAsyncExport } from './export/AsyncExportTransport';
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
  ExportRegionOptions,
  RasterExportFormat,
  ResolvedExportNode,
} from './export/types';
export { WasmExportTransport, type ExportScheduler, type RenderCoreExportExports } from './export/web/WasmExportTransport';
export { ExportStepScheduler } from './export/web/ExportStepScheduler';

export function createRenderCoreExportChannel(
  mod: RenderCoreExportExports,
  idResolver: ExportNodeIdResolver,
  scheduler?: ExportScheduler,
): ExportChannel {
  return createExportChannel(new WasmExportTransport(mod, scheduler), idResolver);
}

export function createAsyncRenderCoreExportChannel(
  host: RenderCoreAsyncExport,
  idResolver: ExportNodeIdResolver,
): ExportChannel {
  return createExportChannel(new AsyncExportTransport(host), idResolver);
}

export function createStubExportChannel(): ExportChannel {
  const unavailable = (): Promise<ExportResult> =>
    Promise.resolve(exportError({ kind: 'failed', detail: 'no render-core export channel registered' }, EMPTY_REPORT));
  return { exportNode: unavailable, exportRegion: unavailable, dispose() {} };
}
