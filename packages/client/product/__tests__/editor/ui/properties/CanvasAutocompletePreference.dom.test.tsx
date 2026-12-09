import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { renderWithDoc } from '../../../_test-utils';
import { CanvasAutocompletePreference } from '@/features/editor/ui/properties/sections/CanvasAutocompletePreference';
import { useCanvasPreferencesStore } from '@/features/editor/core/stores/canvasPreferences';

afterEach(() => {
  cleanup();
  useCanvasPreferencesStore.getState().setAutocomplete('off');
});

describe('CanvasAutocompletePreference', () => {
  it('toggles the autocomplete setting through a labelled switch', async () => {
    const { user } = await renderWithDoc(<CanvasAutocompletePreference />);
    const toggle = screen.getByRole<HTMLInputElement>('checkbox', {
      name: 'Canvas autocomplete',
    });
    expect(toggle.checked).toBe(false);
    await user.click(toggle);
    expect(useCanvasPreferencesStore.getState().autocomplete).toBe('on');
    expect(toggle.checked).toBe(true);
  });
});
