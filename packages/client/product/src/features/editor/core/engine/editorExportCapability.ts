import type { ExportResult } from '@repo/engine/export';
import type {
  ExportChannel,
  ExportNodeOptions,
  ExportRegionOptions,
} from '@repo/renderer';
import { createPublishedCapability } from '@/shared/capability/createPublishedCapability';

export interface RasterExportChannel {
  exportSelection?: ExportChannel['exportSelection'];
  exportNode(
    nodeId: string,
    opts: ExportNodeOptions,
  ): ExportResult | Promise<ExportResult>;
  /** A world region through a camera, as the canvas would draw it. */
  exportRegion?(opts: ExportRegionOptions): Promise<ExportResult>;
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
