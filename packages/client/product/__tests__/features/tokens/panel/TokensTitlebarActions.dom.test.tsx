/**
 * The Tokens titlebar: the pin that puts the module on the canvas, and the `⋯`
 * menu for JSON view (spec §4.1.1, §11). Sets and
 * Themes are managed in the Table.
 *
 * Trophy-style: a real `WorkspaceDoc`, driven the way a user drives it,
 * asserting the token store, the client-local Set picks and the JSON view.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, within } from '@testing-library/react';
import type { WorkspaceDoc } from '@repo/workspace';
import { clearAllToasts } from '@repo/ui-kit/feedback/notify';
import { TokensTitlebarActions } from '@/features/tokens/panel';
import { useActiveTokenSetStore } from '@/features/editor/core/stores/activeTokenSet';
import { useTokensPanelViewStore } from '@/features/editor/core/stores/tokensPanelView';
import { renderWithDoc } from '../../../_test-utils';
import { addTestSet } from '../../../_tokenTestUtils';

function seed(doc: WorkspaceDoc) {
  addTestSet(doc.tokenStore, {
    id: 'core',
    name: 'Core',
    tokens: {
      'color.brand': {
        name: 'color.brand',
        type: 'color',
        value: { type: 'color', source: '#ff0000ff' },
      },
    },
  });
  addTestSet(doc.tokenStore, { id: 'acme', name: 'Acme', tokens: {} });
}

async function openMenu(onPinToCanvas = vi.fn()) {
  const handle = await renderWithDoc(
    <TokensTitlebarActions onPinToCanvas={onPinToCanvas} />,
    { setup: seed },
  );
  await handle.user.click(
    screen.getByRole('button', { name: 'More token options' }),
  );
  return handle;
}

afterEach(() => {
  cleanup();
  clearAllToasts();
  useActiveTokenSetStore.setState(useActiveTokenSetStore.getInitialState());
  useTokensPanelViewStore.setState(useTokensPanelViewStore.getInitialState());
});

describe('Tokens titlebar actions', () => {
  it('pins the Tokens to the canvas', async () => {
    const onPin = vi.fn();
    const { user } = await renderWithDoc(
      <TokensTitlebarActions onPinToCanvas={onPin} />,
    );

    await user.click(screen.getByRole('button', { name: 'Pin to canvas' }));

    expect(onPin).toHaveBeenCalledTimes(1);
  });

  it('uses the shell hover background for both header actions', async () => {
    await renderWithDoc(<TokensTitlebarActions onPinToCanvas={vi.fn()} />);

    for (const name of ['Pin to canvas', 'More token options']) {
      const action = screen.getByRole('button', { name });
      expect(action.classList.contains('hover:bg-app-control-hover')).toBe(
        true,
      );
    }
  });

  it('offers JSON view, with file actions moved to the view header', async () => {
    await openMenu();

    expect(
      screen.getAllByRole('menuitem').map((item) => item.textContent),
    ).toEqual(['JSON view']);
  });

  it('JSON view shows the narrowed Set', async () => {
    useActiveTokenSetStore.getState().filter('core');
    const { user } = await openMenu();

    await user.click(screen.getByRole('menuitem', { name: 'JSON view' }));

    const dialog = await screen.findByRole('dialog', { name: 'Token JSON' });
    expect(within(dialog).getByText(/Core — DTCG JSON/)).toBeTruthy();
    const rendered = within(dialog).getByText(/\$value/).textContent ?? '';
    expect(JSON.parse(rendered)).toEqual({
      color: { brand: { $value: '#ff0000', $type: 'color' } },
    });
  });

  it('JSON view reports a path conflict rather than rendering a partial tree', async () => {
    const { user } = await renderWithDoc(
      <TokensTitlebarActions onPinToCanvas={vi.fn()} />,
      {
        setup: (doc) =>
          addTestSet(doc.tokenStore, {
            id: 'core',
            name: 'Core',
            tokens: {
              'color.brand': {
                name: 'color.brand',
                type: 'color',
                value: { type: 'color', source: '#ff0000ff' },
              },
              'color.brand.hover': {
                name: 'color.brand.hover',
                type: 'color',
                value: { type: 'color', source: '#00ff00ff' },
              },
            },
          }),
      },
    );
    await user.click(
      screen.getByRole('button', { name: 'More token options' }),
    );
    await user.click(screen.getByRole('menuitem', { name: 'JSON view' }));

    const dialog = await screen.findByRole('dialog', { name: 'Token JSON' });
    expect(
      within(dialog).getByText(/cannot be shown as DTCG JSON/i),
    ).toBeTruthy();
    expect(within(dialog).getByText('color.brand.hover')).toBeTruthy();
    expect(within(dialog).getByText('color.brand')).toBeTruthy();
    // …and no JSON the user could mistake for a complete export.
    expect(within(dialog).queryByText(/\$value/)).toBeNull();
  });

  it('JSON view shows the Table’s Set in Table view', async () => {
    useTokensPanelViewStore.getState().setView('table');
    useActiveTokenSetStore.getState().pick('core');
    useActiveTokenSetStore.getState().filter('acme');
    const { user } = await openMenu();

    await user.click(screen.getByRole('menuitem', { name: 'JSON view' }));

    const dialog = await screen.findByRole('dialog', { name: 'Token JSON' });
    expect(within(dialog).getByText(/Core — DTCG JSON/)).toBeTruthy();
  });
});
