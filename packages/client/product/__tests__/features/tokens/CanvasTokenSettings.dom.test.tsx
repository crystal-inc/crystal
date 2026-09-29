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
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { createNode } from '@repo/engine/nodes';
import type { WorkspaceDoc } from '@repo/workspace';

import { CanvasTokensModule } from '@/features/tokens/canvas/components/CanvasTokensModule';
import { TokensView } from '@/features/tokens/panel';
import { useActiveTokenSetStore } from '@/features/editor/core/stores/activeTokenSet';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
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
    <CanvasTokensModule
      maxHeight={280}
      minHeight={160}
      onOpenPanel={() => {}}
      onDismiss={() => {}}
    />,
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


/**
 * The confirmation, once focus has moved into it — the point a person can
 * first answer it from the keyboard.
 */
async function focusedConfirmation(name: string): Promise<HTMLElement> {
  const confirmation = await screen.findByRole('dialog', { name });
  await waitFor(() =>
    expect(confirmation.contains(document.activeElement)).toBe(true),
  );
  return confirmation;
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

    // Opening the Tokens panel replaces the module. The List shows every Set,
    // and the Set chosen here is the last-used Set new Tokens are written to.
    rerender(<TokensView />);

    expect(await screen.findByRole('button', { name: /^accent/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^primary/ })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Add token' }));
    const editor = await screen.findByRole('dialog', { name: 'New Token' });
    expect(
      within(editor).getByRole('combobox', { name: 'Set' }).textContent,
    ).toContain('brand');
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
 * Two Sets that do not participate, and they are NOT the same case.
 *
 * A Reference Set is what the enabled Sets are built out of, so a designer
 * opens it to look a value up. Its Tokens are therefore listed and readable —
 * and inert, because a layer may not take them. A disabled Set is ignored
 * completely, so there is nothing to read there either and the card says only
 * that.
 *
 * Both are states a designer reaches deliberately, so neither may leave a blank
 * card: a blank card is indistinguishable from a broken one, and so is a chip
 * that accepts a click and silently does nothing.
 */
describe('Token Sets beside the canvas — deleting a Set', () => {
  afterEach(() => {
    cleanup();
    useActiveTokenSetStore.setState({ pickedSetId: null });
  });

  /**
   * The confirmation is portalled outside the settings card, so a press in it
   * is an outside press for the card — which must not put the card (and the
   * confirmation it owns) away before the answer lands.
   */
  it('deletes the Set once confirmed, keeping the card open', async () => {
    const { user, doc } = await renderModule();
    await openSettings(user);
    await user.pointer({
      keys: '[MouseRight]',
      target: screen.getByRole('button', { name: 'brand' }),
    });
    await user.click(await screen.findByRole('menuitem', { name: 'Delete' }));
    const confirmation = await screen.findByRole('dialog', { name: 'Delete set' });
    await user.click(within(confirmation).getByRole('button', { name: 'Delete' }));

    await waitFor(() => expect(doc.tokenStore.getSet('brand')).toBeUndefined());
    expect(screen.getByRole('button', { name: 'Token sets' })).toBeTruthy();
  });

  it('puts away only the confirmation on Escape', async () => {
    const { user, doc } = await renderModule();
    await openSettings(user);
    await user.pointer({
      keys: '[MouseRight]',
      target: screen.getByRole('button', { name: 'brand' }),
    });
    await user.click(await screen.findByRole('menuitem', { name: 'Delete' }));
    await focusedConfirmation('Delete set');
    await user.keyboard('{Escape}');

    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Delete set' })).toBeNull(),
    );
    expect(screen.getByRole('button', { name: 'Token sets' })).toBeTruthy();
    expect(doc.tokenStore.getSet('brand')).toBeDefined();
  });
});

describe('Token Sets beside the canvas — a Set that cannot be applied', () => {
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
    // A pair of sizing Tokens, one per Set, so the applicable one and the
    // Reference one land on the SAME property of the same rect. Anything that
    // separated them — different types, different targets — would let "nothing
    // happened" be true for a reason other than the one under test.
    setTestToken(doc.tokenStore, 'core', 'size.card', {
      name: 'size.card',
      type: 'sizing',
      value: { type: 'sizing', source: '120' },
    });
    setTestToken(doc.tokenStore, 'primitives', 'scale.base', {
      name: 'scale.base',
      type: 'sizing',
      value: { type: 'sizing', source: '200' },
    });
    setTestToken(doc.tokenStore, 'legacy', 'gap.old', {
      name: 'gap.old',
      type: 'spacing',
      value: { type: 'spacing', source: '8' },
    });

    doc.tokenStore.setTokenSetStatus('primitives', 'reference-only');
    doc.tokenStore.setTokenSetStatus('legacy', 'disabled');
  }

  function renderNonParticipating() {
    return renderWithDoc(
      <CanvasTokensModule
        maxHeight={280}
        minHeight={160}
        onOpenPanel={() => {}}
        onDismiss={() => {}}
      />,
      { setup: seedNonParticipating },
    );
  }

  async function chooseSet(
    user: Awaited<ReturnType<typeof renderNonParticipating>>['user'],
    setName: string,
  ) {
    await user.click(
      screen.getByRole('button', { name: 'Themes and Token Sets' }),
    );
    await screen.findByRole('button', { name: 'Token sets' });
    await user.click(screen.getByRole('button', { name: setName }));
    // The card closes with a click anywhere else, leaving the module's own
    // list — which is what the assertions below are about.
    await user.keyboard('{Escape}');
  }

  it('lists a Reference Set’s Tokens, readable and inert', async () => {
    const { user } = await renderNonParticipating();
    await chooseSet(user, 'Primitives');

    // Readable: the Token is there to look up, which is the whole point of
    // opening a Reference Set.
    const chip = await screen.findByRole('button', { name: /^base/ });
    // Inert, and said in the markup rather than only in the pixels. NOT the
    // `disabled` attribute — the reader may still reach and read it.
    expect(chip.getAttribute('aria-disabled')).toBe('true');
    expect(chip.hasAttribute('disabled')).toBe(false);

    // And the card says WHY, beside the Tokens rather than instead of them.
    expect(screen.getByText(/“Primitives” is Reference only/)).toBeTruthy();
  });

  /**
   * The end-to-end contract, and it holds for TWO independent reasons — worth
   * knowing, because this case does not on its own prove the first:
   *
   *   1. the chip carries no click handler (this change), and
   *   2. `preparePropertySource` rejects any source whose dependency belongs to
   *      a reference-only Set, so the write is refused at the domain boundary
   *      even when something does ask for it.
   *
   * Verified: wiring the handler back leaves this case passing and fails the
   * inert case above, which is the one that pins the surface. Both are wanted.
   * The domain refusal is the deeper guarantee, and the missing handler is what
   * keeps the surface from offering a press that quietly goes nowhere.
   */
  it('writes nothing when a Reference Token is clicked', async () => {
    const { user, doc } = await renderNonParticipating();

    // A layer that WOULD take either Token: both are sizing Tokens and this
    // rect has a width for one to land on.
    const page = doc.getPages()[0]!;
    attachSceneGraph(page.sceneGraph);
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    });
    page.sceneGraph.addNode(rect);
    act(() => {
      useSelectionStore.getState().select({ kind: 'node', nodeId: rect.id });
    });

    // POSITIVE CONTROL, first and on the same rect: the applicable Token from
    // the enabled Set does land. Without it, "nothing happened" would be just
    // as true of a click that could never have worked, and the case would pass
    // while proving nothing.
    await user.click(await screen.findByRole('button', { name: /^card/ }));
    await waitFor(() =>
      expect(page.sceneGraph.getNode(rect.id)?.components.transform.width).toBe(
        120,
      ),
    );

    await chooseSet(user, 'Primitives');
    await user.click(await screen.findByRole('button', { name: /^base/ }));

    // A BARRIER rather than a bare assertion. Applying is asynchronous, so
    // reading the document straight after the click would report "unchanged"
    // for a write that simply had not landed yet. Top-level workspace actions
    // serialize per document, so awaiting one that completes proves any action
    // the click started has already run — and there is nothing to see.
    await doc.atomic('test barrier', () => {});

    const after = page.sceneGraph.getNode(rect.id);
    expect(after?.components.transform.width).toBe(120);
    expect(JSON.stringify(after?.components.valueSources ?? {})).not.toContain(
      'scale.base',
    );
  });

  it('says why a disabled Set is offering nothing, and offers nothing', async () => {
    const { user } = await renderNonParticipating();
    await chooseSet(user, 'Legacy');

    // Named and reasoned — not a blank card.
    expect(await screen.findByText(/“Legacy” is disabled/)).toBeTruthy();
    // Ignored completely means there is nothing to read either, and the
    // previously-active Set's Tokens are no longer on offer.
    expect(screen.queryByRole('button', { name: /^old/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^primary/ })).toBeNull();
  });
});
