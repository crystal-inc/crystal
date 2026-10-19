import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  closePageTabs,
  openPageTab,
  useOpenPageTabsStore,
  visibleOpenPageIds,
} from '@/features/editor/core/stores/openPageTabs';

const PAGES = ['a', 'b', 'c', 'd'];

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
  useOpenPageTabsStore.setState({ workspaceId: null, open: null });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('visibleOpenPageIds', () => {
  it('shows every page until the reader has changed the set', () => {
    expect(visibleOpenPageIds(null, PAGES, 'a')).toEqual(PAGES);
  });

  it('shows the open pages in document order, and always the active one', () => {
    expect(visibleOpenPageIds(['c', 'a'], PAGES, 'a')).toEqual(['a', 'c']);
    expect(visibleOpenPageIds(['c'], PAGES, 'b')).toEqual(['b', 'c']);
  });

  it('drops open ids of pages that no longer exist', () => {
    expect(visibleOpenPageIds(['gone', 'b'], PAGES, 'b')).toEqual(['b']);
  });
});

describe('closePageTabs', () => {
  it('closes a background tab without moving the active page', () => {
    expect(closePageTabs(null, PAGES, 'a', ['c'])).toEqual({
      open: ['a', 'b', 'd'],
      nextActivePageId: null,
    });
  });

  it('hands the active page to the next surviving tab, else the previous one', () => {
    expect(closePageTabs(null, PAGES, 'b', ['b'])?.nextActivePageId).toBe('c');
    expect(closePageTabs(null, PAGES, 'b', ['b', 'c'])?.nextActivePageId).toBe(
      'd',
    );
    expect(closePageTabs(null, PAGES, 'd', ['d'])?.nextActivePageId).toBe('c');
  });

  it('never closes the last tab', () => {
    expect(closePageTabs(['a'], PAGES, 'a', ['a'])).toBe(null);
    expect(closePageTabs(null, PAGES, 'a', PAGES)).toBe(null);
  });
});

describe('openPageTab', () => {
  it('adds a closed page and leaves an all-open set alone', () => {
    expect(openPageTab(['a'], 'c')).toEqual(['a', 'c']);
    expect(openPageTab(['a'], 'a')).toEqual(['a']);
    expect(openPageTab(null, 'c')).toBe(null);
  });
});

describe('useOpenPageTabsStore', () => {
  it('keeps each workspace its own open set across a reload', () => {
    const store = useOpenPageTabsStore.getState();
    store.setWorkspaceId('w1');
    store.setOpen(['a']);
    useOpenPageTabsStore.getState().setWorkspaceId('w2');
    expect(useOpenPageTabsStore.getState().open).toBe(null);
    useOpenPageTabsStore.setState({ workspaceId: null, open: null });
    useOpenPageTabsStore.getState().setWorkspaceId('w1');
    expect(useOpenPageTabsStore.getState().open).toEqual(['a']);
  });
});
