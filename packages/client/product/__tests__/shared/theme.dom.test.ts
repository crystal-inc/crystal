import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.removeItem('app-theme');
  vi.resetModules();
});

async function loadTheme(dark = false) {
  let change: ((event: { matches: boolean }) => void) | undefined;
  const media = {
    matches: dark,
    addEventListener: vi.fn((_type, listener) => {
      change = listener;
    }),
    removeEventListener: vi.fn(),
  };
  vi.stubGlobal('matchMedia', () => media);
  const { useAppThemeStore } = await import('@/shared/stores/theme');
  return {
    store: useAppThemeStore,
    change: (matches: boolean) => change?.({ matches }),
  };
}

describe('App theme preference', () => {
  it.each([
    [false, 'light'],
    [true, 'dark'],
  ] as const)(
    'starts on System and follows a %s OS dark mode when nothing was saved',
    async (dark, theme) => {
      const { store } = await loadTheme(dark);
      expect(store.getState().preference).toBe('system');
      expect(store.getState().theme).toBe(theme);
      expect(document.documentElement.classList.contains('dark')).toBe(dark);
    },
  );


  it('follows system changes only while System is selected', async () => {
    const { store, change } = await loadTheme();
    store.getState().setPreference('system');
    expect(store.getState().theme).toBe('light');
    change(true);
    expect(store.getState().theme).toBe('dark');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    store.getState().setTheme('light');
    change(true);
    expect(store.getState().theme).toBe('light');
    expect(store.getState().preference).toBe('light');
    expect(document.documentElement.classList.contains('dark')).toBe(false);
  });

  it('preserves a previously saved light theme without a preference field', async () => {
    localStorage.setItem(
      'app-theme',
      JSON.stringify({ state: { theme: 'light' }, version: 0 }),
    );
    const { store } = await loadTheme(true);
    expect(store.getState().theme).toBe('light');
    expect(store.getState().preference).toBe('light');
  });

  it('resolves a persisted system choice against the current OS theme', async () => {
    localStorage.setItem(
      'app-theme',
      JSON.stringify({
        state: { preference: 'system', theme: 'light' },
        version: 0,
      }),
    );
    const { store } = await loadTheme(true);
    expect(store.getState().theme).toBe('dark');
    expect(store.getState().preference).toBe('system');
  });
});
