import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { Theme, ThemePreference } from '@/shared/types/theme';
import { decodeStoredThemePreference } from './compatibility/theme/index';

export type { ThemePreference } from '@/shared/types/theme';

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
        const preference = decodeStoredThemePreference(
          persisted,
          current.preference,
        );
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
