import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { renderWithRouter } from '@test/_helpers/renderWithRouter';
import { ModernBenchLauncher } from '@/features/editor/bench/ModernBenchLauncher';

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});

it.each(['1k', '10k', '100k'])(
  'opens the editable %s benchmark through host navigation',
  (size) => {
    renderWithRouter(<ModernBenchLauncher />);
    fireEvent.click(screen.getByRole('button', { name: `Modern · ${size}` }));
    expect(window.location.pathname).toBe(`/bench/modern-${size}`);
  },
);

it('opens the existing effects benchmark through host navigation', () => {
  renderWithRouter(<ModernBenchLauncher />);
  fireEvent.click(screen.getByRole('button', { name: 'Effects · 2k' }));
  expect(window.location.pathname).toBe('/bench/effects-2k');
});
