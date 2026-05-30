/**
 * InspirationBar — the floating canvas chrome for the inspiration phase.
 *
 * - Inactive session → bar does not render.
 * - Active session → bar renders the label + a "Gotowe" button.
 * - Clicking "Gotowe" (or pressing Escape) → ends the phase: aborts the agent
 *   run, clears the rail presence marker, resets the session store.
 */
import { describe, expect, it, afterEach, vi } from 'vitest';
import React from 'react';
import { cleanup, screen, waitFor } from '@testing-library/react';
import { useInspirationStore } from '@/features/editor/core/stores/inspiration';
import { useAiAgentStore } from '@/features/editor/core/stores/aiAgent';
import { presenceProvider } from '@/features/editor/core/engine/presenceProvider';
import { INSPIRATION_RAIL_KEY } from '@/features/editor/core/operations/interactive/closeInspiration';
import { InspirationBar } from '@/features/editor/ui/editor/inspiration/InspirationBar';
import { renderWithDoc } from '../../../../_test-utils';

describe('InspirationBar', () => {
  afterEach(() => {
    cleanup();
    useInspirationStore.getState().close();
    useAiAgentStore.setState({ controller: null });
    vi.restoreAllMocks();
  });

  it('does not render when the inspiration session is inactive', async () => {
    await renderWithDoc(<InspirationBar />);
    expect(screen.queryByRole('button', { name: 'Gotowe' })).toBeNull();
  });

  it('renders the label + a "Gotowe" button when the session is active', async () => {
    await renderWithDoc(<InspirationBar />);

    useInspirationStore.getState().open('main-1');

    expect(await screen.findByText(/Faza inspiracji/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Gotowe' })).toBeTruthy();
  });

  it('clicking "Gotowe" aborts the run, clears the rail, and resets the session', async () => {
    const controller = new AbortController();
    const { user } = await renderWithDoc(<InspirationBar />);
    useAiAgentStore.setState({ controller });

    const setLocalKey = vi.spyOn(presenceProvider, 'setLocalKey');

    useInspirationStore.getState().open('main-1');

    const button = await screen.findByRole('button', { name: 'Gotowe' });
    await user.click(button);

    await waitFor(() => expect(useInspirationStore.getState().active).toBe(false));

    expect(controller.signal.aborted).toBe(true);
    expect(setLocalKey).toHaveBeenCalledWith(INSPIRATION_RAIL_KEY, null);
  });
});
