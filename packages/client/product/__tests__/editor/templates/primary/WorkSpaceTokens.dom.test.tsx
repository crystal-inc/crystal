/**
 * The Tokens work-space region: what the aside shows.
 *
 * The panel IS the Tokens surface, and it is the only one. There is no longer a
 * floating manager to expand into, so the region holds the panel and nothing
 * else — no pop-out control, and no second Tokens surface anywhere.
 *
 * These cases run against a REAL workspace-panel model and a real
 * `WorkspaceDoc`, so what is asserted is resulting UI rather than a spy.
 */
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, screen } from '@testing-library/react';
import {
  useWorkSpaceValue,
  WorkSpaceContext,
} from '@/features/editor/templates/primary/WorkSpaceContext';
import { WorkSpaceTokens } from '@/features/editor/templates/primary/WorkSpaceTokens';
import { renderWithDoc } from '../../../_test-utils';

afterEach(cleanup);

function Harness({ startOpen = true }: { startOpen?: boolean }) {
  const [open, setOpen] = useState(startOpen);
  const workSpace = useWorkSpaceValue({
    open,
    toggle: () => setOpen((current) => !current),
    availableModels: [
      {
        id: 'claude-sonnet',
        displayName: 'Claude Sonnet',
        executionLocation: 'crystal' as const,
        availability: 'available' as const,
      },
    ],
  });

  return (
    <WorkSpaceContext value={workSpace}>
      <output aria-label='Workspace panel open'>
        {String(workSpace.open)}
      </output>
      <output aria-label='Workspace view'>{workSpace.view.kind}</output>
      <WorkSpaceTokens />
    </WorkSpaceContext>
  );
}

describe('the Tokens work space', () => {
  it('shows the panel, and offers no route to a second Tokens surface', async () => {
    await renderWithDoc(<Harness />);

    // The panel itself is up: its create action (empty here) is present.
    expect(
      screen.getByRole('button', { name: 'Create first token' }),
    ).toBeTruthy();
    // Nothing pops it out, and no advanced surface is mounted beside it.
    expect(
      screen.queryByRole('button', { name: 'Open in manager' }),
    ).toBeNull();
    expect(screen.queryByRole('dialog', { name: 'Tokens manager' })).toBeNull();
    expect(screen.getByLabelText('Workspace view').textContent).toBe('tokens');
  });

  /**
   * Closing is the shell's act, not the panel's: the region carries no Close of
   * its own, so the panel toggle in the shell titlebar is the one control.
   */
  it('carries no close control of its own', async () => {
    await renderWithDoc(<Harness />);

    expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();
    expect(screen.getByLabelText('Workspace panel open').textContent).toBe(
      'true',
    );
  });
});
