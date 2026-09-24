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
  it('feeds the approved selection blue to the renderer in both themes', () => {
    const provider = createStateProvider();

    useAppThemeStore.getState().setTheme('light');
    expect(provider.getTheme().selectionColor).toBe(0x2f5bffff);

    useAppThemeStore.getState().setTheme('dark');
    expect(provider.getTheme().selectionColor).toBe(0x2f5bffff);
  });

  it('feeds the lighter dark canvas color to the native renderer', () => {
    useCanvasPreferencesStore
      .getState()
      .setBackground({ color: DEFAULT_WORK_SURFACE_COLOR });
    useAppThemeStore.getState().setTheme('dark');

    expect(createStateProvider().getTheme()).toMatchObject({
      canvasColor: '#242424',
      background: 0x242424,
    });
  });
});
