import { afterEach, describe, expect, it } from 'vitest';
import {
  clearE2EAutocompleteCompletion,
  parseE2EAutocompleteCompletion,
  stageE2EAutocompleteCompletion,
} from '@/features/e2e-fixtures/autocompleteTransport';
import {
  apiAutocompleteTransport,
  getAutocompleteTransport,
} from '@/features/canvas-autocomplete/runtime/transport';
import { useCanvasPreferencesStore } from '@/features/editor/core/stores/canvasPreferences';

afterEach(() => {
  clearE2EAutocompleteCompletion();
  useCanvasPreferencesStore.getState().setAutocomplete('off');
});

describe('E2E autocomplete transport', () => {
  it('answers every request with k copies of the staged text and restores the API transport on clear', async () => {
    stageE2EAutocompleteCompletion(
      parseE2EAutocompleteCompletion(
        JSON.stringify({ text: '<Rect id="g" x={0} y={0} w={1} h={1} />\n' }),
      ),
    );
    expect(useCanvasPreferencesStore.getState().autocomplete).toBe('on');
    const response = await getAutocompleteTransport().complete(
      {
        workspaceId: 'w',
        requestId: 'r',
        shape: 'insert',
        prompt: 'P',
        suffix: 'S',
        k: 3,
      },
      new AbortController().signal,
    );
    expect(response.completions).toHaveLength(3);
    expect(
      response.completions.every(
        (c) => c.text.includes('id="g"') && c.finishReason === 'stop',
      ),
    ).toBe(true);
    clearE2EAutocompleteCompletion();
    expect(getAutocompleteTransport()).toBe(apiAutocompleteTransport);
  });

  it('rejects a payload without a text string', () => {
    expect(() => parseE2EAutocompleteCompletion('{"nope":1}')).toThrow(/text/);
  });
});
