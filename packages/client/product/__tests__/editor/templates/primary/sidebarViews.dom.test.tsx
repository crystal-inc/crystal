/**
 * The left panel's view registry — specifically, where the Tokens panel's
 * "Open in manager" control leads.
 *
 * §10.5 keeps ONE advanced surface: the docked workbench. The pop-out used to
 * open a second, floating copy of the same workbench, so the product carried
 * two partially independent routes to it. These cases pin that the pop-out now
 * opens the docked one and that no floating manager remains.
 */
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, screen, waitFor } from '@testing-library/react';
import {
  SIDEBAR_VIEWS,
  type SidebarView,
} from '@/features/editor/templates/primary/sidebarViews';
import {
  useWorkSpaceValue,
  WorkSpaceContext,
} from '@/features/editor/templates/primary/WorkSpaceContext';
import { PrimaryNavProvider } from '@/features/editor/templates/primary/PrimaryNavProvider';
import { renderWithDoc } from '../../../_test-utils';

afterEach(cleanup);

function viewFor(key: SidebarView) {
  const entry = SIDEBAR_VIEWS.find((candidate) => candidate.key === key);
  if (!entry) throw new Error(`no ${key} view`);
  return entry.View;
}

/** The registry's Tokens view — resolved once, so it is a stable component. */
const TokensView = viewFor('variables');

/**
 * The Tokens panel view inside a REAL workspace-panel model, so a click is
 * asserted against the resulting workspace state rather than a spy.
 */
function Harness() {
  const [open, setOpen] = useState(false);
  const workSpace = useWorkSpaceValue({
    open,
    toggle: () => setOpen((current) => !current),
  });

  return (
    <WorkSpaceContext value={workSpace}>
      <PrimaryNavProvider>
        <output aria-label='Workspace panel open'>{String(workSpace.open)}</output>
        <output aria-label='Workspace view'>{workSpace.view.kind}</output>
        <TokensView />
      </PrimaryNavProvider>
    </WorkSpaceContext>
  );
}

describe('the Tokens panel’s route to the advanced manager', () => {
  it('opens the DOCKED workbench, not a floating copy of it', async () => {
    const { user } = await renderWithDoc(<Harness />);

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
      'variables',
    );
    // No floating manager dialog is mounted anywhere.
    expect(screen.queryByRole('dialog', { name: /manager/i })).toBeNull();
  });

  /**
   * "Open in manager" states an outcome, so pressing it while the manager is
   * already docked open must leave it open — the workspace model's own
   * `showVariables` is a TOGGLE, which is right for the toolbar button that
   * owns it and wrong for this one.
   */
  it('leaves the manager open when it is already showing', async () => {
    const { user } = await renderWithDoc(<Harness />);

    const popOut = screen.getByRole('button', { name: 'Open in manager' });
    await user.click(popOut);
    await waitFor(() =>
      expect(screen.getByLabelText('Workspace panel open').textContent).toBe(
        'true',
      ),
    );

    await user.click(popOut);

    expect(screen.getByLabelText('Workspace panel open').textContent).toBe(
      'true',
    );
    expect(screen.getByLabelText('Workspace view').textContent).toBe(
      'variables',
    );
  });
});
