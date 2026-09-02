import '@/styles/index.css';
import { afterEach, describe, expect, it } from 'vitest';
import { createStateProvider } from '@/features/editor/core/engine/stateProvider';
import { useAppThemeStore } from '@/shared/stores/theme';

afterEach(() => {
  useAppThemeStore.getState().setTheme('light');
});

describe('CanvasStateProvider theme', () => {
  it('feeds the approved selection blue to the renderer in both themes', () => {
    const provider = createStateProvider();

    useAppThemeStore.getState().setTheme('light');
    expect(provider.getTheme().selectionColor).toBe(0x2f5bffff);

    useAppThemeStore.getState().setTheme('dark');
    expect(provider.getTheme().selectionColor).toBe(0x2f5bffff);
  });
});
