/**
 * The group context menu on the Tokens panel — right-click on a group heading
 * (the dot-path prefix above its pills) exposes Rename / Duplicate / Delete.
 * Rename swaps the heading for an inline editable input (mirrors `SetRow.tsx`'s
 * in-place rename UX). The pill's own menu is covered at the end.
 */
import { describe, expect, it, afterEach } from 'vitest';
import { act, screen, cleanup, waitFor, within } from '@testing-library/react';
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

  it('cancels rename, renames, duplicates and deletes the original folder through its real menu', async () => {
    const { user, doc } = await openPanelWithBrandFolder();
    const original = () => doc.tokenStore.getSet(SET_ID)?.tokens;
    const readFolder = () =>
      [...(original()?.values() ?? [])].sort((a, b) =>
        a.path.localeCompare(b.path),
      );
    const baseline = structuredClone(readFolder());
    const read = (path: string) => getTestToken(doc.tokenStore, SET_ID, path);
    const open = async (label: string) => {
      await user.pointer({
        keys: '[MouseRight]',
        target: await groupHeading('brand'),
      });
      await user.click(await screen.findByRole('menuitem', { name: label }));
    };
    const rename = async (name: string, key: 'Enter' | 'Escape') => {
      await open('Rename');
      const input = await screen.findByLabelText('New name');
      await user.clear(input);
      await user.keyboard(name);
      await user.keyboard(`{${key}}`);
      await waitFor(() =>
        expect(screen.queryByLabelText('New name')).toBeNull(),
      );
    };
    const restoreFolder = async () => {
      await act(async () => doc.undo.undoAsync());
      expect(readFolder()).toEqual(baseline);
      await groupHeading('brand');
    };

    const depth = doc.undo.undoStackLength;
    await rename('something-else', 'Escape');
    await groupHeading('brand');
    expect(readFolder()).toEqual(baseline);
    expect(doc.undo.undoStackLength).toBe(depth);

    doc.undo.stopCapturing();
    await rename('tone', 'Enter');
    expect(read('tone.primary')).toBeDefined();
    expect(read('tone.secondary')).toBeDefined();
    expect(read('brand.primary')).toBeUndefined();
    expect(read('brand.secondary')).toBeUndefined();
    await restoreFolder();

    doc.undo.stopCapturing();
    await open('Duplicate');
    expect(read('brand-copy.primary')).toBeDefined();
    expect(read('brand-copy.secondary')).toBeDefined();
    expect(read('brand.primary')).toBeDefined();
    expect(read('brand.secondary')).toBeDefined();
    await restoreFolder();

    await open('Delete');
    await user.click(
      await screen.findByRole('button', { name: /Delete group/i }),
    );
    await waitFor(() => expect(original()?.size).toBe(0));
  }, 15_000);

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

  it('offers only Token commands and opens the same Token by menu and by left click', async () => {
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
    await user.click(await screen.findByRole('menuitem', { name: 'Edit' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit Token' });
    const nameInput = within(dialog).getByLabelText('Name') as HTMLInputElement;
    expect(nameInput.value).toBe('brand.primary');
    await user.click(
      within(dialog).getByRole('button', { name: 'Close token editor' }),
    );
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Edit Token' })).toBeNull(),
    );

    await user.click(await screen.findByRole('button', { name: /^primary/ }));
    const reopened = await screen.findByRole('dialog', { name: 'Edit Token' });
    expect(reopened).not.toBe(dialog);
    expect(within(reopened).getByLabelText('Name')).toHaveProperty(
      'value',
      'brand.primary',
    );
  });
});
