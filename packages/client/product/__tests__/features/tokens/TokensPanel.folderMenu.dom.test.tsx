/**
 * The dot-folder row context menu on the Tokens panel — right-click on a folder
 * row exposes Rename / Duplicate / Delete. Rename swaps the folder label for an
 * inline editable input (mirrors `SetRow.tsx`'s in-place rename UX).
 *
 * Written originally against the advanced manager; the menu was never that
 * surface's own — it belongs to the shared `TokenList`, which the panel renders
 * — so the cases moved here rather than being deleted with the manager.
 */
import { describe, expect, it, afterEach } from 'vitest';
import { screen, cleanup } from '@testing-library/react';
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

  // Ensure the colors set is the active one — the auto-select on first mount
  // should pick it because it's the only set, but be defensive.
  const sidebarRow = screen.queryByRole('button', { name: new RegExp(SET_NAME, 'i') });
  if (sidebarRow) {
    await result.user.click(sidebarRow);
  }

  return result;
}

describe('Tokens panel — folder row context menu', () => {
  afterEach(() => cleanup());

  it('Rename: right-click brand folder, click Rename, type "tone", press Enter — tokens move under "tone"', async () => {
    const { user, doc } = await openPanelWithBrandFolder();

    const folderRow = await screen.findByRole('button', { name: /^brand$/ });
    await user.pointer({ keys: '[MouseRight]', target: folderRow });

    const renameItem = await screen.findByRole('menuitem', { name: 'Rename' });
    await user.click(renameItem);

    const input = await screen.findByLabelText('New name');
    await user.clear(input);
    await user.keyboard('tone');
    await user.keyboard('{Enter}');

    expect(getTestToken(doc.tokenStore, SET_ID, 'tone.primary')).toBeDefined();
    expect(getTestToken(doc.tokenStore, SET_ID, 'tone.secondary')).toBeDefined();
    expect(getTestToken(doc.tokenStore, SET_ID, 'brand.primary')).toBeUndefined();
    expect(getTestToken(doc.tokenStore, SET_ID, 'brand.secondary')).toBeUndefined();
  }, 15_000);

  it('Delete: right-click brand folder, click Delete — every token under brand is removed', async () => {
    const { user, doc } = await openPanelWithBrandFolder();

    const folderRow = await screen.findByRole('button', { name: /^brand$/ });
    await user.pointer({ keys: '[MouseRight]', target: folderRow });

    const deleteItem = await screen.findByRole('menuitem', { name: 'Delete' });
    await user.click(deleteItem);

    // Confirm dialog wires through useConfirmDialog — click "Delete group".
    const confirmBtn = await screen.findByRole('button', { name: /Delete group/i });
    await user.click(confirmBtn);

    const stored = doc.tokenStore.getSet(SET_ID)?.tokens ?? {};
    expect(Object.keys(stored)).toEqual([]);
  });

  it('Rename: Escape cancels without committing — input disappears, store untouched', async () => {
    const { user, doc } = await openPanelWithBrandFolder();

    const folderRow = await screen.findByRole('button', { name: /^brand$/ });
    await user.pointer({ keys: '[MouseRight]', target: folderRow });

    const renameItem = await screen.findByRole('menuitem', { name: 'Rename' });
    await user.click(renameItem);

    const input = await screen.findByLabelText('New name');
    await user.clear(input);
    await user.keyboard('something-else');
    await user.keyboard('{Escape}');

    // Input is gone, folder row is back.
    expect(screen.queryByLabelText('New name')).toBeNull();
    await screen.findByRole('button', { name: /^brand$/ });

    // Store is untouched.
    expect(getTestToken(doc.tokenStore, SET_ID, 'brand.primary')).toBeDefined();
    expect(getTestToken(doc.tokenStore, SET_ID, 'brand.secondary')).toBeDefined();
  });

  it('Duplicate: right-click brand folder, click Duplicate — adds copies under "brand-copy"', async () => {
    const { user, doc } = await openPanelWithBrandFolder();

    const folderRow = await screen.findByRole('button', { name: /^brand$/ });
    await user.pointer({ keys: '[MouseRight]', target: folderRow });

    const duplicateItem = await screen.findByRole('menuitem', { name: 'Duplicate' });
    await user.click(duplicateItem);

    expect(getTestToken(doc.tokenStore, SET_ID, 'brand-copy.primary')).toBeDefined();
    expect(getTestToken(doc.tokenStore, SET_ID, 'brand-copy.secondary')).toBeDefined();
    expect(getTestToken(doc.tokenStore, SET_ID, 'brand.primary')).toBeDefined();
    expect(getTestToken(doc.tokenStore, SET_ID, 'brand.secondary')).toBeDefined();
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

    const sidebarRow = screen.queryByRole('button', { name: new RegExp(SET_NAME, 'i') });
    if (sidebarRow) await user.click(sidebarRow);

    const folderRow = await screen.findByRole('button', { name: /^brand$/ });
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

describe('advanced Token manager — Token row context menu', () => {
  afterEach(() => cleanup());

  it('offers the same Token commands as the basic panel — and no group items', async () => {
    const { user } = await openPanelWithBrandFolder();

    // The token row's accessible name is the leaf segment ("primary") plus
    // its ValuePreview text (color hex). Matching on the leaf segment with a
    // word boundary excludes "secondary".
    const row = await screen.findByRole('button', { name: /\bprimary\b/ });
    await user.pointer({ keys: '[MouseRight]', target: row });

    const editItem = await screen.findByRole('menuitem', { name: /^Edit/ });
    expect(editItem).toBeTruthy();

    const deleteItem = await screen.findByRole('menuitem', { name: /Delete Token/ });
    expect(deleteItem).toBeTruthy();

    // Both surfaces drive the SAME Token commands.
    expect(screen.getByRole('menuitem', { name: 'Duplicate' })).toBeTruthy();
    // Move-between-Sets needs somewhere to go; this document has one Set, so
    // the submenu is correctly absent rather than empty.
    expect(screen.queryByRole('menuitem', { name: /Move to set/i })).toBeNull();

    // These items must be gone from the token row's menu.
    expect(screen.queryByRole('menuitem', { name: /^Rename$/ })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: /Rename group/ })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: /Duplicate group/ })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: /^Delete group/ })).toBeNull();
  });

  it('Edit menu item opens the EditTokenModal', async () => {
    const { user } = await openPanelWithBrandFolder();

    const row = await screen.findByRole('button', { name: /\bprimary\b/ });
    await user.pointer({ keys: '[MouseRight]', target: row });
    await user.click(await screen.findByRole('menuitem', { name: /^Edit/ }));

    // Modal opens — the Name input is in the DOM with the token's current
    // (leaf) name. The exact content isn't load-bearing here, only that the
    // modal opened in edit mode for this token.
    const nameInput = (await screen.findByLabelText('Name')) as HTMLInputElement;
    expect(nameInput.value).toBe('brand.primary');
  });

  it('left-click on a token row in the manager does NOT open the modal', async () => {
    const { user } = await openPanelWithBrandFolder();

    const row = await screen.findByRole('button', { name: /\bprimary\b/ });
    await user.click(row);

    // No modal — Name field is not in the DOM.
    expect(screen.queryByLabelText('Name')).toBeNull();
  });
});
