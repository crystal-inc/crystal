import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EmptyCanvasIntro } from '@/features/editor/ui/empty-canvas/EmptyCanvasIntro';
import { useAppThemeStore } from '@/shared/stores/theme';

beforeEach(() => {
  useAppThemeStore.getState().setTheme('dark');
});

afterEach(() => {
  cleanup();
});

describe('EmptyCanvasIntro', () => {
  it('dims the decorative mark in dark mode and follows theme changes', () => {
    const { container } = render(<EmptyCanvasIntro />);
    const mark = container.querySelector('svg');
    expect(mark?.style.color).toBe('rgb(65, 65, 65)');

    act(() => useAppThemeStore.getState().setTheme('light'));
    expect(mark?.style.color).toBe('rgb(242, 243, 245)');
  });
});
