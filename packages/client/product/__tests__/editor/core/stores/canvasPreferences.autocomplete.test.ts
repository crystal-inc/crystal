import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  editorStorage,
  EDITOR_STORAGE_KEYS,
} from '@/features/editor/core/storage/editorStorage';
import {
  readCanvasPreferences,
  useCanvasPreferencesStore,
} from '@/features/editor/core/stores/canvasPreferences';

/** The node project has no `window`; give `editorStorage` an in-memory backing store. */
function createLocalStorageMock() {
  const store = new Map<string, string>();
  return {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => void store.set(k, String(v)),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
  };
}

describe('canvas preferences: autocomplete', () => {
  beforeEach(() => {
    vi.stubGlobal('window', { localStorage: createLocalStorageMock() });
    editorStorage.remove(EDITOR_STORAGE_KEYS.canvasPreferences);
    editorStorage.remove(EDITOR_STORAGE_KEYS.canvasAutocomplete);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('defaults to off with edit propagation ready when autocomplete is enabled', () => {
    const prefs = readCanvasPreferences();
    expect(prefs.autocomplete).toBe('off');
    expect(prefs.autocompletePropagation).toBe(true);
  });

  it('migrates the old disabled measurement flag and preserves a new explicit opt-out', () => {
    editorStorage.set(EDITOR_STORAGE_KEYS.canvasPreferences, {
      background: { pattern: 'plain', color: '#fafafa' },
      autocomplete: 'on',
      autocompletePropagation: false,
    });
    expect(readCanvasPreferences().autocompletePropagation).toBe(true);
    useCanvasPreferencesStore.getState().setAutocompletePropagation(false);
    expect(readCanvasPreferences().autocompletePropagation).toBe(false);
  });

  it('migrates the legacy jev/local mode to on once and removes the old key', () => {
    editorStorage.set(EDITOR_STORAGE_KEYS.canvasAutocomplete, 'jev');
    expect(readCanvasPreferences().autocomplete).toBe('on');
    expect(
      editorStorage.get<unknown>(EDITOR_STORAGE_KEYS.canvasAutocomplete, null),
    ).toBeNull();
    // The migrated value survives the next read, now that the legacy key is gone.
    expect(readCanvasPreferences().autocomplete).toBe('on');
    editorStorage.set(EDITOR_STORAGE_KEYS.canvasAutocomplete, 'off');
    expect(readCanvasPreferences().autocomplete).toBe('off');
  });

  it('migrates the legacy local mode to on', () => {
    editorStorage.set(EDITOR_STORAGE_KEYS.canvasAutocomplete, 'local');
    expect(readCanvasPreferences().autocomplete).toBe('on');
  });

  it('persists the setting and the propagation flag', () => {
    useCanvasPreferencesStore.getState().setAutocomplete('on');
    useCanvasPreferencesStore.getState().setAutocompletePropagation(true);
    const stored = editorStorage.get<{
      autocomplete: string;
      autocompletePropagation: boolean;
    } | null>(EDITOR_STORAGE_KEYS.canvasPreferences, null);
    expect(stored?.autocomplete).toBe('on');
    expect(stored?.autocompletePropagation).toBe(true);
    expect(readCanvasPreferences().autocomplete).toBe('on');
    expect(readCanvasPreferences().autocompletePropagation).toBe(true);
    useCanvasPreferencesStore.getState().setAutocomplete('off');
    useCanvasPreferencesStore.getState().setAutocompletePropagation(false);
  });
});
