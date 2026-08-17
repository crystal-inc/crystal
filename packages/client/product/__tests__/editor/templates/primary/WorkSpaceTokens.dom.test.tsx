/**
 * The Tokens work-space region: what the aside shows, and how a designer
 * reaches the advanced surface.
 *
 * The basic panel IS the aside, and it STAYS there (spec §10.5). "Open in
 * manager" no longer swaps the aside's contents for a docked workbench — it
 * summons the floating manager beside the panel, so both are on screen at once
 * and the control that opened it never goes away. These cases pin that against
 * a REAL workspace-panel model and the real manager, so a click is asserted
 * against resulting UI rather than a spy.
 */
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import {
  useWorkSpaceValue,
  WorkSpaceContext,
} from '@/features/editor/templates/primary/WorkSpaceContext';
import { WorkSpaceTokens } from '@/features/editor/templates/primary/WorkSpaceTokens';
import { TokensManager } from '@/features/tokens/manager/components/TokensManager';
import {
  TokensManagerVisibilityProvider,
  useTokensManagerVisibilityValue,
} from '@/features/tokens/manager/hooks/useTokensManagerVisibility';
import { renderWithDoc } from '../../../_test-utils';

afterEach(cleanup);

function Harness({ startOpen = true }: { startOpen?: boolean }) {
  const [open, setOpen] = useState(startOpen);
  const workSpace = useWorkSpaceValue({
    open,
    toggle: () => setOpen((current) => !current),
  });
  const visibility = useTokensManagerVisibilityValue();

  return (
    <WorkSpaceContext value={workSpace}>
      <TokensManagerVisibilityProvider value={visibility}>
        <output aria-label='Workspace panel open'>
          {String(workSpace.open)}
        </output>
        <output aria-label='Workspace view'>{workSpace.view.kind}</output>
        <button type='button' onClick={workSpace.showTokens}>
          Tokens
        </button>
        <WorkSpaceTokens />
        <TokensManager />
      </TokensManagerVisibilityProvider>
    </WorkSpaceContext>
  );
}

describe('the Tokens work space', () => {
  it('shows the basic panel, and no advanced surface until asked', async () => {
    await renderWithDoc(<Harness />);

    // The panel's own control, the one that leads deeper.
    expect(screen.getByRole('button', { name: 'Open in manager' })).toBeTruthy();
    // Nothing advanced is mounted — neither floating nor in the aside.
    expect(screen.queryByRole('dialog', { name: 'Tokens manager' })).toBeNull();
    expect(
      screen.queryByRole('searchbox', { name: 'Search Tokens' }),
    ).toBeNull();
  });

  it('opens the manager as a floating modal and keeps the panel beneath it', async () => {
    const { user } = await renderWithDoc(<Harness />);

    const openInManager = screen.getByRole('button', {
      name: 'Open in manager',
    });
    await user.click(openInManager);

    await waitFor(() =>
      expect(
        screen.getByRole('dialog', { name: 'Tokens manager' }),
      ).toBeTruthy(),
    );
    expect(screen.getByRole('searchbox', { name: 'Search Tokens' })).toBeTruthy();
    // The aside was not replaced: its control is still mounted, in place.
    expect(openInManager.isConnected).toBe(true);
    expect(screen.getByLabelText('Workspace panel open').textContent).toBe(
      'true',
    );
    expect(screen.getByLabelText('Workspace view').textContent).toBe('tokens');
  });

  /**
   * "Open in manager" states an outcome, so pressing it while the manager is
   * already open must leave it open — unlike the workspace-actions Tokens
   * button, whose verb is a toggle.
   */
  it('keeps the manager open when its control is pressed again', async () => {
    const { user } = await renderWithDoc(<Harness />);

    const openInManager = screen.getByRole('button', {
      name: 'Open in manager',
    });
    await user.click(openInManager);
    await waitFor(() =>
      expect(
        screen.getByRole('dialog', { name: 'Tokens manager' }),
      ).toBeTruthy(),
    );

    await user.click(openInManager);

    expect(screen.getByRole('dialog', { name: 'Tokens manager' })).toBeTruthy();
  });

  it('closing the manager leaves the panel showing, ready to open it again', async () => {
    const { user } = await renderWithDoc(<Harness />);

    await user.click(screen.getByRole('button', { name: 'Open in manager' }));
    await waitFor(() =>
      expect(
        screen.getByRole('dialog', { name: 'Tokens manager' }),
      ).toBeTruthy(),
    );

    // Scoped to the modal: the panel has a Close of its own (leave Tokens).
    const dialog = screen.getByRole('dialog', { name: 'Tokens manager' });
    await user.click(within(dialog).getByRole('button', { name: 'Close' }));

    expect(screen.queryByRole('dialog', { name: 'Tokens manager' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Open in manager' })).toBeTruthy();
  });
});
