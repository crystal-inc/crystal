import renderCoreWasm from '@repo/render-core/dist/render_core.wasm?url';

/**
 * render-core's wasm, fetched by the editor for the page preview worker: a
 * worker started from a Blob cannot resolve the module's URL against its own
 * location, so it is handed the bytes. Every call answers a buffer of its own
 * (the HTTP cache keeps a repeat cheap), which the caller may transfer.
 */
export async function loadPagePreviewWasm(): Promise<ArrayBuffer> {
  const response = await fetch(new URL(renderCoreWasm, import.meta.url));
  if (!response.ok)
    throw new Error(`render_core.wasm: HTTP ${response.status}`);
  return response.arrayBuffer();
}
