import type {
  ExportRequest,
  ExportTicket,
  ExportTransport,
  TransportOutcome,
} from '../ExportTransport';
import { decodePdfTerminalStatus } from '../pdfTerminalStatus';
import { parseRasterExportGeometry } from '../rasterExportGeometry';

export type NativeExportInvoke = (
  command: string,
  args?: unknown,
) => Promise<unknown>;

export interface NativeExportTransportOptions {
  /** Ordered with frame and resource mutations; used for short begins and direct PDF. */
  orderedInvoke: NativeExportInvoke;
  /** Flush host-local scene buffers and require their successful application. */
  prepare?(): Promise<void>;
  /** Independent Tauri dispatch lane used by wait and addressed cancellation. */
  invoke: NativeExportInvoke;
  /** Latches the owning native host when IPC reports that its render thread died. */
  onHostDead?: (reason: string) => void;
}

interface PendingExport {
  remoteId: number | null;
  cancelled: boolean;
  done: boolean;
  remoteCleanup: Promise<void> | null;
}

function bytesFrom(value: unknown): Uint8Array | null {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  if (Array.isArray(value) && value.every((item) => Number.isInteger(item))) {
    return Uint8Array.from(value as number[]);
  }
  return null;
}

function errorDetail(prefix: string, error: unknown): string {
  return `${prefix}: ${error instanceof Error ? error.message : String(error)}`;
}

function isHostDeadError(error: unknown): boolean {
  const detail = error instanceof Error ? error.message : String(error);
  return detail.trim().toLowerCase() === 'host dead';
}

function remoteOutcome(value: unknown): TransportOutcome {
  if (!value || typeof value !== 'object' || !('kind' in value)) {
    return {
      kind: 'failed',
      detail: 'native host returned a malformed export outcome',
    };
  }
  const outcome = value as {
    kind: unknown;
    bytes?: unknown;
    geometry?: unknown;
    limit?: unknown;
    detail?: unknown;
  };
  switch (outcome.kind) {
    case 'completed': {
      const bytes = bytesFrom(outcome.bytes);
      return bytes && bytes.length > 0
        ? { kind: 'completed', bytes: bytes.slice(), ...(outcome.geometry === undefined ? {} : { geometry: parseRasterExportGeometry(outcome.geometry) }) }
        : {
            kind: 'failed',
            detail: 'native host produced an empty export buffer',
          };
    }
    case 'rejected':
      return { kind: 'rejected' };
    case 'cancelled':
      return { kind: 'cancelled' };
    case 'failed':
      return {
        kind: 'failed',
        detail:
          typeof outcome.detail === 'string'
            ? outcome.detail
            : 'native host failed the export request',
      };
    case 'resourceLimit':
      return (outcome.limit === 'scene' || outcome.limit === 'bytes') &&
        typeof outcome.detail === 'string'
        ? {
            kind: 'resource-limit',
            limit: outcome.limit,
            detail: outcome.detail,
          }
        : {
            kind: 'failed',
            detail: 'native host returned a malformed resource-limit outcome',
          };
    case 'sceneCycle':
      return {
        kind: 'failed',
        detail:
          typeof outcome.detail === 'string'
            ? outcome.detail
            : 'render-core export scene contains a cycle',
      };
    default:
      return {
        kind: 'failed',
        detail: 'native host returned an unknown export outcome',
      };
  }
}

/**
 * Split the native host's framed PDF response:
 * `[status: u8][report_len: u32 LE][report JSON, utf-8][pdf bytes]`.
 *
 * One call carries both because the report describes THAT export — a second
 * round trip could only describe a different one. `null` when the frame is too
 * short to be one, which the caller reads as an empty export rather than
 * guessing at the split.
 */
function unframePdfExport(framed: Uint8Array): {
  readonly status: number;
  readonly reportJson: string;
  readonly bytes: Uint8Array;
} | null {
  if (framed.byteLength < 5) return null;
  const view = new DataView(
    framed.buffer,
    framed.byteOffset,
    framed.byteLength,
  );
  const status = view.getUint8(0);
  const reportLen = view.getUint32(1, true);
  const bodyStart = 5 + reportLen;
  if (bodyStart > framed.byteLength) return null;
  return {
    status,
    reportJson: new TextDecoder().decode(framed.subarray(5, bodyStart)),
    bytes: framed.slice(bodyStart),
  };
}

export class NativeExportTransport implements ExportTransport {
  private readonly orderedInvoke: NativeExportInvoke;
  private readonly prepare: (() => Promise<void>) | undefined;
  private readonly invoke: NativeExportInvoke;
  private readonly onHostDead: ((reason: string) => void) | undefined;
  private readonly pending = new Set<PendingExport>();
  private nextLocalId = 0;
  private disposed = false;
  private hostDeadReported = false;

  constructor(options: NativeExportTransportOptions) {
    this.orderedInvoke = options.orderedInvoke;
    this.prepare = options.prepare;
    this.invoke = options.invoke;
    this.onHostDead = options.onHostDead;
  }

  submit(request: ExportRequest, validate?: () => void): ExportTicket {
    if (this.disposed)
      throw new Error('render-core export transport is disposed');
    if (request.kind === 'pdf') return this.submitPdf(request, validate);

    const localId = this.nextLocalId++;
    const pending: PendingExport = {
      remoteId: null,
      cancelled: false,
      done: false,
      remoteCleanup: null,
    };
    this.pending.add(pending);
    const result = this.runRaster(request, pending, validate).finally(() => {
      pending.done = true;
      this.pending.delete(pending);
    });
    return {
      id: localId,
      result,
      cancel: () => this.cancel(pending),
    };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const pending of this.pending) this.cancel(pending);
  }

  private async runRaster(
    request: Exclude<ExportRequest, { kind: 'pdf' }>,
    pending: PendingExport,
    validate?: () => void,
  ): Promise<TransportOutcome> {
    try {
      if (this.prepare) await this.prepare();
      if (this.disposed || pending.cancelled) return { kind: 'cancelled' };
      validate?.();
      const remote =
        request.kind === 'node'
          ? await this.orderedInvoke('begin_export_node', {
              id: request.nodeId,
              scale: request.scale,
              format: request.format,
              quality: request.quality,
              contentsOnly: request.contentsOnly,
            })
          : request.kind === 'selection'
          ? await this.orderedInvoke('begin_export_selection', {
              nodeIds: [...request.nodeIds],
              scale: request.scale,
              format: request.format,
              quality: request.quality,
              contentsOnly: request.contentsOnly,
            })
          : await this.orderedInvoke('begin_export_region', {
              viewportX: request.viewportX,
              viewportY: request.viewportY,
              scale: request.scale,
              width: request.width,
              height: request.height,
              dpr: request.dpr,
              backgroundRgb: request.background,
              ...(request.format === 'png' && { transparent: true }),
            });
      if (!Number.isSafeInteger(remote) || (remote as number) < 0) {
        return {
          kind: 'failed',
          detail: `native host returned an invalid export id (${String(remote)})`,
        };
      }
      pending.remoteId = remote as number;
      if (pending.cancelled) void this.cleanupRemote(pending);
      const outcome = await this.invoke('await_export', {
        id: pending.remoteId,
      });
      return remoteOutcome(outcome);
    } catch (error) {
      this.reportHostDeath(error);
      if (pending.remoteId !== null) await this.cleanupRemote(pending);
      return {
        kind: 'failed',
        detail: errorDetail('native host rejected the export', error),
      };
    }
  }

  private submitPdf(
    request: Extract<ExportRequest, { kind: 'pdf' }>,
    validate?: () => void,
  ): ExportTicket {
    const id = this.nextLocalId++;
    const begin = (): Promise<unknown> => {
      if (this.disposed)
        throw new Error('render-core export transport is disposed');
      validate?.();
      return this.orderedInvoke('export_node_pdf', {
        id: request.nodeId,
        contentsOnly: request.contentsOnly,
      });
    };
    const started = this.prepare ? this.prepare().then(begin) : begin();
    const result = started.then<TransportOutcome, TransportOutcome>(
      (value) => {
        const framed = bytesFrom(value);
        const unframed = framed ? unframePdfExport(framed) : null;
        if (!unframed) {
          return {
            kind: 'failed',
            detail: 'native host returned a malformed PDF response',
          };
        }
        const terminal = decodePdfTerminalStatus(unframed.status);
        if (terminal.kind === 'completed') {
          return unframed.bytes.length > 0
            ? {
                kind: 'completed',
                bytes: unframed.bytes,
                reportJson: unframed.reportJson,
              }
            : {
                kind: 'failed',
                detail: 'native host produced an empty PDF buffer',
              };
        }
        return terminal.kind === 'error'
          ? { ...terminal.outcome, reportJson: unframed.reportJson }
          : {
              kind: 'failed',
              detail:
                'native host PDF export returned an unknown terminal status',
            };
      },
      (error) => {
        this.reportHostDeath(error);
        return {
          kind: 'failed',
          detail: errorDetail('native host rejected the PDF export', error),
        };
      },
    );
    return { id, result, cancel() {} };
  }

  private cancel(pending: PendingExport): void {
    if (pending.cancelled || pending.done) return;
    pending.cancelled = true;
    if (pending.remoteId !== null) void this.cleanupRemote(pending);
  }

  private cleanupRemote(pending: PendingExport): Promise<void> {
    if (pending.remoteCleanup) return pending.remoteCleanup;
    if (pending.remoteId === null) return Promise.resolve();
    pending.remoteCleanup = this.invoke('cancel_export', {
      id: pending.remoteId,
    }).then(
      () => undefined,
      () => {
        // Best effort: the concurrent await carries the authoritative terminal state.
      },
    );
    return pending.remoteCleanup;
  }

  private reportHostDeath(error: unknown): void {
    if (this.hostDeadReported || !isHostDeadError(error)) return;
    this.hostDeadReported = true;
    this.onHostDead?.(errorDetail('native export transport', error));
  }
}
