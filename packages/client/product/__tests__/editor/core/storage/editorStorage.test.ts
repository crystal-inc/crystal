import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  editorStorage,
  EDITOR_STORAGE_KEYS,
} from '@/features/editor/core/storage/editorStorage';

/**
 * Runs in the node project (no DOM), so `window` is absent by default — stub a
 * minimal in-memory `window.localStorage` so the seam has a backing store.
 */
function createLocalStorageMock() {
  const store = new Map<string, string>();
  return {
    store,
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => void store.set(k, String(v)),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
  };
}

describe('editorStorage', () => {
  let mock: ReturnType<typeof createLocalStorageMock>;

  beforeEach(() => {
    mock = createLocalStorageMock();
    vi.stubGlobal('window', { localStorage: mock });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('round-trips a string value through set/get', () => {
    editorStorage.set(EDITOR_STORAGE_KEYS.sidebarView, 'tokens');
    expect(editorStorage.get(EDITOR_STORAGE_KEYS.sidebarView, 'file')).toBe(
      'tokens',
    );
  });

  it('round-trips structured values (numbers)', () => {
    editorStorage.set(EDITOR_STORAGE_KEYS.sidebarWidth, 320);
    expect(editorStorage.get(EDITOR_STORAGE_KEYS.sidebarWidth, 240)).toBe(320);
  });

  it('returns the fallback when the key is missing', () => {
    expect(editorStorage.get('missing-key', 'fallback')).toBe('fallback');
  });

  it('returns the fallback when the stored JSON is corrupt', () => {
    mock.store.set('editor:sidebarView', '{not-valid-json');
    expect(editorStorage.get(EDITOR_STORAGE_KEYS.sidebarView, 'file')).toBe(
      'file',
    );
  });

  it('namespaces every key under the `editor:` prefix', () => {
    editorStorage.set(EDITOR_STORAGE_KEYS.sidebarView, 'tokens');
    expect(mock.store.has('editor:sidebarView')).toBe(true);
    expect(mock.store.has('sidebarView')).toBe(false);
  });

  it('stores the canvas accessibility preference under its exact key', () => {
    editorStorage.set(EDITOR_STORAGE_KEYS.canvasAccessibility, true);
    expect(mock.store.get('editor:canvasAccessibility')).toBe('true');
  });

  it('removes a stored value', () => {
    editorStorage.set(EDITOR_STORAGE_KEYS.sidebarView, 'assets');
    editorStorage.remove(EDITOR_STORAGE_KEYS.sidebarView);
    expect(editorStorage.get(EDITOR_STORAGE_KEYS.sidebarView, 'file')).toBe(
      'file',
    );
    expect(mock.store.has('editor:sidebarView')).toBe(false);
  });

  it('falls back without a window (SSR safe)', () => {
    vi.stubGlobal('window', undefined);
    expect(editorStorage.get(EDITOR_STORAGE_KEYS.sidebarView, 'file')).toBe(
      'file',
    );
    expect(() =>
      editorStorage.set(EDITOR_STORAGE_KEYS.sidebarView, 'tokens'),
    ).not.toThrow();
    expect(() =>
      editorStorage.remove(EDITOR_STORAGE_KEYS.sidebarView),
    ).not.toThrow();
  });
});
