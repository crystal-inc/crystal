import { setAutocompleteTransport } from '@/features/canvas-autocomplete/runtime/transport';
import { useCanvasPreferencesStore } from '@/features/editor/core/stores/canvasPreferences';

export interface E2EAutocompleteCompletion {
  readonly text: string;
}

export function parseE2EAutocompleteCompletion(
  serialized: string,
): E2EAutocompleteCompletion {
  const value: unknown = JSON.parse(serialized);
  if (
    value === null ||
    typeof value !== 'object' ||
    typeof (value as { text?: unknown }).text !== 'string'
  ) {
    throw new Error('E2E autocomplete completion requires a text string');
  }
  return { text: (value as { text: string }).text };
}

/**
 * Installs a provider that answers every request with k identical copies of
 * `payload.text`, so voting always agrees and the ghost is deterministic, and
 * switches the autocomplete preference on so the runtime mounts.
 */
export function stageE2EAutocompleteCompletion(
  payload: E2EAutocompleteCompletion,
): void {
  const text = payload.text;
  setAutocompleteTransport({
    async complete(input) {
      return {
        completions: Array.from({ length: input.k }, () => ({
          text,
          finishReason: 'stop' as const,
          latencyMs: 1,
        })),
        timings: { totalMs: 1, providerMs: 1 },
      };
    },
    async report() {},
  });
  useCanvasPreferencesStore.getState().setAutocomplete('on');
}

/** Restores the API transport; the preference itself is reset with the editor storage baseline. */
export function clearE2EAutocompleteCompletion(): void {
  setAutocompleteTransport(null);
}
