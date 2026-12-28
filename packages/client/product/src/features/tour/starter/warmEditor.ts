import { getClientHost } from '@/platform';
import { bootstrapBundledFonts } from '@/features/editor/core/fonts/bootstrapBundledFonts';
import { preloadRenderCoreModule } from '@/features/editor/core/render-core/loadPreviewRenderCore';
import { preloadRenderCoreWasm } from '@/features/editor/core/render-core/preloadRenderCoreWasm';

/**
 * Fetches what the editor's first open waits for, while an onboarding is still open: the bundled
 * fonts and, on a web host, render-core's code and wasm (kept by the module and HTTP caches).
 * Best effort: the editor loads each again itself if this fails.
 */
export function warmEditor(): void {
  bootstrapBundledFonts().catch(() => undefined);
  if (getClientHost().renderer?.kind !== 'wasm') return;
  Promise.all([preloadRenderCoreModule(), preloadRenderCoreWasm()]).catch(
    () => undefined,
  );
}
