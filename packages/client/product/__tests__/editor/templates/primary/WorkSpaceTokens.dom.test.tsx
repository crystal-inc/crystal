/**
 * The Tokens work-space region: which surface it shows, and how a designer
 * moves between them.
 *
 * The basic panel IS the aside — it is what opening Tokens lands on. The
 * advanced workbench is that panel expanded, reached only from its "Open in
 * manager" control. These cases pin both halves against a REAL workspace-panel
 * model, so a click is asserted against resulting state rather than a spy.
 */
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, screen, waitFor } from '@testing-library/react';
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
  });

  return (
    <WorkSpaceContext value={workSpace}>
      <output aria-label='Workspace panel open'>{String(workSpace.open)}</output>
      <output aria-label='Workspace view'>{workSpace.view.kind}</output>
      <output aria-label='Tokens surface'>
        {workSpace.view.kind === 'tokens' ? workSpace.view.surface : 'none'}
      </output>
      <button type='button' onClick={workSpace.showTokens}>
        Tokens
      </button>
      <WorkSpaceTokens />
    </WorkSpaceContext>
  );
}

describe('the Tokens work space', () => {
  /**
   * The mount this whole region exists for. Before it, the basic panel was
   * composed but nothing rendered it: the aside went straight to the advanced
   * workbench, so the panel shipped unreachable.
   */
  it('shows the basic panel, not the workbench, when Tokens opens', async () => {
    await renderWithDoc(<Harness />);

    expect(screen.getByLabelText('Tokens surface').textContent).toBe('basic');
    // The panel's own sections, and the control that expands it.
    expect(screen.getByRole('button', { name: 'Open in manager' })).toBeTruthy();
    // The workbench's search box belongs to the EXPANDED surface only.
    expect(screen.queryByRole('searchbox', { name: 'Search Tokens' })).toBeNull();
  });

  it('lands back on the basic panel after the workbench, not on the workbench', async () => {
    const { user } = await renderWithDoc(<Harness />);

    await user.click(screen.getByRole('button', { name: 'Open in manager' }));
    await waitFor(() =>
      expect(screen.getByLabelText('Tokens surface').textContent).toBe(
        'advanced',
      ),
    );

    // Collapse, then re-open through the workspace-actions verb.
    await user.click(screen.getByRole('button', { name: 'Tokens' }));
    expect(screen.getByLabelText('Workspace panel open').textContent).toBe(
      'false',
    );
    await user.click(screen.getByRole('button', { name: 'Tokens' }));

    expect(screen.getByLabelText('Workspace panel open').textContent).toBe(
      'true',
    );
    expect(screen.getByLabelText('Tokens surface').textContent).toBe('basic');
  });

  it('opens the DOCKED workbench, not a floating copy of it', async () => {
    const { user } = await renderWithDoc(<Harness startOpen={false} />);

    expect(screen.getByLabelText('Workspace panel open').textContent).toBe(
      'false',
    );

    await user.click(screen.getByRole('button', { name: 'Open in manager' }));

    await waitFor(() =>
      expect(screen.getByLabelText('Workspace panel open').textContent).toBe(
        'true',
      ),
    );
    expect(screen.getByLabelText('Workspace view').textContent).toBe(
      'tokens',
    );
    expect(screen.getByLabelText('Tokens surface').textContent).toBe('advanced');
    // No floating manager dialog is mounted anywhere.
    expect(screen.queryByRole('dialog', { name: /manager/i })).toBeNull();
  });

  /**
   * "Open in manager" states an outcome, so pressing it while the manager is
   * already docked open must leave it open — the workspace model's own
   * `showTokens` is a TOGGLE, which is right for the toolbar button that
   * owns it and wrong for this one.
   */
  /**
   * The control that leads here is on the BASIC panel, so once the workbench
   * is showing there is nothing left to press — the panel has unmounted. The
   * verb behind it is idempotent all the same, and `WorkSpaceContext`'s own
   * suite exercises that directly; what this case can observe is that the
   * control really does go away rather than lingering detached.
   */
  it('replaces the panel with the workbench, control and all', async () => {
    const { user } = await renderWithDoc(<Harness startOpen={false} />);

    const popOut = screen.getByRole('button', { name: 'Open in manager' });
    await user.click(popOut);
    await waitFor(() =>
      expect(screen.getByLabelText('Tokens surface').textContent).toBe(
        'advanced',
      ),
    );

    expect(popOut.isConnected).toBe(false);
    expect(screen.queryByRole('button', { name: 'Open in manager' })).toBeNull();
    expect(screen.getByLabelText('Workspace panel open').textContent).toBe(
      'true',
    );
  });
});
