/**
 * Trigger a browser file download for a piece of in-memory data — the WEB save
 * path (`createObjectURL` → transient `<a download>` → `click()` →
 * `revokeObjectURL`). This is a NO-OP inside a Tauri WKWebView, so feature code
 * (Export SVG/PNG/JPG, variables JSON, profiler dump) goes through {@link saveFile}
 * instead — the host-aware wrapper that calls this on the web and the native save
 * dialog + fs write under Tauri. Call `downloadBlob` directly only for web-only
 * downloads that never run natively.
 *
 * `data` may be a ready `Blob`, raw bytes (`Uint8Array` — e.g. render-core's
 * encoded PNG/JPG), or a string (e.g. an SVG document or JSON). When `data` is
 * not already a `Blob`, `mimeType` types the wrapping `Blob` (defaults to
 * `application/octet-stream`); it is ignored when `data` is already a `Blob`
 * (which carries its own type).
 */
export function downloadBlob(
  data: Blob | Uint8Array | string,
  filename: string,
  mimeType = 'application/octet-stream',
): void {
  const blob =
    data instanceof Blob ? data : new Blob([data as BlobPart], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
