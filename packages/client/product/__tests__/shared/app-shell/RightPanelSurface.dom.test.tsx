import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { AppShell } from '@/shared/app-shell';

afterEach(cleanup);

describe('AppShell.RightPanel.Surface', () => {
  it('marks the single shared surface rendered by right panels', () => {
    const { container } = render(
      <AppShell.RightPanel.Surface>
        <h2>Panel content</h2>
      </AppShell.RightPanel.Surface>,
    );

    expect(screen.getByRole('heading', { name: 'Panel content' })).toBeTruthy();
    expect(
      container.querySelectorAll('[data-app-shell-right-panel-surface]'),
    ).toHaveLength(1);
  });
});
