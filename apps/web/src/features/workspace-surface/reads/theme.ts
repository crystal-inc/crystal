import { useAppThemeStore } from '@/shared/stores/theme';

export function createThemeReads() {
  return {
    async getTheme(): Promise<'light' | 'dark'> {
      return useAppThemeStore.getState().theme;
    },
  };
}
