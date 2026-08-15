/**
 * Integration tests for the dot-folder row context menu in the
 * Variable Manager — right-click on a folder row exposes Rename /
 * Duplicate / Delete. Rename swaps the folder label for an inline
 * editable input (mirrors `SetRow.tsx`'s in-place rename UX).
 */
import { describe, expect, it, afterEach } from 'vitest';
import { useMemo } from 'react';
import { screen, cleanup } from '@testing-library/react';
import { VariableManager } from '@/features/variables/manager/components/VariableManager';
import { VariableManagerVisibilityProvider } from '@/features/variables/manager/hooks/useVariableManagerVisibility';
import { renderWithDoc } from '../../_test-utils';
import { addTestSet, getTestVariable } from '../../_variableTestUtils';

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
      addTestSet(doc.variableStore, {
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

    const renameItem = await screen.findByRole('menuitem', { name: 'Rename' });
    await user.click(renameItem);

    const input = await screen.findByLabelText('New name');
    await user.clear(input);
    await user.keyboard('tone');
    await user.keyboard('{Enter}');

    expect(getTestVariable(doc.variableStore, SET_ID, 'tone.primary')).toBeDefined();
    expect(getTestVariable(doc.variableStore, SET_ID, 'tone.secondary')).toBeDefined();
    expect(getTestVariable(doc.variableStore, SET_ID, 'brand.primary')).toBeUndefined();
    expect(getTestVariable(doc.variableStore, SET_ID, 'brand.secondary')).toBeUndefined();
  }, 15_000);

  it('Delete: right-click brand folder, click Delete — every variable under brand is removed', async () => {
    const { user, doc } = await openManagerWithBrandFolder();

    const folderRow = await screen.findByRole('button', { name: /^brand$/ });
    await user.pointer({ keys: '[MouseRight]', target: folderRow });

    const deleteItem = await screen.findByRole('menuitem', { name: 'Delete' });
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
    expect(getTestVariable(doc.variableStore, SET_ID, 'brand.primary')).toBeDefined();
    expect(getTestVariable(doc.variableStore, SET_ID, 'brand.secondary')).toBeDefined();
  });

  it('Duplicate: right-click brand folder, click Duplicate — adds copies under "brand-copy"', async () => {
    const { user, doc } = await openManagerWithBrandFolder();

    const folderRow = await screen.findByRole('button', { name: /^brand$/ });
    await user.pointer({ keys: '[MouseRight]', target: folderRow });

    const duplicateItem = await screen.findByRole('menuitem', { name: 'Duplicate' });
    await user.click(duplicateItem);

    expect(getTestVariable(doc.variableStore, SET_ID, 'brand-copy.primary')).toBeDefined();
    expect(getTestVariable(doc.variableStore, SET_ID, 'brand-copy.secondary')).toBeDefined();
    expect(getTestVariable(doc.variableStore, SET_ID, 'brand.primary')).toBeDefined();
    expect(getTestVariable(doc.variableStore, SET_ID, 'brand.secondary')).toBeDefined();
  });

  it('Rename: collision with another folder is rejected — originals untouched, error visible', async () => {
    const { user, doc } = await renderWithDoc(<ManagerHarness />, {
      setup: (doc) => {
        addTestSet(doc.variableStore, {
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

    const renameItem = await screen.findByRole('menuitem', { name: 'Rename' });
    await user.click(renameItem);

    const input = await screen.findByLabelText('New name');
    await user.clear(input);
    await user.keyboard('tone');
    await user.keyboard('{Enter}');

    // Error surface is visible inline.
    await screen.findByText(/already exist/i);

    // Original variables both still present — no half-rename.
    expect(getTestVariable(doc.variableStore, SET_ID, 'brand.primary')).toBeDefined();
    expect(getTestVariable(doc.variableStore, SET_ID, 'tone.primary')).toBeDefined();
  });
});

describe('VariableManager — variable row context menu', () => {
  afterEach(() => cleanup());

  it('offers the same Token commands as the basic panel — and no group items', async () => {
    const { user } = await openManagerWithBrandFolder();

    // The variable row's accessible name is the leaf segment ("primary") plus
    // its ValuePreview text (color hex). Matching on the leaf segment with a
    // word boundary excludes "secondary".
    const row = await screen.findByRole('button', { name: /\bprimary\b/ });
    await user.pointer({ keys: '[MouseRight]', target: row });

    const editItem = await screen.findByRole('menuitem', { name: /^Edit/ });
    expect(editItem).toBeTruthy();

    const deleteItem = await screen.findByRole('menuitem', { name: /Delete Token/ });
    expect(deleteItem).toBeTruthy();

    // Spec §10.4/§10.5: both surfaces drive the SAME Token commands.
    expect(screen.getByRole('menuitem', { name: 'Duplicate' })).toBeTruthy();
    // Move-between-Sets needs somewhere to go; this document has one Set, so
    // the submenu is correctly absent rather than empty.
    expect(screen.queryByRole('menuitem', { name: /Move to set/i })).toBeNull();

    // These items must be gone from the variable row's menu.
    expect(screen.queryByRole('menuitem', { name: /^Rename$/ })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: /Rename group/ })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: /Duplicate group/ })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: /^Delete group/ })).toBeNull();
  });

  it('Edit menu item opens the EditVariableModal', async () => {
    const { user } = await openManagerWithBrandFolder();

    const row = await screen.findByRole('button', { name: /\bprimary\b/ });
    await user.pointer({ keys: '[MouseRight]', target: row });
    await user.click(await screen.findByRole('menuitem', { name: /^Edit/ }));

    // Modal opens — the Name input is in the DOM with the variable's current
    // (leaf) name. The exact content isn't load-bearing here, only that the
    // modal opened in edit mode for this variable.
    const nameInput = (await screen.findByLabelText('Name')) as HTMLInputElement;
    expect(nameInput.value).toBe('brand.primary');
  });

  it('left-click on a variable row in the manager does NOT open the modal', async () => {
    const { user } = await openManagerWithBrandFolder();

    const row = await screen.findByRole('button', { name: /\bprimary\b/ });
    await user.click(row);

    // No modal — Name field is not in the DOM.
    expect(screen.queryByLabelText('Name')).toBeNull();
  });
});
