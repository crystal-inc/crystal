import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { Theme, BackgroundOptions } from '@/features/editor/core/types/theme';

interface ThemeState {
  theme: Theme;
  background: BackgroundOptions;
  setTheme: (theme: Theme) => void;
  toggleTheme: () => void;
  setBackgroundPattern: (pattern: BackgroundOptions['pattern']) => void;
  setBackgroundColor: (color: string) => void;
}

const applyThemeClass = (theme: Theme) => {
  document.documentElement.classList.toggle('dark', theme === 'dark');
};

export const useThemeStore = create<ThemeState>()(
  persist(
    (set) => ({
      theme: 'light',
      background: {
        pattern: 'dotted',
        color: '',
      },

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

      setBackgroundPattern: (pattern) =>
        set((state) => ({ background: { ...state.background, pattern } })),

      setBackgroundColor: (color) =>
        set((state) => ({ background: { ...state.background, color } })),
    }),
    {
      name: 'designer-theme',
    },
  ),
);

// Apply theme class on every change + initial rehydration
useThemeStore.subscribe((state) => applyThemeClass(state.theme));
applyThemeClass(useThemeStore.getState().theme);
