/**
 * The floating host of the ONE advanced Token surface (spec §10.5).
 *
 * The workbench itself is covered by its own suites; what is pinned here is the
 * HOSTING — the part that only exists because the advanced surface floats:
 *
 *   1. it opens BESIDE the control that summoned it, never over it;
 *   2. it is clamped so the whole modal stays inside the viewport, wherever
 *      that control sits (the editor never scrolls, so an off-screen modal is
 *      simply lost);
 *   3. its chrome minimizes to a title bar and expands back;
 *   4. closing it releases the anchor, so the next open re-measures.
 *
 * Being un-draggable off-screen is the same clamp, applied on every pointer
 * move by `useDragBounds`; that half is pinned in `@repo/ui-kit`, and what
 * belongs here is that this host is wired to it at all — which is exactly what
 * passing `anchor` to `Dialog` buys.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, screen } from '@testing-library/react';
import { TokensManager } from '@/features/tokens/manager/components/TokensManager';
import {
  TokensManagerVisibilityProvider,
  useTokensManagerVisibilityValue,
} from '@/features/tokens/manager/hooks/useTokensManagerVisibility';
import {
  MANAGER_MODAL_H,
  MANAGER_MODAL_W,
} from '@/features/tokens/manager/dimensions';
import { ANCHOR_MARGIN } from '@/shared/overlays/modalAnchor';
import { renderWithDoc } from '../../_test-utils';

afterEach(cleanup);

/** jsdom has no layout, so the trigger is given the rect the test needs. */
function stubRect(element: Element, rect: { right: number; top: number }): void {
  Object.defineProperty(element, 'getBoundingClientRect', {
    configurable: true,
    value: () => ({
      left: rect.right - 20,
      top: rect.top,
      right: rect.right,
      bottom: rect.top + 20,
      width: 20,
      height: 20,
      x: rect.right - 20,
      y: rect.top,
      toJSON() {},
    }),
  });
}

function Harness() {
  const visibility = useTokensManagerVisibilityValue();
  return (
    <TokensManagerVisibilityProvider value={visibility}>
      <button
        type='button'
        onClick={(event) => visibility.toggle(event.currentTarget)}
      >
        Open in manager
      </button>
      <TokensManager />
    </TokensManagerVisibilityProvider>
  );
}

async function openFrom(rect: { right: number; top: number }) {
  const result = await renderWithDoc(<Harness />);
  const trigger = screen.getByRole('button', { name: 'Open in manager' });
  stubRect(trigger, rect);
  await result.user.click(trigger);
  return {
    ...result,
    trigger,
    dialog: screen.getByRole('dialog', { name: 'Tokens manager' }),
  };
}

describe('the floating Token manager', () => {
  it('opens beside the control that summoned it, not over it', async () => {
    const { dialog, trigger } = await openFrom({ right: 240, top: 40 });

    const triggerRight = trigger.getBoundingClientRect().right;
    expect(Number.parseFloat(dialog.style.left)).toBe(
      triggerRight + ANCHOR_MARGIN,
    );
    expect(Number.parseFloat(dialog.style.top)).toBe(40);
  });

  it('stays fully on-screen when summoned from the viewport edge', async () => {
    const { dialog } = await openFrom({
      right: window.innerWidth - 10,
      top: window.innerHeight - 20,
    });

    const left = Number.parseFloat(dialog.style.left);
    const top = Number.parseFloat(dialog.style.top);

    expect(left).toBeGreaterThanOrEqual(ANCHOR_MARGIN);
    expect(top).toBeGreaterThanOrEqual(ANCHOR_MARGIN);
    expect(left + MANAGER_MODAL_W).toBeLessThanOrEqual(
      window.innerWidth - ANCHOR_MARGIN,
    );
    expect(top + MANAGER_MODAL_H).toBeLessThanOrEqual(
      window.innerHeight - ANCHOR_MARGIN,
    );
  });

  it('minimizes to a title bar and expands back to the workbench', async () => {
    const { user } = await openFrom({ right: 240, top: 40 });

    expect(
      screen.getByRole('searchbox', { name: 'Search Tokens' }),
    ).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Minimize' }));
    expect(screen.queryByRole('searchbox', { name: 'Search Tokens' })).toBeNull();
    // Still the same open modal, just collapsed to its bar.
    expect(screen.getByRole('dialog', { name: 'Tokens manager' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Expand' }));
    expect(
      screen.getByRole('searchbox', { name: 'Search Tokens' }),
    ).toBeTruthy();
  });

  it('closes, and re-opens expanded from the trigger measured afresh', async () => {
    const { user, trigger } = await openFrom({ right: 240, top: 40 });

    await user.click(screen.getByRole('button', { name: 'Minimize' }));
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog', { name: 'Tokens manager' })).toBeNull();

    // A closed manager forgets both its anchor and its minimized chrome.
    stubRect(trigger, { right: 300, top: 90 });
    await user.click(trigger);

    const reopened = screen.getByRole('dialog', { name: 'Tokens manager' });
    expect(Number.parseFloat(reopened.style.left)).toBe(300 + ANCHOR_MARGIN);
    expect(
      screen.getByRole('searchbox', { name: 'Search Tokens' }),
    ).toBeTruthy();
  });
});
