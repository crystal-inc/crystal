/**
 * Choosing a Token Set from beside the canvas.
 *
 * The canvas-side Tokens module stands in for the Tokens panel while that panel
 * is closed, and its settings card lists the very same Token Sets. Clicking one
 * therefore has to mean what it means in the panel: THIS is the Set I am
 * authoring into. It used to mean nothing — the card held the choice in its own
 * state, which nothing read and which the popover threw away on close, so the
 * Set's status control was the only thing on the surface that reached the
 * document and turning a Set off and on again was the only way to end up in it.
 *
 * Trophy-style: a real `WorkspaceDoc` through `renderWithDoc`, driven the way a
 * user drives it, asserting what the next surface shows rather than a spy.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, screen, waitFor } from '@testing-library/react';
import type { WorkspaceDoc } from '@repo/workspace';

import { CanvasTokensModule } from '@/features/tokens/canvas/components/CanvasTokensModule';
import { TokensView } from '@/features/tokens/panel';
import { useActiveTokenSetStore } from '@/features/editor/core/stores/activeTokenSet';
import { renderWithDoc } from '../../_test-utils';
import { addTestSet, setTestToken } from '../../_tokenTestUtils';

/**
 * Two Sets, each with one Token, so "which Set am I in" is answerable from the
 * Tokens the panel lists. `core` is first in cascade order, so it is where a
 * designer who has chosen nothing starts.
 */
function seedTwoSets(doc: WorkspaceDoc): void {
  addTestSet(doc.tokenStore, { id: 'core', name: 'core', tokens: {} });
  addTestSet(doc.tokenStore, { id: 'brand', name: 'brand', tokens: {} });

  setTestToken(doc.tokenStore, 'core', 'color.primary', {
    name: 'color.primary',
    type: 'color',
    value: { type: 'color', source: '#ff0000ff' },
  });
  setTestToken(doc.tokenStore, 'brand', 'color.accent', {
    name: 'color.accent',
    type: 'color',
    value: { type: 'color', source: '#00ff00ff' },
  });
}

function renderModule() {
  return renderWithDoc(
    <CanvasTokensModule maxHeight={280} minHeight={160} onDismiss={() => {}} />,
    { setup: seedTwoSets },
  );
}

async function openSettings(
  user: Awaited<ReturnType<typeof renderModule>>['user'],
) {
  await user.click(
    screen.getByRole('button', { name: 'Themes and Token Sets' }),
  );
  await screen.findByRole('button', { name: 'Token sets' });
}

describe('Token Sets beside the canvas', () => {
  afterEach(() => {
    cleanup();
    // The chosen Set outlives a render by design — it is the editor's, not a
    // component's — so each case states its own starting point.
    useActiveTokenSetStore.setState({ pickedSetId: null });
  });

  it('starts on the same Set the panel starts on', async () => {
    const { user } = await renderModule();
    await openSettings(user);

    expect(
      screen.getByRole('button', { name: 'core', pressed: true }),
    ).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'brand', pressed: false }),
    ).toBeTruthy();
  });

  it('selects the Set that was clicked', async () => {
    const { user } = await renderModule();
    await openSettings(user);

    await user.click(screen.getByRole('button', { name: 'brand' }));

    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'brand', pressed: true }),
      ).toBeTruthy(),
    );
    expect(
      screen.getByRole('button', { name: 'core', pressed: false }),
    ).toBeTruthy();
  });

  it('authors into the Set chosen here once the panel takes over', async () => {
    const { user, rerender } = await renderModule();
    await openSettings(user);

    await user.click(screen.getByRole('button', { name: 'brand' }));

    // Opening the Tokens panel replaces the module — and it opens on the Set
    // that was just chosen, so its Tokens are the ones listed.
    rerender(<TokensView />);

    expect(await screen.findByRole('button', { name: /^accent/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^primary/ })).toBeNull();
    expect(
      screen.getByRole('button', { name: 'brand', pressed: true }),
    ).toBeTruthy();
  });

  it('leaves the status control saying only what it always said', async () => {
    const { user, doc } = await renderModule();
    await openSettings(user);

    // The row's trailing pill is a separate target from its name: toggling it
    // writes the Set's status and nothing else moves.
    const brandStatus = screen
      .getAllByRole('button', { name: /^Set status:/ })
      .at(-1)!;
    await user.click(brandStatus);

    await waitFor(() =>
      expect(doc.tokenStore.getTokenSetStatus('brand')).toBe('disabled'),
    );
    expect(
      screen.getByRole('button', { name: 'core', pressed: true }),
    ).toBeTruthy();
  });
});
