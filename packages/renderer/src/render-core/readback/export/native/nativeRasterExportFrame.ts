import type { TransportOutcome } from '../ExportTransport';
import { decodeRasterExportGeometry } from '../rasterExportGeometry';
import { decodeRasterExportStatus } from '../rasterExportStatus';

/** V1 native raster frame: version, status, geometry flag, optional 4×i32 LE, image bytes. */
export function decodeNativeRasterExportFrame(bytes: Uint8Array): TransportOutcome {
  const malformed = (): TransportOutcome => ({
    kind: 'failed', detail: 'native host returned a malformed raster export frame',
  });
  if (bytes.length < 3 || bytes[0] !== 1 || (bytes[2] !== 0 && bytes[2] !== 1))
    return malformed();
  const status = decodeRasterExportStatus(bytes[1]!);
  if (status.kind === 'outcome')
    return bytes.length === 3 && bytes[2] === 0 ? status.outcome : malformed();
  if (status.kind !== 'completed') return malformed();
  const offset = bytes[2] === 1 ? 19 : 3;
  if (bytes.length <= offset) return malformed();
  const geometry = bytes[2] === 1
    ? decodeRasterExportGeometry(bytes.subarray(3, 19))
    : undefined;
  return {
    kind: 'completed',
    // The returned artifact owns its bytes independently of the IPC response.
    bytes: bytes.slice(offset),
    ...(geometry ? { geometry } : {}),
  };
}
