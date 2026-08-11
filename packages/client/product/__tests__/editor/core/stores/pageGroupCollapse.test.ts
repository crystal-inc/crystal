import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  EDITOR_STORAGE_KEYS,
  editorStorage,
} from '@/features/editor/core/storage/editorStorage';
import { usePageGroupCollapseStore } from '@/features/editor/core/stores/pageGroupCollapse';

function createLocalStorageMock() {
  const store = new Map<string, string>();
  return {
    getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
    setItem: (key: string, value: string) => void store.set(key, String(value)),
    removeItem: (key: string) => void store.delete(key),
    clear: () => store.clear(),
  };
}

beforeEach(() => {
  vi.stubGlobal('window', { localStorage: createLocalStorageMock() });
  usePageGroupCollapseStore.setState({ workspaceId: null, collapsed: {} });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('page group collapse store', () => {
  it('defaults an unknown group to expanded', () => {
    expect(usePageGroupCollapseStore.getState().collapsed.g1).toBeUndefined();
  });

  it('persists collapsed state under the active workspace', () => {
    usePageGroupCollapseStore.getState().setWorkspaceId('w1');
    usePageGroupCollapseStore.getState().setCollapsed('g1', true);

    expect(usePageGroupCollapseStore.getState().collapsed.g1).toBe(true);
    expect(
      editorStorage.get(
        EDITOR_STORAGE_KEYS.pageGroupCollapse,
        {} as Record<string, unknown>,
      ),
    ).toEqual({ w1: { g1: true } });
  });

  it('loads one workspace without exposing another workspace state', () => {
    editorStorage.set(EDITOR_STORAGE_KEYS.pageGroupCollapse, {
      w1: { g1: true },
      w2: { g9: true },
    });

    usePageGroupCollapseStore.getState().setWorkspaceId('w1');

    expect(usePageGroupCollapseStore.getState().collapsed).toEqual({
      g1: true,
    });
  });

  it('preserves another workspace while writing', () => {
    editorStorage.set(EDITOR_STORAGE_KEYS.pageGroupCollapse, {
      w2: { g9: true },
    });
    usePageGroupCollapseStore.getState().setWorkspaceId('w1');

    usePageGroupCollapseStore.getState().toggle('g1');

    expect(
      editorStorage.get(
        EDITOR_STORAGE_KEYS.pageGroupCollapse,
        {} as Record<string, unknown>,
      ),
    ).toEqual({ w2: { g9: true }, w1: { g1: true } });
  });

  it('drops non-boolean entries from a stored workspace map', () => {
    editorStorage.set(EDITOR_STORAGE_KEYS.pageGroupCollapse, {
      w1: { g1: 'yes' },
    });

    usePageGroupCollapseStore.getState().setWorkspaceId('w1');

    expect(usePageGroupCollapseStore.getState().collapsed).toEqual({});
  });

  it('degrades to expanded when the stored root is corrupt', () => {
    editorStorage.set(EDITOR_STORAGE_KEYS.pageGroupCollapse, 'corrupt');

    expect(() =>
      usePageGroupCollapseStore.getState().setWorkspaceId('w1'),
    ).not.toThrow();
    expect(usePageGroupCollapseStore.getState().collapsed).toEqual({});
  });
});
