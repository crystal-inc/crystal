import { bootstrapBundledFonts } from '../fonts/bootstrapBundledFonts';
import type { PreviewHost } from '@/features/workspace-preview/generation/renderWorkspacePreviewJob';
import { loadPreviewRenderCore } from './loadPreviewRenderCore';

/**
 * The editor-owned browser renderer adapter used by background workspace
 * previews. Keeping this at the editor boundary makes the preview's dependency
 * on the WebGL/WASM host and bundled font bus explicit without promoting either
 * browser concern into a generic shared module.
 */
export async function loadEditorRenderCoreForPreview(
  canvas: HTMLCanvasElement,
): Promise<PreviewHost> {
  await bootstrapBundledFonts();
  return loadPreviewRenderCore(canvas);
}
