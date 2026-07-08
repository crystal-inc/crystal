/**
 * Trigger a browser file download for a piece of in-memory data.
 *
 * The `createObjectURL` → transient `<a download>` → `click()` → `revokeObjectURL`
 * idiom was duplicated inline in `features/variables/.../importExport.ts` and
 * `features/editor/devtools/profiler/RenderProfilerOverlay.tsx`; this is the one
 * shared helper both now call (and the Export feature's SVG/PNG/JPG downloads).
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
