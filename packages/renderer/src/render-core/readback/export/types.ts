import type { ExportResourceLimits, ExportResult } from '@repo/engine/export';

export interface ResolvedExportNode {
  readonly id: number;
  readonly generation: unknown;
  /**
   * The node ids wire ids of the same generation stand for. render-core reports
   * what an export lost per wire id; with this, the report names scene nodes.
   */
  nodeIdsOf?(wireIds: ReadonlySet<number>): ReadonlyMap<number, string>;
}

/** Resolves a node against one concrete source generation. */
export type ExportNodeIdResolver = (
  nodeId: string,
) => ResolvedExportNode | undefined;

/** The raster formats accepted by the encoded export boundary. */
export type RasterExportFormat = 'png' | 'jpg';

/** Every format accepted by the public node-export channel. */
export type ExportFormat = RasterExportFormat | 'rgba' | 'pdf';

/** Numeric format codes shared with render-core's encoded raster export. */
export const EXPORT_FORMAT_CODE: Readonly<
  Record<RasterExportFormat | 'rgba', number>
> = {
  png: 0,
  jpg: 1,
  /** Straight RGBA8, row-major, `w·h·4` bytes; the size is in `geometry`. */
  rgba: 2,
};

/** JPEG quality used when the caller does not provide one. */
export const DEFAULT_JPEG_QUALITY = 90;

interface ExportNodeBaseOptions {
  /** Device scale applied to the node's world visual bounds. */
  scale: number;
  /** True clips to the root bounds; false includes overlapping subtree content. */
  contentsOnly?: boolean;
}

/** Resumable raster work supports cooperative abort and a wall-clock deadline. */
export interface RasterExportNodeOptions extends ExportNodeBaseOptions {
  /**
   * `rgba` returns unencoded straight RGBA8 pixels (`w·h·4` bytes, row-major);
   * the pixel size is `ExportResult.geometry.deviceWidth/deviceHeight`.
   */
  format: RasterExportFormat | 'rgba';
  /**
   * Program time in seconds the node is drawn at. Absent = time 0 (today's
   * behaviour). Node exports only; a selection export refuses it.
   */
  time?: number;
  /** JPEG quality `1..=100`; ignored for PNG. */
  quality?: number;
  /** Bounds used by the pre-allocation pixel-budget check. */
  bounds?: { readonly width: number; readonly height: number };
  /** Declared resource ceilings; absent means unbounded on that axis. */
  limits?: ExportResourceLimits;
  /** Cooperative cancellation seam; absent means not cancellable. */
  signal?: AbortSignal;
}

export type PdfExportResourceLimits = Pick<ExportResourceLimits, 'maxBytes'>;

/**
 * PDF currently crosses one synchronous wasm call. Its encoded byte ceiling is
 * enforceable after the call returns; abort and maxMs are intentionally absent
 * until the core exposes PDF as resumable addressed work.
 */
export interface PdfExportNodeOptions extends ExportNodeBaseOptions {
  format: 'pdf';
  limits?: PdfExportResourceLimits;
}

export type ExportNodeOptions = RasterExportNodeOptions | PdfExportNodeOptions;

/** A fixed offscreen camera/output region. `viewport` is world-to-screen. */
export interface ExportRegionOptions {
  viewport: { readonly x: number; readonly y: number; readonly scale: number };
  width: number;
  height: number;
  dpr: number;
  background: number;
  /** JPEG uses the supplied RGB background. PNG captures the scene with alpha. */
  format?: RasterExportFormat;
  /**
   * Text-layout working memory render-core may admit; absent = its default
   * (~500 paragraphs). A region lays out every text of the scene, so a whole
   * page sizes it to the page. The native host keeps its default.
   */
  textWorkingBytes?: number;
  limits?: ExportResourceLimits;
  signal?: AbortSignal;
}

/** Async shared readiness, followed by a synchronous identity check at admission. */
export type ExportPreparation = (
  signal: AbortSignal,
  nodeId?: string,
  region?: ExportRegionOptions,
) => Promise<void | (() => void)>;

export interface ExportChannel {
  exportNode(nodeId: string, opts: ExportNodeOptions): Promise<ExportResult>;
  /** Export up to 32 ordered roots together, rasterizing their union on one device grid. */
  exportSelection(
    nodeIds: readonly string[],
    opts: RasterExportNodeOptions & {
      /** Final device window of a fitted preview, in the scene's device coordinates. */
      readonly previewWindow?: readonly [number, number, number, number];
    },
  ): Promise<ExportResult>;
  exportRegion(opts: ExportRegionOptions): Promise<ExportResult>;
  dispose(): void;
}
