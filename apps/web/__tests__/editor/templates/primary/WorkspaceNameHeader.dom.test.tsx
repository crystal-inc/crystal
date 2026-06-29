import { describe, it, expect, vi, afterEach } from 'vitest';
import React from 'react';
import { cleanup, screen } from '@testing-library/react';
import { renderWithDoc } from '../../../_test-utils';
import { WorkspaceNameHeader } from '@/features/editor/templates/primary/LayersPanel';

afterEach(() => cleanup());

describe('WorkspaceNameHeader', () => {
  it('renames via inline edit on the name', async () => {
    const onRename = vi.fn();
    const { user } = await renderWithDoc(
      <WorkspaceNameHeader name="Untitled" onRename={onRename} />,
    );
    await user.click(screen.getByText('Untitled'));
    const input = screen.getByDisplayValue('Untitled');
    await user.clear(input);
    await user.type(input, 'Renamed{Enter}');
    expect(onRename).toHaveBeenCalledWith('Renamed');
  });

  it('shows the team subtitle', async () => {
    await renderWithDoc(<WorkspaceNameHeader name="Untitled" onRename={vi.fn()} />);
    expect(screen.getByText('Personal Team')).toBeTruthy();
  });

  it('chevron menu button is present and a no-op (no crash)', async () => {
    const { user } = await renderWithDoc(
      <WorkspaceNameHeader name="Untitled" onRename={vi.fn()} />,
    );
    await user.click(screen.getByRole('button', { name: 'Workspace menu' }));
    // No navigation / rename side effects — just that it renders + clicks.
    expect(screen.getByText('Untitled')).toBeTruthy();
  });
});
