import '@repo/ai/experiments';

import { create } from 'zustand';
import { AiDevPanel } from '@repo/ai/devPanel';
import { installAi, type AiProviders, type WorkspaceSurface } from '@repo/ai';
import { AutocompleteExperiment } from '@repo/ai/experiments/autocomplete/AutocompleteExperiment';
import { WorkspacePrefsSchema } from '@repo/ai/experiments/autocomplete/schemas';
import {
  commandRegistry,
  listActiveRuns,
  runExperiment,
  stopExperiment,
} from '@repo/ai/runtime';
import { useMountEffect } from '@repo/shared/react';
import { env } from '@/env';
import { subscribePreviewActive } from '@/features/editor/core/preview/previewActiveChannel';

export const DEV_AI_BUNDLE_SENTINEL = 'CRYSTAL_DEV_AI_EXPERIMENTS';

/** The AI dev panel + autocomplete harness are opt-in: they overlay the editor,
 *  so they stay off in a plain dev build until `VITE_AI_DEV_PANEL=true`. */
const SHOW_DEV_AI_CONTROLS =
  import.meta.env.DEV && env.VITE_AI_DEV_PANEL === 'true';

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
const AUTOCOMPLETE_EXPERIMENT_ID = 'autocomplete';
const REPLACEMENT_POLL_MS = 10;
const REPLACEMENT_TIMEOUT_MS = 5_000;

export async function startDevAi(
  surface: WorkspaceSurface,
  signal: AbortSignal,
): Promise<void> {
  if (signal.aborted) return;

  activeSessionCleanup?.();

  const supersessionController = new AbortController();
  let installHandle: ReturnType<typeof installAi> | null = null;
  let runId: string | null = null;
  let runRequested = false;
  let disposed = false;
  const cleanup = (): void => {
    if (disposed) return;
    disposed = true;
    if (activeSessionCleanup === cleanup) activeSessionCleanup = null;
    supersessionController.abort();
    signal.removeEventListener('abort', cleanup);
    // `runExperiment` installs its active entry before its promise resolves.
    // Stopping by experiment id therefore also closes the narrow abort window
    // before `runId` has been assigned locally.
    if (runRequested) stopExperiment(runId ?? AUTOCOMPLETE_EXPERIMENT_ID);
    installHandle?.dispose();
  };
  activeSessionCleanup = cleanup;
  signal.addEventListener('abort', cleanup, { once: true });
  if (signal.aborted) {
    cleanup();
    return;
  }

  try {
    await waitForExperimentInactive(
      AUTOCOMPLETE_EXPERIMENT_ID,
      signal,
      supersessionController.signal,
    );
    if (disposed || signal.aborted || supersessionController.signal.aborted) {
      cleanup();
      return;
    }

    installHandle = installAi(surface, { providers: providersFromEnv() });
    if (disposed || signal.aborted || supersessionController.signal.aborted) {
      cleanup();
      return;
    }

    runRequested = true;
    runId = await runExperiment(AUTOCOMPLETE_EXPERIMENT_ID);
    if (signal.aborted) cleanup();
  } catch (error) {
    const cancelled = signal.aborted || supersessionController.signal.aborted;
    cleanup();
    if (!cancelled) {
      console.error('[autocomplete] failed to start:', error);
    }
  }
}

async function waitForExperimentInactive(
  experimentId: string,
  callerSignal: AbortSignal,
  supersessionSignal: AbortSignal,
): Promise<void> {
  const deadline = Date.now() + REPLACEMENT_TIMEOUT_MS;
  throwIfCancelled(callerSignal, supersessionSignal);

  while (listActiveRuns().some((run) => run.experimentId === experimentId)) {
    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) {
      throw new Error(
        `[autocomplete] replacement timed out after ${REPLACEMENT_TIMEOUT_MS}ms`,
      );
    }
    await abortableDelay(
      Math.min(REPLACEMENT_POLL_MS, remainingMs),
      callerSignal,
      supersessionSignal,
    );
  }

  throwIfCancelled(callerSignal, supersessionSignal);
}

function abortableDelay(
  delayMs: number,
  callerSignal: AbortSignal,
  supersessionSignal: AbortSignal,
): Promise<void> {
  return new Promise((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const cleanup = (): void => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      callerSignal.removeEventListener('abort', onAbort);
      supersessionSignal.removeEventListener('abort', onAbort);
    };
    const onAbort = (): void => {
      cleanup();
      reject(new DOMException('Dev AI session cancelled', 'AbortError'));
    };
    const onElapsed = (): void => {
      cleanup();
      resolve();
    };

    if (callerSignal.aborted || supersessionSignal.aborted) {
      onAbort();
      return;
    }
    callerSignal.addEventListener('abort', onAbort, { once: true });
    supersessionSignal.addEventListener('abort', onAbort, { once: true });
    timer = setTimeout(onElapsed, delayMs);
  });
}

function throwIfCancelled(
  callerSignal: AbortSignal,
  supersessionSignal: AbortSignal,
): void {
  if (callerSignal.aborted || supersessionSignal.aborted) {
    throw new DOMException('Dev AI session cancelled', 'AbortError');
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
      {SHOW_DEV_AI_CONTROLS && (
        <>
          <AiDevPanel />
          <AutocompleteExperiment
            prefs={defaultAutocompletePrefs}
            onPrefsChange={() => {}}
            workspaceId="demo"
            ghostVisible={ghostVisible}
            canvasFocused
            onAccept={() =>
              commandRegistry.emit('accept', undefined, {
                experimentName: 'autocomplete',
              })
            }
            onDismiss={() =>
              commandRegistry.emit('dismiss', undefined, {
                experimentName: 'autocomplete',
              })
            }
          />
        </>
      )}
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
