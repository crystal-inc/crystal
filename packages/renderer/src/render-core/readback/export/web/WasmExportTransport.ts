import type {
  ExportRequest,
  ExportTicket,
  ExportTransport,
  TransportOutcome,
} from '../ExportTransport';
import { copyWasmExportBuffer } from '../result';
import { ExportStepScheduler } from './ExportStepScheduler';

export interface RenderCoreExportExports {
  _export_node(
    id: number,
    scale: number,
    format: number,
    quality: number,
    contentsOnly: number,
  ): number;
  _export_region(
    viewportX: number,
    viewportY: number,
    scale: number,
    width: number,
    height: number,
    dpr: number,
    background: number,
  ): number;
  _export_step(): number;
  _export_status(id: number): number;
  _export_cancel(id: number): void;
  _export_take(id: number): number;
  _export_take_len(): number;
  _export_node_pdf(id: number, contentsOnly: number): number;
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
  cancelSent: boolean;
}

const STATUS_UNKNOWN = 0;
const STATUS_QUEUED = 1;
const STATUS_ACTIVE = 2;
const STATUS_COMPLETED = 3;
const STATUS_REJECTED = 4;
const STATUS_CANCELLED = 5;
const STATUS_FAILED = 6;
const STATUS_RESOURCE_LIMIT = 7;
const STATUS_SCENE_CYCLE = 8;

export class WasmExportTransport implements ExportTransport {
  private readonly pending = new Map<number, PendingRequest>();
  private disposed = false;
  private nextImmediateId = -1;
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
    if (this.disposed) throw new Error('render-core export transport is disposed');
    if (request.kind === 'pdf') return this.submitPdf(request);

    if (request.kind === 'region' && typeof this.mod._export_region !== 'function') {
      throw new Error('render-core region export is unavailable');
    }
    const id = request.kind === 'node'
      ? this.mod._export_node(
          request.nodeId,
          request.scale,
          request.format,
          request.quality,
          request.contentsOnly ? 1 : 0,
        )
      : this.mod._export_region(
          request.viewportX,
          request.viewportY,
          request.scale,
          request.width,
          request.height,
          request.dpr,
          request.background,
        );
    if (!Number.isSafeInteger(id) || id < 0 || this.pending.has(id)) {
      throw new Error(`render-core returned an invalid export request id (${id})`);
    }

    let resolve!: (outcome: TransportOutcome) => void;
    const result = new Promise<TransportOutcome>((next) => {
      resolve = next;
    });
    const pending: PendingRequest = { resolve, cancelSent: false };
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
   * Empty on any doubt — a report is a rider on the export, never a reason for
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

  private submitPdf(request: Extract<ExportRequest, { kind: 'pdf' }>): ExportTicket {
    const id = this.nextImmediateId--;
    let outcome: TransportOutcome;
    try {
      const ptr = this.mod._export_node_pdf(request.nodeId, request.contentsOnly ? 1 : 0);
      switch (this.mod._export_node_pdf_status()) {
        case STATUS_COMPLETED: {
          const len = this.mod._export_node_pdf_len();
          const bytes = copyWasmExportBuffer(this.mod, ptr, len);
          // Read in the same call: the buffer holds the report for the export just
          // produced, and a later call would describe a different one.
          const reportJson = this.readReport();
          outcome = bytes
            ? { kind: 'completed', bytes, reportJson }
            : { kind: 'failed', detail: 'render-core produced an empty PDF buffer' };
          break;
        }
        case STATUS_RESOURCE_LIMIT:
          outcome = {
            kind: 'resource-limit',
            limit: 'scene',
            detail: 'render-core PDF scene walk exceeded its export limit',
          };
          break;
        case STATUS_SCENE_CYCLE:
          outcome = {
            kind: 'failed',
            detail: 'render-core PDF export scene contains a cycle',
          };
          break;
        case STATUS_FAILED:
          outcome = { kind: 'failed', detail: 'render-core PDF export failed' };
          break;
        default:
          outcome = {
            kind: 'failed',
            detail: 'render-core PDF export returned an unknown terminal status',
          };
      }
    } catch (error) {
      outcome = {
        kind: 'failed',
        detail: `render-core PDF export failed: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
    return { id, result: Promise.resolve(outcome), cancel() {} };
  }

  private schedulePump(): void {
    if (!this.disposed && this.pending.size > 0) this.scheduler.schedule(this.pump);
  }

  private readonly pump = (): void => {
    if (this.disposed || this.pending.size === 0) return;
    try {
      this.mod._export_step();
      for (const [id, pending] of [...this.pending]) this.settleFromStatus(id, pending);
      this.schedulePump();
    } catch (error) {
      for (const [id, pending] of [...this.pending]) {
        this.failAccepted(id, pending, 'step', error);
      }
    }
  };

  private settleFromStatus(id: number, pending: PendingRequest): void {
    switch (this.mod._export_status(id)) {
      case STATUS_QUEUED:
      case STATUS_ACTIVE:
        return;
      case STATUS_COMPLETED: {
        const ptr = this.mod._export_take(id);
        const len = this.mod._export_take_len();
        const bytes = copyWasmExportBuffer(this.mod, ptr, len);
        this.settle(
          id,
          pending,
          bytes
            ? { kind: 'completed', bytes }
            : { kind: 'failed', detail: 'render-core produced an empty buffer or invalid pointer' },
        );
        return;
      }
      case STATUS_REJECTED:
        this.retire(id);
        this.settle(id, pending, { kind: 'rejected' });
        return;
      case STATUS_CANCELLED:
        this.retire(id);
        this.settle(id, pending, { kind: 'cancelled' });
        return;
      case STATUS_FAILED:
        this.retire(id);
        this.settle(id, pending, { kind: 'failed', detail: 'render-core export failed' });
        return;
      case STATUS_RESOURCE_LIMIT:
        this.retire(id);
        this.settle(id, pending, {
          kind: 'resource-limit',
          limit: 'scene',
          detail: 'render-core scene walk exceeded its export limit',
        });
        return;
      case STATUS_SCENE_CYCLE:
        this.retire(id);
        this.settle(id, pending, {
          kind: 'failed',
          detail: 'render-core export scene contains a cycle',
        });
        return;
      case STATUS_UNKNOWN:
      default:
        this.failAccepted(
          id,
          pending,
          'status',
          new Error('render-core lost the addressed export request'),
        );
    }
  }

  private settle(id: number, pending: PendingRequest, outcome: TransportOutcome): void {
    if (this.pending.get(id) !== pending) return;
    this.pending.delete(id);
    pending.resolve(outcome);
  }

  private cancelAccepted(id: number, pending: PendingRequest): void {
    if (pending.cancelSent) return;
    pending.cancelSent = true;
    this.mod._export_cancel(id);
  }

  private retire(id: number): void {
    this.mod._export_take(id);
    this.mod._export_take_len();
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
