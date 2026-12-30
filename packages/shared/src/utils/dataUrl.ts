import { RASTER_MIME_TYPE, sniffRasterFormat } from './rasterHeader';
import { bytesToBase64 } from './bytesToBase64';

/**
 * Decode a `data:` URL body to raw bytes: base64 (`;base64,`) or a
 * percent-encoded text body.
 *
 * Shared by every importer that lowers a `BaseNode`'s inline image `src`
 * data-URL back into the content-addressed asset store (`SourceImportIR.assets`):
 * web-import (`convertWebLayersToSourceIR`) and figma-import
 * (`convertFigmaTreeToSourceIR`) both decode here so there is ONE data-URL
 * decoder in the app, and their staged bytes hash identically.
 *
 * Never throws: a malformed URL (wrong scheme, missing `,`, invalid base64,
 * broken percent-encoding) returns a tagged `err` carrying a human-readable
 * reason, so callers can surface a typed, node-located diagnostic instead of
 * crashing the whole import (`atob` throws on an out-of-alphabet payload).
 */
export type DataUrlDecodeResult =
  | { readonly ok: true; readonly bytes: Uint8Array }
  | { readonly ok: false; readonly reason: string };

export function encodeImageDataUrl(bytes: Uint8Array): string {
  return `data:${detectImageMime(bytes)};base64,${bytesToBase64(bytes)}`;
}

/** How far into a file its `<svg` may start, past a licence comment or a list of entities. */
const SVG_HEAD_BYTES = 4096;

function detectImageMime(bytes: Uint8Array): string {
  const format = sniffRasterFormat(bytes);
  if (format) return RASTER_MIME_TYPE[format];
  const head = new TextDecoder().decode(bytes.subarray(0, SVG_HEAD_BYTES));
  if (head.includes('<svg')) return 'image/svg+xml';
  return 'image/png';
}

export function decodeDataUrl(src: string): DataUrlDecodeResult {
  if (!src.startsWith('data:')) {
    return { ok: false, reason: 'not a data: URL' };
  }
  const comma = src.indexOf(',');
  if (comma === -1) {
    return { ok: false, reason: 'malformed data URL (missing "," separator)' };
  }
  const meta = src.slice(5, comma); // after "data:"
  const body = src.slice(comma + 1);

  if (meta.includes('base64')) {
    let binary: string;
    try {
      binary = atob(body);
    } catch {
      return {
        ok: false,
        reason: 'malformed data URL (invalid base64 payload)',
      };
    }
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return { ok: true, bytes };
  }

  let decoded: string;
  try {
    decoded = decodeURIComponent(body);
  } catch {
    return {
      ok: false,
      reason: 'malformed data URL (invalid percent-encoding)',
    };
  }
  const bytes = new Uint8Array(decoded.length);
  for (let i = 0; i < decoded.length; i += 1) bytes[i] = decoded.charCodeAt(i);
  return { ok: true, bytes };
}
