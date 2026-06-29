import { describe, it, expect, afterEach } from 'vitest';
import React, { act } from 'react';
import { cleanup, screen } from '@testing-library/react';
import { renderWithDoc } from '../../../_test-utils';
import { RouterProvider } from '@/app/router';
import { PrimaryRail } from '@/features/editor/templates/primary/PrimaryRail';
import { usePrimaryNav } from '@/features/editor/templates/primary/PrimaryNavContext';
import { PrimaryNavProvider } from '@/features/editor/templates/primary/PrimaryNavProvider';
import { useAiModeStore } from '@/features/editor/core/stores/aiMode';

afterEach(() => {
  cleanup();
  useAiModeStore.setState({ aiActive: false });
  window.history.pushState(null, '', '/');
});

/** Echoes the active view so a test can assert the rail flipped the context. */
function ViewProbe() {
  const { view } = usePrimaryNav();
  return <span data-view={view}>{view}</span>;
}

function renderRail() {
  return renderWithDoc(
    <RouterProvider>
      <PrimaryNavProvider>
        <PrimaryRail />
        <ViewProbe />
      </PrimaryNavProvider>
    </RouterProvider>,
  );
}

describe('PrimaryRail', () => {
  it('shows the blue logo when AI mode is off', async () => {
    await renderRail();
    const logo = screen.getByRole('img', { name: 'Back to workspaces' });
    expect(logo.getAttribute('src')).toContain('blue');
  });

  it('shows the pink logo when AI mode is on', async () => {
    await renderRail();
    act(() => useAiModeStore.getState().setAiActive(true));
    const logo = await screen.findByRole('img', { name: 'Back to workspaces' });
    expect(logo.getAttribute('src')).toContain('pink');
  });

  it('navigates back to the picker when the logo is clicked', async () => {
    const { user } = await renderRail();
    await user.click(screen.getByRole('button', { name: 'Back to workspaces' }));
    expect(window.location.pathname).toBe('/');
  });

  it('renders the three nav items with File active by default', async () => {
    await renderRail();
    expect(screen.getByRole('button', { name: 'File' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'Assets' }).getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByRole('button', { name: 'Variables' }).getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByText('file')).toBeTruthy();
  });

  it('switches the view when a nav item is clicked', async () => {
    const { user } = await renderRail();
    await user.click(screen.getByRole('button', { name: 'Variables' }));
    expect(screen.getByText('variables')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Variables' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'File' }).getAttribute('aria-pressed')).toBe('false');
  });
});
