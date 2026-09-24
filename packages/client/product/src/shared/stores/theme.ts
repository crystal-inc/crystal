import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { Theme } from '@/shared/types/theme';

interface AppThemeState {
  theme: Theme;
  setTheme: (theme: Theme) => void;
  toggleTheme: () => void;
}

const applyThemeClass = (theme: Theme) => {
  if (typeof document === 'undefined') return;
  document.documentElement.classList.toggle('dark', theme === 'dark');
};

export const useAppThemeStore = create<AppThemeState>()(
  persist(
    (set) => ({
      theme: 'dark',
      setTheme: (theme) => {
        applyThemeClass(theme);
        set({ theme });
      },
      toggleTheme: () =>
        set((state) => {
          const next = state.theme === 'light' ? 'dark' : 'light';
          applyThemeClass(next);
          return { theme: next };
        }),
    }),
    { name: 'app-theme' },
  ),
);

useAppThemeStore.subscribe((state) => applyThemeClass(state.theme));
applyThemeClass(useAppThemeStore.getState().theme);
