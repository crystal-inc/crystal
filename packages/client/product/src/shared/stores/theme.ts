import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { Theme } from '@/shared/types/theme';

export type ThemePreference = Theme | 'system';

const systemTheme =
  typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-color-scheme: dark)')
    : null;
const resolveTheme = (preference: ThemePreference): Theme =>
  preference === 'system'
    ? systemTheme?.matches
      ? 'dark'
      : 'light'
    : preference;

interface AppThemeState {
  theme: Theme;
  preference: ThemePreference;
  setPreference: (preference: ThemePreference) => void;
  setTheme: (theme: Theme) => void;
  toggleTheme: () => void;
}

const applyThemeClass = (theme: Theme) => {
  if (typeof document === 'undefined') return;
  document.documentElement.classList.toggle('dark', theme === 'dark');
};

export const useAppThemeStore = create<AppThemeState>()(
  persist(
    (set, get) => ({
      theme: resolveTheme('system'),
      preference: 'system',
      setPreference: (preference) => {
        const theme = resolveTheme(preference);
        set({ preference, theme });
      },
      setTheme: (theme) => {
        get().setPreference(theme);
      },
      toggleTheme: () =>
        get().setPreference(get().theme === 'light' ? 'dark' : 'light'),
    }),
    {
      name: 'app-theme',
      partialize: ({ preference, theme }) => ({ preference, theme }),
      merge: (persisted, current) => {
        if (typeof persisted !== 'object' || persisted === null) return current;
        // Older installs persisted only the resolved theme.
        const stored =
          'preference' in persisted
            ? persisted.preference
            : 'theme' in persisted
              ? persisted.theme
              : current.preference;
        const preference =
          stored === 'light' || stored === 'dark' || stored === 'system'
            ? stored
            : current.preference;
        return { ...current, preference, theme: resolveTheme(preference) };
      },
    },
  ),
);

useAppThemeStore.subscribe((state) => applyThemeClass(state.theme));
applyThemeClass(useAppThemeStore.getState().theme);

const followSystemTheme = (event: MediaQueryListEvent) => {
  if (useAppThemeStore.getState().preference === 'system') {
    useAppThemeStore.setState({ theme: event.matches ? 'dark' : 'light' });
  }
};
systemTheme?.addEventListener('change', followSystemTheme);
import.meta.hot?.dispose(() =>
  systemTheme?.removeEventListener('change', followSystemTheme),
);
