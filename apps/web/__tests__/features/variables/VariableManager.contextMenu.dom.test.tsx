/**
 * Integration tests for the dot-folder row context menu in the
 * Variable Manager — right-click on a folder row exposes Rename /
 * Duplicate / Delete. Rename swaps the folder label for an inline
 * editable input (mirrors `SetRow.tsx`'s in-place rename UX).
 */
import { describe, expect, it, afterEach } from 'vitest';
import React, { useMemo } from 'react';
import { screen, cleanup } from '@testing-library/react';
import { VariableManager } from '@/features/variables/manager/components/VariableManager';
import { VariableManagerVisibilityProvider } from '@/features/variables/manager/hooks/useVariableManagerVisibility';
import { renderWithDoc } from '../../_test-utils';

const SET_ID = 'colors-set';
const SET_NAME = 'Colors';

function ManagerHarness() {
  // Force the manager open with a non-undefined anchor.
  const visibility = useMemo(
    () => ({
      open: true,
      minimized: false,
      anchor: { x: 0, y: 0 },
      toggle: () => {},
      close: () => {},
      minimize: () => {},
      expand: () => {},
    }),
    [],
  );
  return (
    <VariableManagerVisibilityProvider value={visibility}>
      <VariableManager />
    </VariableManagerVisibilityProvider>
  );
}

async function openManagerWithBrandFolder() {
  const result = await renderWithDoc(<ManagerHarness />, {
    setup: (doc) => {
      doc.variableStore.addSet({
        id: SET_ID,
        name: SET_NAME,
        variables: {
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

describe('VariableManager — folder row context menu', () => {
  afterEach(() => cleanup());

  it('Rename: right-click brand folder, click Rename, type "tone", press Enter — variables move under "tone"', async () => {
    const { user, doc } = await openManagerWithBrandFolder();

    const folderRow = await screen.findByRole('button', { name: /^brand$/ });
    await user.pointer({ keys: '[MouseRight]', target: folderRow });

    const renameItem = await screen.findByRole('button', { name: 'Rename' });
    await user.click(renameItem);

    const input = await screen.findByLabelText('New name');
    await user.clear(input);
    await user.keyboard('tone');
    await user.keyboard('{Enter}');

    const stored = doc.variableStore.getSet(SET_ID)?.variables ?? {};
    const keys = Object.keys(stored).sort();
    expect(keys).toEqual(['tone.primary', 'tone.secondary']);
  });

  it('Delete: right-click brand folder, click Delete — every variable under brand is removed', async () => {
    const { user, doc } = await openManagerWithBrandFolder();

    const folderRow = await screen.findByRole('button', { name: /^brand$/ });
    await user.pointer({ keys: '[MouseRight]', target: folderRow });

    const deleteItem = await screen.findByRole('button', { name: 'Delete' });
    await user.click(deleteItem);

    // Confirm dialog wires through useConfirmDialog — click "Delete group".
    const confirmBtn = await screen.findByRole('button', { name: /Delete group/i });
    await user.click(confirmBtn);

    const stored = doc.variableStore.getSet(SET_ID)?.variables ?? {};
    expect(Object.keys(stored)).toEqual([]);
  });

  it('Rename: Escape cancels without committing — input disappears, store untouched', async () => {
    const { user, doc } = await openManagerWithBrandFolder();

    const folderRow = await screen.findByRole('button', { name: /^brand$/ });
    await user.pointer({ keys: '[MouseRight]', target: folderRow });

    const renameItem = await screen.findByRole('button', { name: 'Rename' });
    await user.click(renameItem);

    const input = await screen.findByLabelText('New name');
    await user.clear(input);
    await user.keyboard('something-else');
    await user.keyboard('{Escape}');

    // Input is gone, folder row is back.
    expect(screen.queryByLabelText('New name')).toBeNull();
    await screen.findByRole('button', { name: /^brand$/ });

    // Store is untouched.
    const stored = doc.variableStore.getSet(SET_ID)?.variables ?? {};
    expect(Object.keys(stored).sort()).toEqual(['brand.primary', 'brand.secondary']);
  });

  it('Duplicate: right-click brand folder, click Duplicate — adds copies under "brand-copy"', async () => {
    const { user, doc } = await openManagerWithBrandFolder();

    const folderRow = await screen.findByRole('button', { name: /^brand$/ });
    await user.pointer({ keys: '[MouseRight]', target: folderRow });

    const duplicateItem = await screen.findByRole('button', { name: 'Duplicate' });
    await user.click(duplicateItem);

    const stored = doc.variableStore.getSet(SET_ID)?.variables ?? {};
    expect(Object.keys(stored).sort()).toEqual([
      'brand-copy.primary',
      'brand-copy.secondary',
      'brand.primary',
      'brand.secondary',
    ]);
  });

  it('Rename: collision with another folder is rejected — originals untouched, error visible', async () => {
    const { user, doc } = await renderWithDoc(<ManagerHarness />, {
      setup: (doc) => {
        doc.variableStore.addSet({
          id: SET_ID,
          name: SET_NAME,
          variables: {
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

    const renameItem = await screen.findByRole('button', { name: 'Rename' });
    await user.click(renameItem);

    const input = await screen.findByLabelText('New name');
    await user.clear(input);
    await user.keyboard('tone');
    await user.keyboard('{Enter}');

    // Error surface is visible inline.
    await screen.findByText(/already exist/i);

    // Original variables both still present — no half-rename.
    const stored = doc.variableStore.getSet(SET_ID)?.variables ?? {};
    expect(Object.keys(stored).sort()).toEqual(['brand.primary', 'tone.primary']);
  });
});
