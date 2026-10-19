import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { editorStorage, EDITOR_STORAGE_KEYS } from '@/features/editor/core/storage/editorStorage';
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

describe('canvas preferences: focus devices', () => {
  beforeEach(() => {
    vi.stubGlobal('window', { localStorage: createLocalStorageMock() });
    editorStorage.remove(EDITOR_STORAGE_KEYS.canvasPreferences);
    editorStorage.remove(EDITOR_STORAGE_KEYS.canvasAutocomplete);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('reads a stored preference without focusDevices as {} and drops non-string values', () => {
    editorStorage.set(EDITOR_STORAGE_KEYS.canvasPreferences, {
      background: { pattern: 'plain', color: '#fff' },
      autocomplete: 'off',
      focusDevices: { w1: 'ipad-pro-11', w2: 7 },
    });
    expect(readCanvasPreferences().focusDevices).toEqual({ w1: 'ipad-pro-11' });
    editorStorage.set(EDITOR_STORAGE_KEYS.canvasPreferences, {
      background: { pattern: 'plain', color: '#fff' },
    });
    expect(readCanvasPreferences().focusDevices).toEqual({});
  });

  it('persists a device per workspace without touching other preferences', () => {
    useCanvasPreferencesStore.setState(useCanvasPreferencesStore.getInitialState(), true);
    useCanvasPreferencesStore.getState().setAutocomplete('on');
    useCanvasPreferencesStore.getState().setFocusDevice('w1', 'ipad-pro-11');
    useCanvasPreferencesStore.getState().setFocusDevice('w2', 'iphone-15-pro');
    const reread = readCanvasPreferences();
    expect(reread.focusDevices).toEqual({ w1: 'ipad-pro-11', w2: 'iphone-15-pro' });
    expect(reread.autocomplete).toBe('on');
  });
});
