import type { TransportOutcome } from '../ExportTransport';
import { decodePdfTerminalStatus } from '../pdfTerminalStatus';

/**
 * A native host's PDF export answer, `[status u8][report_len u32 LE][report JSON][pdf]`, as
 * the transport outcome it stands for. The main canvas's `export_node_pdf` and a detached
 * session's `detached_renderer_export_node_pdf` answer in this one frame, so the report always
 * travels with the bytes it describes and no hard failure collapses to an empty buffer.
 */
export function decodeNativePdfExportFrame(value: unknown): TransportOutcome {
  const framed = bytesFrom(value);
  const unframed = framed ? unframe(framed) : null;
  if (!unframed)
    return {
      kind: 'failed',
      detail: 'native host returned a malformed PDF response',
    };
  const terminal = decodePdfTerminalStatus(unframed.status);
  if (terminal.kind === 'completed')
    return unframed.bytes.length > 0
      ? {
          kind: 'completed',
          bytes: unframed.bytes,
          reportJson: unframed.reportJson,
        }
      : { kind: 'failed', detail: 'native host produced an empty PDF buffer' };
  return terminal.kind === 'error'
    ? { ...terminal.outcome, reportJson: unframed.reportJson }
    : {
        kind: 'failed',
        detail: 'native host PDF export returned an unknown terminal status',
      };
}

function bytesFrom(value: unknown): Uint8Array | null {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value))
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  return null;
}

function unframe(framed: Uint8Array): {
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
