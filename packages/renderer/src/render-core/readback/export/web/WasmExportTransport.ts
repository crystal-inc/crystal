import type {
  ExportRequest,
  ExportTicket,
  ExportTransport,
  TransportOutcome,
} from '../ExportTransport';
import { copyWasmExportBuffer } from '../result';
import { decodeRasterExportGeometry } from '../rasterExportGeometry';
import { decodePdfTerminalStatus } from '../pdfTerminalStatus';
import { decodeRasterExportStatus } from '../rasterExportStatus';
import { EXPORT_FORMAT_CODE } from '../types';
import { ExportStepScheduler } from './ExportStepScheduler';

export interface RenderCoreExportExports {
  /** `textWorkingBytes`: the export's text-layout budget; 0 = render-core's default. */
  _export_node(
    id: number,
    scale: number,
    format: number,
    quality: number,
    contentsOnly: number,
    textWorkingBytes: number,
  ): number;
  /** Optional on older modules; timed and raw exports fail explicitly without it. */
  _export_node_at?(
    id: number,
    scale: number,
    format: number,
    quality: number,
    contentsOnly: number,
    textWorkingBytes: number,
    timeS: number,
  ): number;
  /** Optional on older modules; selection export fails explicitly when unavailable. */
  _export_selection?(
    idsPtr: number,
    idsLen: number,
    scale: number,
    format: number,
    quality: number,
    contentsOnly: number,
    textWorkingBytes: number,
    // The final window of a fitted preview.
    ...window: [] | [left: number, top: number, width: number, height: number]
  ): number;
  _malloc?(bytes: number): number;
  _free?(ptr: number): void;
  _export_region(
    viewportX: number,
    viewportY: number,
    scale: number,
    width: number,
    height: number,
    dpr: number,
    background: number,
    textWorkingBytes: number,
  ): number;
  _export_region_png?(
    viewportX: number,
    viewportY: number,
    scale: number,
    width: number,
    height: number,
    dpr: number,
    textWorkingBytes: number,
  ): number;
  _export_step(): number;
  _export_status(id: number): number;
  _export_cancel(id: number): void;
  _export_take(id: number): number;
  _export_take_len(): number;
  _export_take_geometry(): number;
  _export_node_pdf(id: number, contentsOnly: number): number;
  _export_node_pdf_begin(id: number, contentsOnly: number): number;
  _export_node_pdf_job_status(id: number): number;
  _export_node_pdf_take(id: number): number;
  _export_node_pdf_cancel(id: number): void;
  _export_node_pdf_status(): number;
  _export_node_pdf_len(): number;
  _export_node_pdf_report(): number;
  _export_node_pdf_report_len(): number;
  HEAPU8: Uint8Array;
}

export interface ExportScheduler {
  schedule(step: () => void): void;
  dispose(): void;
}

interface PendingRequest {
  readonly resolve: (outcome: TransportOutcome) => void;
  readonly kind: 'raster' | 'pdf';
  cancelSent: boolean;
}

function unsignedWasmRequestId(rawId: number): number | null {
  if (!Number.isInteger(rawId) || rawId < -0x80000000 || rawId > 0xffffffff) {
    return null;
  }
  return rawId >>> 0;
}

export class WasmExportTransport implements ExportTransport {
  private readonly pending = new Map<number, PendingRequest>();
  private disposed = false;
  private readonly mod: RenderCoreExportExports;
  private readonly scheduler: ExportScheduler;

  constructor(
    mod: RenderCoreExportExports,
    scheduler: ExportScheduler = new ExportStepScheduler(),
  ) {
    this.mod = mod;
    this.scheduler = scheduler;
  }

  submit(request: ExportRequest): ExportTicket {
    if (this.disposed)
      throw new Error('render-core export transport is disposed');
    if (request.kind === 'pdf') return this.submitPdf(request);

    const id =
      request.kind === 'node'
        ? this.submitNode(request)
        : request.kind === 'selection'
          ? this.submitSelection(request)
          : this.submitRegion(request);
    if (!Number.isSafeInteger(id) || id < 0 || this.pending.has(id)) {
      throw new Error(
        `render-core returned an invalid export request id (${id})`,
      );
    }

    let resolve!: (outcome: TransportOutcome) => void;
    const result = new Promise<TransportOutcome>((next) => {
      resolve = next;
    });
    const pending: PendingRequest = {
      resolve,
      kind: 'raster',
      cancelSent: false,
    };
    this.pending.set(id, pending);
    this.schedulePump();

    return {
      id,
      result,
      cancel: () => {
        if (pending.cancelSent || !this.pending.has(id)) return;
        try {
          this.cancelAccepted(id, pending);
          this.settleFromStatus(id, pending);
        } catch (error) {
          this.failAccepted(id, pending, 'cancellation', error);
        }
      },
    };
  }

  private submitNode(
    request: Extract<ExportRequest, { kind: 'node' }>,
  ): number {
    const { nodeId, scale, format, quality } = request;
    const contentsOnly = request.contentsOnly ? 1 : 0;
    // The editor's exports keep render-core's default text budget (0).
    if (request.timeS === undefined && format !== EXPORT_FORMAT_CODE.rgba)
      return this.mod._export_node(
        nodeId,
        scale,
        format,
        quality,
        contentsOnly,
        0,
      );
    if (typeof this.mod._export_node_at !== 'function')
      throw new Error('render-core timed export is unavailable');
    return this.mod._export_node_at(
      nodeId,
      scale,
      format,
      quality,
      contentsOnly,
      0,
      request.timeS ?? 0,
    );
  }

  private submitRegion(
    request: Extract<ExportRequest, { kind: 'region' }>,
  ): number {
    const { viewportX, viewportY, scale, width, height, dpr } = request;
    const textWorkingBytes = request.textWorkingBytes ?? 0;
    if (request.format === 'png') {
      if (typeof this.mod._export_region_png !== 'function')
        throw new Error('render-core transparent region export is unavailable');
      return this.mod._export_region_png(
        viewportX,
        viewportY,
        scale,
        width,
        height,
        dpr,
        textWorkingBytes,
      );
    }
    if (typeof this.mod._export_region !== 'function')
      throw new Error('render-core region export is unavailable');
    return this.mod._export_region(
      viewportX,
      viewportY,
      scale,
      width,
      height,
      dpr,
      request.background,
      textWorkingBytes,
    );
  }

  private submitSelection(
    request: Extract<ExportRequest, { kind: 'selection' }>,
  ): number {
    const mod = this.mod;
    if (!mod._export_selection || !mod._malloc || !mod._free)
      throw new Error('render-core selection export is unavailable');
    if (
      request.nodeIds.length === 0 ||
      request.nodeIds.length > 32 ||
      request.nodeIds.some(
        (id) => !Number.isInteger(id) || id < 0 || id > 0xffffffff,
      )
    )
      throw new Error('invalid render-core selection roots');
    const byteLength = request.nodeIds.length * 4;
    const ptr = mod._malloc(byteLength);
    if (!Number.isSafeInteger(ptr) || ptr <= 0)
      throw new Error('render-core selection allocation failed');
    try {
      if (ptr + byteLength > mod.HEAPU8.byteLength)
        throw new Error('render-core selection allocation exceeds heap');
      const view = new DataView(
        mod.HEAPU8.buffer,
        mod.HEAPU8.byteOffset + ptr,
        byteLength,
      );
      request.nodeIds.forEach((id, index) =>
        view.setUint32(index * 4, id, true),
      );
      return mod._export_selection(
        ptr,
        request.nodeIds.length,
        request.scale,
        request.format,
        request.quality,
        request.contentsOnly ? 1 : 0,
        0,
        ...(request.previewWindow ?? ([] as const)),
      );
    } finally {
      mod._free(ptr);
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.scheduler.dispose();
    for (const [id, pending] of [...this.pending]) {
      try {
        this.cancelAccepted(id, pending);
        this.settleFromStatus(id, pending);
      } catch {
        try {
          this.retire(id);
        } catch {
          // Disposal still settles every local ticket after both addressed
          // cleanup operations were attempted against a disappearing host.
        }
      }
      if (this.pending.has(id)) this.settle(id, pending, { kind: 'cancelled' });
    }
  }

  /**
   * The degradation report render-core published for the export just produced.
   * Empty on any doubt: a report is a rider on the export, never a reason for
   * one to fail.
   */
  private readReport(): string {
    try {
      const bytes = copyWasmExportBuffer(
        this.mod,
        this.mod._export_node_pdf_report(),
        this.mod._export_node_pdf_report_len(),
      );
      return bytes ? new TextDecoder().decode(bytes) : '';
    } catch {
      return '';
    }
  }

  private submitPdf(
    request: Extract<ExportRequest, { kind: 'pdf' }>,
  ): ExportTicket {
    const rawId = this.mod._export_node_pdf_begin(
      request.nodeId,
      request.contentsOnly ? 1 : 0,
    );
    const id = unsignedWasmRequestId(rawId);
    if (id === null || this.pending.has(id)) {
      throw new Error(
        `render-core returned an invalid PDF export request id (${rawId})`,
      );
    }
    let resolve!: (outcome: TransportOutcome) => void;
    const result = new Promise<TransportOutcome>((next) => {
      resolve = next;
    });
    const pending: PendingRequest = { resolve, kind: 'pdf', cancelSent: false };
    this.pending.set(id, pending);
    this.schedulePump();
    return {
      id,
      result,
      cancel: () => {
        if (pending.cancelSent || !this.pending.has(id)) return;
        this.cancelAccepted(id, pending);
        this.settle(id, pending, { kind: 'cancelled' });
      },
    };
  }

  private schedulePump(): void {
    if (!this.disposed && this.pending.size > 0)
      this.scheduler.schedule(this.pump);
  }

  private readonly pump = (): void => {
    if (this.disposed || this.pending.size === 0) return;
    try {
      this.mod._export_step();
      for (const [id, pending] of [...this.pending])
        this.settleFromStatus(id, pending);
      this.schedulePump();
    } catch (error) {
      for (const [id, pending] of [...this.pending]) {
        this.failAccepted(id, pending, 'step', error);
      }
    }
  };

  private settleFromStatus(id: number, pending: PendingRequest): void {
    if (pending.kind === 'pdf') {
      this.settlePdfFromStatus(id, pending);
      return;
    }
    const status = decodeRasterExportStatus(this.mod._export_status(id));
    switch (status.kind) {
      case 'pending':
        return;
      case 'completed': {
        const ptr = this.mod._export_take(id);
        const len = this.mod._export_take_len();
        const bytes = copyWasmExportBuffer(this.mod, ptr, len);
        const geometryPtr = this.mod._export_take_geometry();
        const geometryBytes =
          geometryPtr === 0
            ? null
            : copyWasmExportBuffer(this.mod, geometryPtr, 16);
        if (geometryPtr !== 0 && geometryBytes === null)
          throw new Error(
            'render-core produced an invalid export geometry pointer',
          );
        const geometry = geometryBytes
          ? decodeRasterExportGeometry(geometryBytes)
          : undefined;
        // The legacy-named getters describe the immediately preceding raster or PDF take.
        const reportJson = this.readReport();
        this.settle(
          id,
          pending,
          bytes
            ? {
                kind: 'completed',
                bytes,
                ...(geometry ? { geometry } : {}),
                ...(reportJson && reportJson !== '[]' ? { reportJson } : {}),
              }
            : {
                kind: 'failed',
                detail:
                  'render-core produced an empty buffer or invalid pointer',
              },
        );
        return;
      }
      case 'outcome':
        this.retire(id);
        this.settle(id, pending, status.outcome);
        return;
      case 'unknown':
      default:
        this.failAccepted(
          id,
          pending,
          'status',
          new Error('render-core lost the addressed export request'),
        );
    }
  }

  private settlePdfFromStatus(id: number, pending: PendingRequest): void {
    const code = this.mod._export_node_pdf_job_status(id);
    if (code === 1 || code === 2) return;
    const terminal = decodePdfTerminalStatus(code);
    if (terminal.kind === 'completed') {
      const ptr = this.mod._export_node_pdf_take(id);
      const bytes = copyWasmExportBuffer(
        this.mod,
        ptr,
        this.mod._export_node_pdf_len(),
      );
      const reportJson = this.readReport();
      this.settle(
        id,
        pending,
        bytes
          ? { kind: 'completed', bytes, reportJson }
          : {
              kind: 'failed',
              detail: 'render-core produced an empty PDF buffer',
            },
      );
      return;
    }
    if (terminal.kind === 'error') {
      this.mod._export_node_pdf_take(id);
      this.settle(id, pending, {
        ...terminal.outcome,
        reportJson: this.readReport(),
      });
      return;
    }
    this.failAccepted(
      id,
      pending,
      'PDF status',
      new Error('render-core lost the PDF export'),
    );
  }

  private settle(
    id: number,
    pending: PendingRequest,
    outcome: TransportOutcome,
  ): void {
    if (this.pending.get(id) !== pending) return;
    this.pending.delete(id);
    pending.resolve(outcome);
  }

  private cancelAccepted(id: number, pending: PendingRequest): void {
    if (pending.cancelSent) return;
    pending.cancelSent = true;
    if (pending.kind === 'pdf') this.mod._export_node_pdf_cancel(id);
    else this.mod._export_cancel(id);
  }

  private retire(id: number): void {
    const pending = this.pending.get(id);
    if (pending?.kind === 'pdf') {
      this.mod._export_node_pdf_take(id);
      this.mod._export_node_pdf_len();
    } else {
      this.mod._export_take(id);
      this.mod._export_take_len();
    }
  }

  private failAccepted(
    id: number,
    pending: PendingRequest,
    operation: string,
    error: unknown,
  ): void {
    try {
      this.cancelAccepted(id, pending);
    } catch {
      // Reclamation below is still worth attempting when cancellation itself
      // cannot reach a disappearing host.
    }
    try {
      this.retire(id);
    } catch {
      // Local settlement must not strand the caller when the host is already
      // unavailable; both addressed cleanup operations were attempted first.
    }
    this.settle(id, pending, {
      kind: 'failed',
      detail: `render-core export ${operation} failed: ${error instanceof Error ? error.message : String(error)}`,
    });
  }
}
