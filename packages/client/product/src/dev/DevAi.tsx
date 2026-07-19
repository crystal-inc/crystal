import '@repo/ai/experiments';

import { create } from 'zustand';
import { AiDevPanel } from '@repo/ai/devPanel';
import { installAi, type AiProviders, type WorkspaceSurface } from '@repo/ai';
import { AutocompleteExperiment } from '@repo/ai/experiments/autocomplete/AutocompleteExperiment';
import { WorkspacePrefsSchema } from '@repo/ai/experiments/autocomplete/schemas';
import { commandRegistry, runExperiment, stopExperiment } from '@repo/ai/runtime';
import { useMountEffect } from '@repo/shared/react';
import { env } from '@/env';
import { subscribePreviewActive } from '@/features/editor/core/preview/previewActiveChannel';

export const DEV_AI_BUNDLE_SENTINEL = 'GLAZE_DEV_AI_EXPERIMENTS';

const defaultAutocompletePrefs = WorkspacePrefsSchema.parse({});

interface DevAiPreviewState {
  ghostVisible: boolean;
  setGhostVisible(visible: boolean): void;
}

const useDevAiPreviewStore = create<DevAiPreviewState>((set) => ({
  ghostVisible: false,
  setGhostVisible: (ghostVisible) =>
    set((state) =>
      state.ghostVisible === ghostVisible
        ? state
        : { ghostVisible, setGhostVisible: state.setGhostVisible },
    ),
}));

let activeSessionCleanup: (() => void) | null = null;

export async function startDevAi(
  surface: WorkspaceSurface,
  signal: AbortSignal,
): Promise<void> {
  if (signal.aborted) return;

  activeSessionCleanup?.();

  const installHandle = installAi(surface, { providers: providersFromEnv() });
  let runId: string | null = null;
  let disposed = false;
  const cleanup = (): void => {
    if (disposed) return;
    disposed = true;
    if (activeSessionCleanup === cleanup) activeSessionCleanup = null;
    // `runExperiment` installs its active entry before its promise resolves.
    // Stopping by experiment id therefore also closes the narrow abort window
    // before `runId` has been assigned locally.
    stopExperiment(runId ?? 'autocomplete');
    installHandle.dispose();
  };
  activeSessionCleanup = cleanup;
  signal.addEventListener('abort', cleanup, { once: true });
  if (signal.aborted) {
    cleanup();
    return;
  }

  try {
    runId = await runExperiment('autocomplete');
    if (signal.aborted) cleanup();
  } catch (error) {
    cleanup();
    if (!signal.aborted) {
      console.error('[autocomplete] failed to start:', error);
    }
  }
}

export function DevAi() {
  const ghostVisible = useDevAiPreviewStore((state) => state.ghostVisible);

  useMountEffect(() =>
    subscribePreviewActive(useDevAiPreviewStore.getState().setGhostVisible),
  );

  return (
    <>
      <span hidden data-dev-ai-bundle={DEV_AI_BUNDLE_SENTINEL} />
      <AiDevPanel />
      <AutocompleteExperiment
        prefs={defaultAutocompletePrefs}
        onPrefsChange={() => {}}
        workspaceId="demo"
        ghostVisible={ghostVisible}
        canvasFocused
        onAccept={() =>
          commandRegistry.emit('accept', undefined, { experimentName: 'autocomplete' })
        }
        onDismiss={() =>
          commandRegistry.emit('dismiss', undefined, { experimentName: 'autocomplete' })
        }
      />
    </>
  );
}

function providersFromEnv(): AiProviders {
  const providers: AiProviders = {};
  if (env.VITE_MOONSHOT_API_KEY) providers.moonshot = { apiKey: env.VITE_MOONSHOT_API_KEY };
  if (env.VITE_ANTHROPIC_API_KEY) providers.anthropic = { apiKey: env.VITE_ANTHROPIC_API_KEY };
  if (env.VITE_OPENAI_API_KEY) providers.openai = { apiKey: env.VITE_OPENAI_API_KEY };
  if (env.VITE_GOOGLE_API_KEY) providers.google = { apiKey: env.VITE_GOOGLE_API_KEY };
  return providers;
}
