import type {
  ExportRequest,
  ExportTicket,
  ExportTransport,
  TransportOutcome,
} from './ExportTransport';

export interface RenderCoreAsyncExport {
  exportNode(
    id: number,
    scale: number,
    format: number,
    quality: number,
    contentsOnly: boolean,
  ): Promise<Uint8Array | null>;
  exportNodePdf(id: number, contentsOnly: boolean): Promise<Uint8Array | null>;
  exportRegion(
    viewportX: number,
    viewportY: number,
    scale: number,
    width: number,
    height: number,
    dpr: number,
    background: number,
  ): Promise<Uint8Array | null>;
}

export class AsyncExportTransport implements ExportTransport {
  private nextId = 0;
  private disposed = false;
  private readonly host: RenderCoreAsyncExport;

  constructor(host: RenderCoreAsyncExport) {
    this.host = host;
  }

  submit(request: ExportRequest): ExportTicket {
    if (this.disposed) throw new Error('render-core export transport is disposed');
    const id = this.nextId++;
    const result = this.run(request);
    return { id, result, cancel() {} };
  }

  dispose(): void {
    this.disposed = true;
  }

  private async run(request: ExportRequest): Promise<TransportOutcome> {
    try {
      const bytes = request.kind === 'node'
        ? await this.host.exportNode(
            request.nodeId,
            request.scale,
            request.format,
            request.quality,
            request.contentsOnly,
          )
        : request.kind === 'pdf'
          ? await this.host.exportNodePdf(request.nodeId, request.contentsOnly)
          : await this.host.exportRegion(
              request.viewportX,
              request.viewportY,
              request.scale,
              request.width,
              request.height,
              request.dpr,
              request.background,
            );
      return bytes && bytes.length > 0
        ? { kind: 'completed', bytes }
        : { kind: 'failed', detail: 'native host produced an empty export buffer' };
    } catch (error) {
      return {
        kind: 'failed',
        detail: `native host rejected the export: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
  }
}
