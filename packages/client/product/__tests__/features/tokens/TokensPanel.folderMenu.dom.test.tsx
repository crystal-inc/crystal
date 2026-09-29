/**
 * The group context menu on the Tokens panel — right-click on a group heading
 * (the dot-path prefix above its pills) exposes Rename / Duplicate / Delete.
 * Rename swaps the heading for an inline editable input (mirrors `SetRow.tsx`'s
 * in-place rename UX). The pill's own menu is covered at the end.
 */
import { describe, expect, it, afterEach } from 'vitest';
import { screen, cleanup, waitFor, within } from '@testing-library/react';
import { TokensView } from '@/features/tokens/panel';
import { renderWithDoc } from '../../_test-utils';
import { addTestSet, getTestToken } from '../../_tokenTestUtils';

const SET_ID = 'colors-set';
const SET_NAME = 'Colors';

async function openPanelWithBrandFolder() {
  const result = await renderWithDoc(<TokensView />, {
    setup: (doc) => {
      addTestSet(doc.tokenStore, {
        id: SET_ID,
        name: SET_NAME,
        tokens: {
          'brand.primary': {
            name: 'brand.primary',
            type: 'color',
            value: { type: 'color', source: '#ff0000' },
          },
          'brand.secondary': {
            name: 'brand.secondary',
            type: 'color',
            value: { type: 'color', source: '#00ff00' },
          },
        },
      });
    },
  });

  return result;
}

/** The group heading: the prefix text above the group's pills. */
function groupHeading(prefix: string) {
  return screen.findByText(prefix, { selector: 'span' });
}

describe('Tokens panel — folder row context menu', () => {
  afterEach(() => cleanup());

  it('Rename: right-click brand folder, click Rename, type "tone", press Enter — tokens move under "tone"', async () => {
    const { user, doc } = await openPanelWithBrandFolder();

    const folderRow = await groupHeading('brand');
    await user.pointer({ keys: '[MouseRight]', target: folderRow });

    const renameItem = await screen.findByRole('menuitem', { name: 'Rename' });
    await user.click(renameItem);

    const input = await screen.findByLabelText('New name');
    await user.clear(input);
    await user.keyboard('tone');
    await user.keyboard('{Enter}');

    expect(getTestToken(doc.tokenStore, SET_ID, 'tone.primary')).toBeDefined();
    expect(
      getTestToken(doc.tokenStore, SET_ID, 'tone.secondary'),
    ).toBeDefined();
    expect(
      getTestToken(doc.tokenStore, SET_ID, 'brand.primary'),
    ).toBeUndefined();
    expect(
      getTestToken(doc.tokenStore, SET_ID, 'brand.secondary'),
    ).toBeUndefined();
  }, 15_000);

  it('Delete: right-click brand folder, click Delete — every token under brand is removed', async () => {
    const { user, doc } = await openPanelWithBrandFolder();

    const folderRow = await groupHeading('brand');
    await user.pointer({ keys: '[MouseRight]', target: folderRow });

    const deleteItem = await screen.findByRole('menuitem', { name: 'Delete' });
    await user.click(deleteItem);

    // Confirm dialog wires through useConfirmDialog — click "Delete group".
    const confirmBtn = await screen.findByRole('button', {
      name: /Delete group/i,
    });
    await user.click(confirmBtn);

    await waitFor(() =>
      expect(doc.tokenStore.getSet(SET_ID)?.tokens.size).toBe(0),
    );
  });

  it('Rename: Escape cancels without committing — input disappears, store untouched', async () => {
    const { user, doc } = await openPanelWithBrandFolder();

    const folderRow = await groupHeading('brand');
    await user.pointer({ keys: '[MouseRight]', target: folderRow });

    const renameItem = await screen.findByRole('menuitem', { name: 'Rename' });
    await user.click(renameItem);

    const input = await screen.findByLabelText('New name');
    await user.clear(input);
    await user.keyboard('something-else');
    await user.keyboard('{Escape}');

    // Input is gone, folder row is back.
    expect(screen.queryByLabelText('New name')).toBeNull();
    await groupHeading('brand');

    // Store is untouched.
    expect(getTestToken(doc.tokenStore, SET_ID, 'brand.primary')).toBeDefined();
    expect(
      getTestToken(doc.tokenStore, SET_ID, 'brand.secondary'),
    ).toBeDefined();
  });

  it('Duplicate: right-click brand folder, click Duplicate — adds copies under "brand-copy"', async () => {
    const { user, doc } = await openPanelWithBrandFolder();

    const folderRow = await groupHeading('brand');
    await user.pointer({ keys: '[MouseRight]', target: folderRow });

    const duplicateItem = await screen.findByRole('menuitem', {
      name: 'Duplicate',
    });
    await user.click(duplicateItem);

    expect(
      getTestToken(doc.tokenStore, SET_ID, 'brand-copy.primary'),
    ).toBeDefined();
    expect(
      getTestToken(doc.tokenStore, SET_ID, 'brand-copy.secondary'),
    ).toBeDefined();
    expect(getTestToken(doc.tokenStore, SET_ID, 'brand.primary')).toBeDefined();
    expect(
      getTestToken(doc.tokenStore, SET_ID, 'brand.secondary'),
    ).toBeDefined();
  });

  it('Rename: collision with another folder is rejected — originals untouched, error visible', async () => {
    const { user, doc } = await renderWithDoc(<TokensView />, {
      setup: (doc) => {
        addTestSet(doc.tokenStore, {
          id: SET_ID,
          name: SET_NAME,
          tokens: {
            'brand.primary': {
              name: 'brand.primary',
              type: 'color',
              value: { type: 'color', source: '#ff0000' },
            },
            'tone.primary': {
              name: 'tone.primary',
              type: 'color',
              value: { type: 'color', source: '#0000ff' },
            },
          },
        });
      },
    });

    const folderRow = await groupHeading('brand');
    await user.pointer({ keys: '[MouseRight]', target: folderRow });

    const renameItem = await screen.findByRole('menuitem', { name: 'Rename' });
    await user.click(renameItem);

    const input = await screen.findByLabelText('New name');
    await user.clear(input);
    await user.keyboard('tone');
    await user.keyboard('{Enter}');

    // Error surface is visible inline.
    await screen.findByText(/already exist/i);

    // Original tokens both still present — no half-rename.
    expect(getTestToken(doc.tokenStore, SET_ID, 'brand.primary')).toBeDefined();
    expect(getTestToken(doc.tokenStore, SET_ID, 'tone.primary')).toBeDefined();
  });
});

describe('Tokens panel — Token pill context menu', () => {
  afterEach(() => cleanup());

  it('offers the Token commands — and no group items', async () => {
    const { user } = await openPanelWithBrandFolder();

    const pill = await screen.findByRole('button', { name: /^primary/ });
    await user.pointer({ keys: '[MouseRight]', target: pill });

    // Nothing is selected, so there is nothing to apply to: the menu is the
    // Token commands alone. Move-between-Sets needs somewhere to go; this
    // document has one Set, so the submenu is correctly absent rather than empty.
    await screen.findByRole('menuitem', { name: 'Edit' });
    expect(
      screen.getAllByRole('menuitem').map((item) => item.textContent),
    ).toEqual(['Edit', 'Duplicate', 'Copy name', 'Delete']);

    // No group items on a Token's own menu.
    expect(screen.queryByRole('menuitem', { name: /^Rename/ })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: /group/ })).toBeNull();
  });

  it('Edit opens the Token editor on that Token', async () => {
    const { user } = await openPanelWithBrandFolder();

    const pill = await screen.findByRole('button', { name: /^primary/ });
    await user.pointer({ keys: '[MouseRight]', target: pill });
    await user.click(await screen.findByRole('menuitem', { name: 'Edit' }));

    const dialog = await screen.findByRole('dialog', { name: 'Edit Token' });
    const nameInput = within(dialog).getByLabelText('Name') as HTMLInputElement;
    expect(nameInput.value).toBe('brand.primary');
  });

  it('left-click with nothing selected opens the editor', async () => {
    const { user } = await openPanelWithBrandFolder();

    await user.click(await screen.findByRole('button', { name: /^primary/ }));

    const dialog = await screen.findByRole('dialog', { name: 'Edit Token' });
    expect(
      (within(dialog).getByLabelText('Name') as HTMLInputElement).value,
    ).toBe('brand.primary');
  });
});
