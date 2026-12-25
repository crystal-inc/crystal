import type { PreviewHost } from '@/features/workspace-preview/generation/renderWorkspacePreviewJob';
import {
  createPreviewRenderCoreHost,
  type PreviewCanvas,
} from './previewRenderCoreHost';

/** render-core's generated module, loaded on demand (the module cache keeps one copy). */
function importRenderCoreModule() {
  return import('@repo/render-core/dist/render_core.js');
}

/**
 * Create the isolated WebGL/WASM host used only to bake workspace cards.
 *
 * The visible editor renderer is selected by ClientHost and can be native Metal.
 * Preview owns a separate canvas, so it must not ask that visible-host selector
 * for a WASM implementation. render-core's module is loaded on demand.
 */
export async function loadPreviewRenderCore(
  canvas: PreviewCanvas,
): Promise<PreviewHost> {
  const createModule = (await importRenderCoreModule()).default;
  return createPreviewRenderCoreHost(canvas, createModule);
}

/**
 * Fetch render-core's module ahead of its first use, without instantiating it.
 * Best effort: a later load fetches it again if this fails.
 */
export async function preloadRenderCoreModule(): Promise<void> {
  await importRenderCoreModule();
}
