import type { PreviewHost } from '@/features/workspace-preview/generation/renderWorkspacePreviewJob';
import {
  createPreviewRenderCoreHost,
  type PreviewCanvas,
} from './previewRenderCoreHost';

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
  const createModule = (await import('@repo/render-core/dist/render_core.js'))
    .default;
  return createPreviewRenderCoreHost(canvas, createModule);
}
