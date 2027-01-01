import type { RasterExportGeometry } from '@repo/engine/export';
import type { RasterExportFormat } from './types';

export type ExportRequest =
  | {
      readonly kind: 'node';
      readonly nodeId: number;
      readonly scale: number;
      readonly format: number;
      readonly quality: number;
      readonly contentsOnly: boolean;
      /** Program time in seconds; absent = 0. */
      readonly timeS?: number;
    }
  | {
      readonly kind: 'selection';
      readonly nodeIds: readonly number[];
      readonly scale: number;
      readonly format: number;
      readonly quality: number;
      readonly contentsOnly: boolean;
      readonly previewWindow?: readonly [number, number, number, number];
    }
  | {
      readonly kind: 'region';
      readonly viewportX: number;
      readonly viewportY: number;
      readonly scale: number;
      readonly width: number;
      readonly height: number;
      readonly dpr: number;
      readonly background: number;
      readonly format?: RasterExportFormat;
      readonly textWorkingBytes?: number;
    }
  | {
      readonly kind: 'pdf';
      readonly nodeId: number;
      readonly contentsOnly: boolean;
    };

export type TransportOutcome =
  | {
      readonly kind: 'completed';
      readonly geometry?: RasterExportGeometry;
      readonly bytes: Uint8Array;
      /**
       * render-core's degradation report as JSON, including program effects
       * omitted from a raster export. Absent when no loss was recorded.
       */
      readonly reportJson?: string;
    }
  | { readonly kind: 'rejected'; readonly reportJson?: string }
  | { readonly kind: 'cancelled'; readonly reportJson?: string }
  | {
      readonly kind: 'resource-limit';
      readonly limit: 'bytes' | 'scene';
      readonly fileBytes?: true;
      readonly detail: string;
      readonly reportJson?: string;
    }
  | {
      readonly kind: 'failed';
      readonly detail: string;
      readonly reportJson?: string;
    };

export interface ExportTicket {
  readonly id: number;
  readonly result: Promise<TransportOutcome>;
  cancel(): void;
}

export interface ExportTransport {
  /** Recheck live ownership immediately before a host accepts its immutable snapshot. */
  submit(request: ExportRequest, validate?: () => void): ExportTicket;
  dispose(): void;
}
