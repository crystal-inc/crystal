import renderCoreWasm from '@repo/render-core/dist/render_core.wasm?url';

// Read the entire binary into the HTTP cache without instantiating render-core.
export async function preloadRenderCoreWasm(): Promise<void> {
  const response = await fetch(new URL(renderCoreWasm, import.meta.url));
  if (!response.ok)
    throw new Error(`render_core.wasm: HTTP ${response.status}`);
  await response.arrayBuffer();
}
