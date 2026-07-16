/**
 * Decode a `data:` URL body to raw bytes — base64 (`;base64,`) or a
 * percent-encoded text body. Returns null on a malformed URL (no comma).
 *
 * Shared by every importer that lowers a `BaseNode`'s inline image `src`
 * data-URL back into the content-addressed asset store (`SourceImportIR.assets`):
 * web-import (`convertWebLayersToSourceIR`) and figma-import
 * (`convertFigmaTreeToSourceIR`) both decode here so there is ONE data-URL
 * decoder in the app, and their staged bytes hash identically.
 */
export function dataUrlToBytes(src: string): Uint8Array | null {
  const comma = src.indexOf(',');
  if (comma === -1) return null;
  const meta = src.slice(5, comma); // after "data:"
  const body = src.slice(comma + 1);
  if (meta.includes('base64')) {
    const binary = atob(body);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }
  const decoded = decodeURIComponent(body);
  const bytes = new Uint8Array(decoded.length);
  for (let i = 0; i < decoded.length; i += 1) bytes[i] = decoded.charCodeAt(i);
  return bytes;
}
