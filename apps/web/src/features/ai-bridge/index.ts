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

  // Try to wire a real model client from env. If VITE_MOONSHOT_API_KEY is set,
  // install the Kimi adapter; otherwise leave the throwing nullClient as default
  // so experiments fail loudly with a clear message.
  const moonshotKey = import.meta.env.VITE_MOONSHOT_API_KEY as string | undefined;
  if (moonshotKey) {
    const { createMoonshotClient, setModelClient } = await import('@repo/ai/features/llm');
    const moonshotModel = (import.meta.env.VITE_MOONSHOT_MODEL as string | undefined) ?? 'kimi-k2.5';
    setModelClient(createMoonshotClient({ apiKey: moonshotKey, model: moonshotModel }));
    console.info(`[ai-bridge] Moonshot client active (model: ${moonshotModel}).`);
  } else {
    console.info('[ai-bridge] No VITE_MOONSHOT_API_KEY in env — experiments will hit nullClient (throws "not configured").');
  }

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
