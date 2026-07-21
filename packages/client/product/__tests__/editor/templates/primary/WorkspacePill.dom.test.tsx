import { describe, it, expect, afterEach } from 'vitest';
import React, { act } from 'react';
import { cleanup, screen } from '@testing-library/react';
import { renderWithDoc } from '../../../_test-utils';
import { RouterProvider } from '@/navigation/RouterProvider';
import { WorkspacePill } from '@/features/editor/templates/primary/shell/WorkspacePill';
import { PanelsCollapsedProvider } from '@/features/editor/templates/primary/shell/PanelsCollapsedProvider';
import { usePanelsCollapsed } from '@/features/editor/templates/primary/shell/PanelsCollapsedContext';
import { useAiModeStore } from '@/features/editor/core/stores/aiMode';

afterEach(() => {
  cleanup();
  useAiModeStore.setState({ aiActive: false });
  window.history.pushState(null, '', '/');
  // The pill persists the collapse flag — clear it so each test starts expanded.
  localStorage.clear();
});

/** Echoes the collapse flag so a test can assert the toggle flipped it. */
function CollapsedProbe() {
  const { collapsed } = usePanelsCollapsed();
  return <span>{String(collapsed)}</span>;
}

function renderPill() {
  return renderWithDoc(
    <RouterProvider>
      <PanelsCollapsedProvider>
        <WorkspacePill />
        <CollapsedProbe />
      </PanelsCollapsedProvider>
    </RouterProvider>,
  );
}

describe('WorkspacePill', () => {
  it('shows the blue logo when AI mode is off', async () => {
    await renderPill();
    const logo = screen.getByRole('img', { name: 'Back to workspaces' });
    expect(logo.getAttribute('src')).toContain('blue');
  });

  it('shows the pink logo when AI mode is on', async () => {
    await renderPill();
    act(() => useAiModeStore.getState().setAiActive(true));
    const logo = await screen.findByRole('img', { name: 'Back to workspaces' });
    expect(logo.getAttribute('src')).toContain('pink');
  });

  it('navigates back to the picker when the logo is clicked', async () => {
    const { user } = await renderPill();
    await user.click(screen.getByRole('button', { name: 'Back to workspaces' }));
    expect(window.location.pathname).toBe('/');
  });

  it('shows the workspace name (Untitled fallback) and click enters edit mode', async () => {
    const { user } = await renderPill();
    await user.click(screen.getByText('Untitled'));
    expect(screen.getByDisplayValue('Untitled')).toBeTruthy();
  });

  it('shows the team label', async () => {
    await renderPill();
    expect(screen.getByText('Personal Team')).toBeTruthy();
  });

  it('toggles + persists the collapsed flag when the toggle is clicked', async () => {
    const { user } = await renderPill();
    expect(screen.getByText('false')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Toggle panels' }));

    expect(screen.getByText('true')).toBeTruthy();
    expect(localStorage.getItem('editor:panelsCollapsed')).toBe('true');
  });
});
