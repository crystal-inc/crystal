import { describe, it, expect, vi, afterEach } from 'vitest';
import React from 'react';
import { cleanup, screen } from '@testing-library/react';
import { renderWithDoc } from '../../../_test-utils';
import { WorkspaceNameHeader } from '@/features/editor/templates/primary/LayersPanel';
import { PanelsCollapsedProvider } from '@/features/editor/templates/primary/shell/PanelsCollapsedProvider';
import { usePanelsCollapsed } from '@/features/editor/templates/primary/shell/PanelsCollapsedContext';

afterEach(() => {
  cleanup();
  // The toggle persists the collapse flag — clear it between tests.
  localStorage.clear();
});

/** Echoes the collapse flag so a test can assert the toggle flipped it. */
function CollapsedProbe() {
  const { collapsed } = usePanelsCollapsed();
  return <span>{String(collapsed)}</span>;
}

function renderHeader(
  props: { name?: string; onRename?: (next: string) => void } = {},
) {
  return renderWithDoc(
    <PanelsCollapsedProvider>
      <WorkspaceNameHeader
        name={props.name ?? 'Untitled'}
        onRename={props.onRename ?? vi.fn()}
      />
      <CollapsedProbe />
    </PanelsCollapsedProvider>,
  );
}

describe('WorkspaceNameHeader', () => {
  it('renames via inline edit on the name', async () => {
    const onRename = vi.fn();
    const { user } = await renderHeader({ onRename });
    await user.click(screen.getByText('Untitled'));
    const input = screen.getByDisplayValue('Untitled');
    await user.clear(input);
    await user.type(input, 'Renamed{Enter}');
    expect(onRename).toHaveBeenCalledWith('Renamed');
  });

  it('shows the team subtitle', async () => {
    await renderHeader();
    expect(screen.getByText('Personal Team')).toBeTruthy();
  });

  it('chevron menu button is present and a no-op (no crash)', async () => {
    const { user } = await renderHeader();
    await user.click(screen.getByRole('button', { name: 'Workspace menu' }));
    expect(screen.getByText('Untitled')).toBeTruthy();
  });

  it('toggles the collapsed flag when the panels toggle is clicked', async () => {
    const { user } = await renderHeader();
    expect(screen.getByText('false')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Toggle panels' }));
    expect(screen.getByText('true')).toBeTruthy();
  });
});
