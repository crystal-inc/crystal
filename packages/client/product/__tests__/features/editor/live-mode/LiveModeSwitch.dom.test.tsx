import { beforeEach, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { LiveModeSwitch } from '@/features/editor/ui/live-mode/LiveModeSwitch';
import {
  DEFAULT_CANVAS_PREFERENCES,
  useCanvasPreferencesStore,
} from '@/features/editor/core/stores/canvasPreferences';

beforeEach(() => {
  useCanvasPreferencesStore.setState(DEFAULT_CANVAS_PREFERENCES);
});

it('switches between Live and Static mode', async () => {
  const user = userEvent.setup();
  render(<LiveModeSwitch />);
  const toggle = screen.getByRole('switch', { name: 'Live mode' });
  expect(toggle.getAttribute('aria-checked')).toBe('true');

  await user.click(toggle);
  expect(toggle.getAttribute('aria-checked')).toBe('false');

  expect(useCanvasPreferencesStore.getState().programAnimation).toBe(false);

  await user.click(toggle);
  expect(useCanvasPreferencesStore.getState().programAnimation).toBe(true);
});
