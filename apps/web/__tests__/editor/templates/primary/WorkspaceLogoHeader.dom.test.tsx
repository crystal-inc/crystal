import { describe, it, expect, vi, afterEach } from 'vitest';
import React, { act } from 'react';
import { cleanup, screen } from '@testing-library/react';
import { renderWithDoc } from '../../../_test-utils';
import { WorkspaceLogoHeader } from '@/features/editor/templates/primary/LayersPanel';
import { useAiModeStore } from '@/features/editor/core/stores/aiMode';

afterEach(() => {
  cleanup();
  useAiModeStore.setState({ aiActive: false });
});

describe('WorkspaceLogoHeader', () => {
  it('shows the blue logo when AI mode is off', async () => {
    await renderWithDoc(
      <WorkspaceLogoHeader name="Untitled" onRename={vi.fn()} onBack={vi.fn()} />,
    );
    const logo = screen.getByRole('img', { name: 'Back to workspaces' });
    expect(logo.getAttribute('src')).toContain('blue');
  });

  it('shows the pink logo when AI mode is on', async () => {
    await renderWithDoc(
      <WorkspaceLogoHeader name="Untitled" onRename={vi.fn()} onBack={vi.fn()} />,
    );
    act(() => useAiModeStore.getState().setAiActive(true));
    const logo = await screen.findByRole('img', { name: 'Back to workspaces' });
    expect(logo.getAttribute('src')).toContain('pink');
  });

  it('navigates back when the logo is clicked', async () => {
    const onBack = vi.fn();
    const { user } = await renderWithDoc(
      <WorkspaceLogoHeader name="Untitled" onRename={vi.fn()} onBack={onBack} />,
    );
    await user.click(screen.getByRole('button', { name: 'Back to workspaces' }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('renames via inline edit on the name', async () => {
    const onRename = vi.fn();
    const { user } = await renderWithDoc(
      <WorkspaceLogoHeader name="Untitled" onRename={onRename} onBack={vi.fn()} />,
    );
    await user.click(screen.getByText('Untitled'));
    const input = screen.getByDisplayValue('Untitled');
    await user.clear(input);
    await user.type(input, 'Renamed{Enter}');
    expect(onRename).toHaveBeenCalledWith('Renamed');
  });

  it('chevron is a no-op (no crash, no navigation)', async () => {
    const onBack = vi.fn();
    const { user } = await renderWithDoc(
      <WorkspaceLogoHeader name="Untitled" onRename={vi.fn()} onBack={onBack} />,
    );
    await user.click(screen.getByRole('button', { name: 'Workspace menu' }));
    expect(onBack).not.toHaveBeenCalled();
  });
});
