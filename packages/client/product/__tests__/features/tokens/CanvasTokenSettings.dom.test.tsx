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

  it('puts the chosen Set’s Tokens on offer, and only those', async () => {
    const { user } = await renderModule();

    // Arrived-on: the first Set in cascade order, so its Token is the offer and
    // the other Set's is not — even though both Sets are enabled.
    expect(screen.getByRole('button', { name: /^primary/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^accent/ })).toBeNull();

    await openSettings(user);
    await user.click(screen.getByRole('button', { name: 'brand' }));

    // The whole point of choosing: the Tokens beside the canvas follow.
    expect(await screen.findByRole('button', { name: /^accent/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^primary/ })).toBeNull();
  });
});

/**
 * A Set that does not participate has nothing a layer can take, and this
 * surface may only offer what a layer can take — so choosing one leaves the
 * card with no Tokens in it. That is a state a designer reaches deliberately
 * (`Primitives` marked `Reference` is the ordinary way to keep a scale out of
 * the picker), so the card has to SAY which state it is in. A blank card is
 * indistinguishable from a broken one.
 *
 * The Tokens panel makes the opposite choice for the same Set, and the two do
 * not disagree: the panel answers "what is IN this Set", which is where you go
 * to edit a Reference Set's Tokens, and this module answers "what can I apply
 * right now". Different questions, so different answers — the failure would be
 * answering the second one silently.
 */
describe('Token Sets beside the canvas — a Set with nothing to offer', () => {
  afterEach(() => {
    cleanup();
    useActiveTokenSetStore.setState({ pickedSetId: null });
  });

  function seedNonParticipating(doc: WorkspaceDoc): void {
    addTestSet(doc.tokenStore, { id: 'core', name: 'core', tokens: {} });
    addTestSet(doc.tokenStore, {
      id: 'primitives',
      name: 'Primitives',
      tokens: {},
    });
    addTestSet(doc.tokenStore, { id: 'legacy', name: 'Legacy', tokens: {} });

    setTestToken(doc.tokenStore, 'core', 'color.primary', {
      name: 'color.primary',
      type: 'color',
      value: { type: 'color', source: '#ff0000ff' },
    });
    setTestToken(doc.tokenStore, 'primitives', 'scale.base', {
      name: 'scale.base',
      type: 'number',
      value: { type: 'number', source: '4' },
    });
    setTestToken(doc.tokenStore, 'legacy', 'gap.old', {
      name: 'gap.old',
      type: 'spacing',
      value: { type: 'spacing', source: '8' },
    });

    doc.tokenStore.setTokenSetStatus('primitives', 'reference-only');
    doc.tokenStore.setTokenSetStatus('legacy', 'disabled');
  }

  // One contract, two ways in: name the Set and name the reason. Reported
  // against `reference-only`; `disabled` is the same silence from the same
  // cause and would regress together.
  const cases = [
    {
      label: 'reference-only',
      setName: 'Primitives',
      tokenName: /^base/,
      says: /“Primitives” is Reference only/,
    },
    {
      label: 'disabled',
      setName: 'Legacy',
      tokenName: /^old/,
      says: /“Legacy” is disabled/,
    },
  ] as const;

  for (const { label, setName, tokenName, says } of cases) {
    it(`says why a ${label} Set is offering nothing`, async () => {
      const { user } = await renderWithDoc(
        <CanvasTokensModule
          maxHeight={280}
          minHeight={160}
          onDismiss={() => {}}
        />,
        { setup: seedNonParticipating },
      );

      await user.click(
        screen.getByRole('button', { name: 'Themes and Token Sets' }),
      );
      await screen.findByRole('button', { name: 'Token sets' });
      await user.click(screen.getByRole('button', { name: setName }));

      // Named, and reasoned — not a blank card.
      expect(await screen.findByText(says)).toBeTruthy();
      // Still apply-only: its own Tokens are not smuggled in by choosing it,
      // and the previously-active Set's are no longer on offer either.
      expect(screen.queryByRole('button', { name: tokenName })).toBeNull();
      expect(screen.queryByRole('button', { name: /^primary/ })).toBeNull();
    });
  }
});
