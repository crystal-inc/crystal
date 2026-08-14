import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { AppShell } from '@/shared/app-shell';

afterEach(cleanup);

describe('AppShell.RightPanel.Surface', () => {
  it('fills its available panel height by default', () => {
    const { container } = render(
      <AppShell.RightPanel.Surface>
        <h2>Panel content</h2>
      </AppShell.RightPanel.Surface>,
    );

    expect(screen.getByRole('heading', { name: 'Panel content' })).toBeTruthy();
    const surfaces = container.querySelectorAll<HTMLElement>(
      '[data-app-shell-right-panel-surface]',
    );

    expect(surfaces).toHaveLength(1);
    expect(surfaces[0]?.classList.contains('h-full')).toBe(true);
  });

  it('can hug its content up to the available panel height', () => {
    const { container } = render(
      <AppShell.RightPanel.Surface height='content'>
        <h2>Short panel content</h2>
      </AppShell.RightPanel.Surface>,
    );

    const surface = container.querySelector<HTMLElement>(
      '[data-app-shell-right-panel-surface]',
    );

    expect(surface?.classList.contains('relative')).toBe(true);
    expect(surface?.classList.contains('h-fit')).toBe(true);
    expect(surface?.classList.contains('max-h-full')).toBe(true);
    expect(surface?.classList.contains('h-full')).toBe(false);
  });
});
