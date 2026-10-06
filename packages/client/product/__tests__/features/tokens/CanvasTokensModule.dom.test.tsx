import { cleanup, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WorkspaceDoc } from '@repo/workspace';

import { CanvasTokensModule } from '@/features/tokens/canvas/components/CanvasTokensModule';
import { useActiveTokenSetStore } from '@/features/editor/core/stores/activeTokenSet';
import { useTokensPanelViewStore } from '@/features/editor/core/stores/tokensPanelView';
import { renderWithDoc } from '../../_test-utils';
import { addTestSet, setTestToken } from '../../_tokenTestUtils';

/**
 * Three Sets, one per status, with `On` first in cascade order — so the active
 * Set nobody has chosen is `On`, and these cases read the module in its
 * arrived-on state.
 *
 * The module exists to APPLY, so what it may show is what a property picker may
 * take. A `reference-only` Set lends its Tokens to other Tokens' references and
 * to nothing else, and a disabled one lends them to nothing at all.
 */
function seedThreeStatuses(doc: WorkspaceDoc): void {
  addTestSet(doc.tokenStore, { id: 'on', name: 'On', tokens: {} });
  addTestSet(doc.tokenStore, { id: 'ref', name: 'Ref', tokens: {} });
  addTestSet(doc.tokenStore, { id: 'off', name: 'Off', tokens: {} });

  setTestToken(doc.tokenStore, 'on', 'brand.primary', {
    name: 'brand.primary',
    type: 'color',
    value: { type: 'color', source: '#ff0000ff' },
  });
  setTestToken(doc.tokenStore, 'ref', 'internal.scale', {
    name: 'internal.scale',
    type: 'number',
    value: { type: 'number', source: '4' },
  });
  setTestToken(doc.tokenStore, 'off', 'legacy.gap', {
    name: 'legacy.gap',
    type: 'spacing',
    value: { type: 'spacing', source: '8' },
  });

  doc.tokenStore.setTokenSetStatus('on', 'enabled');
  doc.tokenStore.setTokenSetStatus('ref', 'reference-only');
  doc.tokenStore.setTokenSetStatus('off', 'disabled');
}

describe('Canvas Tokens module', () => {
  afterEach(() => {
    cleanup();
    // The chosen Set is the editor's, not a component's, so it outlives a
    // render. Each case here means to start on the arrived-on Set.
    useActiveTokenSetStore.setState({ pickedSetId: null });
    useTokensPanelViewStore.setState(useTokensPanelViewStore.getInitialState());
  });

  it('Edit themes opens set and theme management', async () => {
    const onOpenPanel = vi.fn();
    const { user } = await renderWithDoc(
      <CanvasTokensModule
        maxHeight={280}
        minHeight={160}
        onOpenPanel={onOpenPanel}
        onDismiss={() => {}}
      />,
      { setup: seedThreeStatuses },
    );
    await user.click(
      screen.getByRole('button', { name: 'Themes and Token Sets' }),
    );
    await user.click(
      await screen.findByRole('button', { name: /^(Edit themes|Add theme)$/ }),
    );
    expect(onOpenPanel).toHaveBeenCalledOnce();
    expect(useTokensPanelViewStore.getState()).toMatchObject({
      managementOpen: true,
      themesRequested: true,
    });
    // The card steps aside for the panel.
    await waitFor(() =>
      expect(
        screen.queryByRole('region', { name: 'Themes and Token Sets' }),
      ).toBeNull(),
    );
  });

  it('shows what can be applied, and only that', async () => {
    await renderWithDoc(
      <CanvasTokensModule
        maxHeight={280}
        minHeight={160}
        onOpenPanel={() => {}}
        onDismiss={() => {}}
      />,
      { setup: seedThreeStatuses },
    );

    expect(screen.getByRole('button', { name: /primary/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /scale/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /gap/ })).toBeNull();
  });

  it('names only the types it actually holds', async () => {
    await renderWithDoc(
      <CanvasTokensModule
        maxHeight={280}
        minHeight={160}
        onOpenPanel={() => {}}
        onDismiss={() => {}}
      />,
      { setup: seedThreeStatuses },
    );

    // The panel shows every registry type so a designer can discover what is
    // makeable; nothing is makeable here, so an empty type answers nothing.
    expect(screen.getByRole('button', { name: /^Color/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Opacity/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Typography/ })).toBeNull();
  });

  it('offers no way to author from beside the canvas', async () => {
    await renderWithDoc(
      <CanvasTokensModule
        maxHeight={280}
        minHeight={160}
        onOpenPanel={() => {}}
        onDismiss={() => {}}
      />,
      { setup: seedThreeStatuses },
    );

    expect(screen.queryByRole('button', { name: /^Add / })).toBeNull();
  });

  it('says so plainly when the document has no Token Sets at all', async () => {
    await renderWithDoc(
      <CanvasTokensModule
        maxHeight={280}
        minHeight={160}
        onOpenPanel={() => {}}
        onDismiss={() => {}}
      />,
    );

    // The Tokens panel's own words for this state — one document must not be
    // described two ways by two surfaces.
    expect(screen.getByText('No Token Sets yet')).toBeTruthy();
  });

  it('offers its own way out, since nothing else here closes it', async () => {
    let dismissed = false;
    const { user } = await renderWithDoc(
      <CanvasTokensModule
        maxHeight={280}
        minHeight={160}
        onOpenPanel={() => {}}
        onDismiss={() => {
          dismissed = true;
        }}
      />,
      { setup: seedThreeStatuses },
    );

    await user.click(
      screen.getByRole('button', { name: 'Hide Tokens from the canvas' }),
    );

    expect(dismissed).toBe(true);
  });

  it('offers a way through to the full surface it stands in for', async () => {
    let opened = 0;
    const { user } = await renderWithDoc(
      <CanvasTokensModule
        maxHeight={280}
        minHeight={160}
        onOpenPanel={() => {
          opened += 1;
        }}
        onDismiss={() => {}}
      />,
      { setup: seedThreeStatuses },
    );

    // Named for what it does, not for the glyph — the arrow says WHERE, the
    // name says WHAT, and only one of the two reaches a screen reader.
    await user.click(
      screen.getByRole('button', { name: 'Open the Tokens panel' }),
    );

    expect(opened).toBe(1);
  });

  it('keeps the way through apart from the two controls that act in place', async () => {
    await renderWithDoc(
      <CanvasTokensModule
        maxHeight={280}
        minHeight={160}
        onOpenPanel={() => {}}
        onDismiss={() => {}}
      />,
      { setup: seedThreeStatuses },
    );

    const row = screen.getByRole('heading', { level: 2, name: 'Tokens' })
      .parentElement as HTMLElement;
    const names = [...row.querySelectorAll('button')].map((button) =>
      button.getAttribute('aria-label'),
    );

    // Leaving stands by the name; configuring and dismissing stay together at
    // the far edge. A hand-off between the two would read as a third way of
    // adjusting the card.
    expect(names).toEqual([
      'Open the Tokens panel',
      'Themes and Token Sets',
      'Hide Tokens from the canvas',
    ]);
  });

  it('opens the same Themes and Sets controls the panel uses', async () => {
    const { user } = await renderWithDoc(
      <CanvasTokensModule
        maxHeight={280}
        minHeight={160}
        onOpenPanel={() => {}}
        onDismiss={() => {}}
      />,
      { setup: seedThreeStatuses },
    );

    // Closed until asked for: what is active decides what this list contains,
    // but it is not what a designer came here to read.
    expect(
      screen.queryByRole('combobox', { name: 'Active themes' }),
    ).toBeNull();

    await user.click(
      screen.getByRole('button', { name: 'Themes and Token Sets' }),
    );

    // The panel's own controls, not read-only copies — a Set's status is what
    // decides whether its Tokens are in the list behind this.
    expect(
      await screen.findByRole('combobox', { name: 'Active themes' }),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Token sets' })).toBeTruthy();
  });

  it('closes those controls with a click anywhere else', async () => {
    const { user } = await renderWithDoc(
      <CanvasTokensModule
        maxHeight={280}
        minHeight={160}
        onOpenPanel={() => {}}
        onDismiss={() => {}}
      />,
      { setup: seedThreeStatuses },
    );

    await user.click(
      screen.getByRole('button', { name: 'Themes and Token Sets' }),
    );
    await screen.findByRole('combobox', { name: 'Active themes' });

    await user.click(document.body);

    await waitFor(() =>
      expect(
        screen.queryByRole('combobox', { name: 'Active themes' }),
      ).toBeNull(),
    );
  });
});
