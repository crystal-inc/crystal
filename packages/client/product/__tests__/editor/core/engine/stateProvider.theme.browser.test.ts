import '@/styles/index.css';
import { afterEach, describe, expect, it } from 'vitest';
import { createStateProvider } from '@/features/editor/core/engine/stateProvider';
import { useCanvasPreferencesStore } from '@/features/editor/core/stores/canvasPreferences';
import { useAppThemeStore } from '@/shared/stores/theme';
import { DEFAULT_WORK_SURFACE_COLOR } from '@/shared/work-surface';

afterEach(() => {
  useAppThemeStore.getState().setTheme('light');
  useCanvasPreferencesStore
    .getState()
    .setBackground({ color: DEFAULT_WORK_SURFACE_COLOR });
});

describe('CanvasStateProvider theme', () => {
  it('feeds the brand’s blue to the renderer, a lighter step of it on a dark canvas', () => {
    const provider = createStateProvider();

    useAppThemeStore.getState().setTheme('light');
    expect(provider.getTheme().selectionColor).toBe(0x1336c4ff);

    useAppThemeStore.getState().setTheme('dark');
    expect(provider.getTheme().selectionColor).toBe(0x6b8affff);
  });

  it('updates the live renderer when the saved canvas default changes theme', () => {
    const provider = createStateProvider();
    useCanvasPreferencesStore.getState().setBackground({ color: '#f8f8f8' });
    const { setTheme } = useAppThemeStore.getState();
    setTheme('light');
    expect(provider.getTheme().background).toBe(0xf8f8f8);
    setTheme('dark');
    expect(provider.getTheme()).toMatchObject({
      canvasColor: '#242424',
      background: 0x242424,
    });
    setTheme('light');
    expect(provider.getTheme().background).toBe(0xf8f8f8);
  });
});
