import type { WorkspaceDoc } from '@repo/workspace';
import type { PresenceProvider } from '@repo/renderer';
import { setBridge } from '@repo/ai/bridge';
import { createBridge } from './bridge';
import { exposeDevHook } from './runtime/devHook';
import { setExperiments, type ExperimentMap } from './runtime/registry';

export async function setupAiBridge(
  doc: WorkspaceDoc,
  presence: PresenceProvider,
): Promise<void> {
  // For MVP1, the workspace signal stays open. A later task will wire actual
  // workspace exit (e.g., user switches docs / closes tab) into this controller.
  const controller = new AbortController();

  const bridge = createBridge(doc, presence, controller.signal);
  setBridge(bridge);

  // Try to load experiments from @repo/ai (no-op if missing — AI submodule
  // may not have shipped them yet during early dev). The import path is
  // a subpath export declared in packages/ai/package.json.
  try {
    const experimentsModule = await import('@repo/ai/experiments');
    const map = (experimentsModule as { experiments?: ExperimentMap }).experiments;
    if (map) setExperiments(map);
    exposeDevHook(window);
    console.info('[ai-bridge] AI runtime ready. window.__ai exposed.');
  } catch (e) {
    console.info('[ai-bridge] AI experiments not available yet — bridge registered without experiment loader.', e);
    // Still expose the dev hook so __ai.list() shows empty registries.
    exposeDevHook(window);
  }
}
