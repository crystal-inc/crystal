import type { ExportResourceLimits, ExportResult } from '@repo/engine/export';

/** Resolves a string node id to the numeric id used by render-core. */
export type ExportNodeIdResolver = (nodeId: string) => number | undefined;

/** The raster formats accepted by the encoded export boundary. */
export type RasterExportFormat = 'png' | 'jpg';

/** Every format accepted by the public node-export channel. */
export type ExportFormat = RasterExportFormat | 'pdf';

/** Numeric format codes shared with render-core's encoded raster export. */
export const EXPORT_FORMAT_CODE: Readonly<Record<RasterExportFormat, number>> =
  {
    png: 0,
    jpg: 1,
  };

/** JPEG quality used when the caller does not provide one. */
export const DEFAULT_JPEG_QUALITY = 90;

export interface ExportNodeOptions {
  /** Device scale applied to the node's world visual bounds. */
  scale: number;
  format: ExportFormat;
  /** JPEG quality `1..=100`; ignored for PNG. */
  quality?: number;
  /** True clips to the root bounds; false includes overlapping subtree content. */
  contentsOnly?: boolean;
  /** Bounds used by the pre-allocation pixel-budget check. */
  bounds?: { readonly width: number; readonly height: number };
  /** Declared resource ceilings; absent means unbounded on that axis. */
  limits?: ExportResourceLimits;
  /** Cooperative cancellation seam; absent means not cancellable. */
  signal?: AbortSignal;
}

/** A fixed offscreen camera/output region. `viewport` is world-to-screen. */
export interface ExportRegionOptions {
  viewport: { readonly x: number; readonly y: number; readonly scale: number };
  width: number;
  height: number;
  dpr: number;
  background: number;
  limits?: ExportResourceLimits;
  signal?: AbortSignal;
}

export interface ExportChannel {
  exportNode(nodeId: string, opts: ExportNodeOptions): Promise<ExportResult>;
  exportRegion(opts: ExportRegionOptions): Promise<ExportResult>;
}

/** One pending advance of a budgeted export job handed to the host. */
export interface ExportStep {
  run(): void;
  abandon(): void;
}

/** How the host schedules one budgeted export step. */
export type ExportStepScheduler = (step: ExportStep) => void;

/** Everything the wasm channel needs beyond the module and id resolver. */
export interface RenderCoreExportChannelOptions {
  scheduleStep: ExportStepScheduler;
}

/** Wall-clock slice handed to one render-core export step. */
export const EXPORT_STEP_BUDGET_MS = 4;
