import type { ExportResourceLimits, ExportResult } from '@repo/engine/export';
import { createPublishedCapability } from '@/shared/capability/createPublishedCapability';

export type RasterExportFormat = 'png' | 'jpg' | 'pdf';

export interface RasterExportOptions {
  scale: number;
  format: RasterExportFormat;
  quality?: number;
  contentsOnly?: boolean;
  bounds?: { readonly width: number; readonly height: number };
  limits?: ExportResourceLimits;
  signal?: AbortSignal;
}

export interface RasterExportChannel {
  exportNode(
    nodeId: string,
    opts: RasterExportOptions,
  ): ExportResult | Promise<ExportResult>;
}

const editorExportCapability =
  createPublishedCapability<RasterExportChannel>('editor-export');

export function readEditorExportChannel(): RasterExportChannel | null {
  return editorExportCapability.read();
}

export function publishEditorExportChannel(
  channel: RasterExportChannel,
): () => void {
  return editorExportCapability.publish(channel);
}
