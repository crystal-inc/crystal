import type { TransportOutcome } from '../ExportTransport';
import { decodeRasterExportGeometry } from '../rasterExportGeometry';
import { decodeRasterExportStatus } from '../rasterExportStatus';

/** V1: header, optional geometry, pixels. V2 inserts a length-prefixed report before pixels. */
export function decodeNativeRasterExportFrame(
  bytes: Uint8Array,
): TransportOutcome {
  const malformed = (): TransportOutcome => ({
    kind: 'failed',
    detail: 'native host returned a malformed raster export frame',
  });
  if (
    bytes.length < 3 ||
    (bytes[0] !== 1 && bytes[0] !== 2) ||
    (bytes[2] !== 0 && bytes[2] !== 1)
  )
    return malformed();
  const status = decodeRasterExportStatus(bytes[1]!);
  if (status.kind === 'outcome')
    return bytes[0] === 1 && bytes.length === 3 && bytes[2] === 0
      ? status.outcome
      : malformed();
  if (status.kind !== 'completed') return malformed();
  let offset = bytes[2] === 1 ? 19 : 3;
  if (bytes.length <= offset) return malformed();
  const geometry =
    bytes[2] === 1
      ? decodeRasterExportGeometry(bytes.subarray(3, 19))
      : undefined;
  let reportJson: string | undefined;
  if (bytes[0] === 2) {
    if (bytes.length < offset + 4) return malformed();
    const reportLength = new DataView(
      bytes.buffer,
      bytes.byteOffset + offset,
      4,
    ).getUint32(0, true);
    offset += 4;
    if (reportLength === 0 || reportLength >= bytes.length - offset)
      return malformed();
    reportJson = new TextDecoder().decode(
      bytes.subarray(offset, offset + reportLength),
    );
    offset += reportLength;
  }
  return {
    kind: 'completed',
    ...(reportJson ? { reportJson } : {}),
    // The returned artifact owns its bytes independently of the IPC response.
    bytes: bytes.slice(offset),
    ...(geometry ? { geometry } : {}),
  };
}
