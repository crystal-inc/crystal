/**
 * Integration test for the shared `useVariableListActions` hook — drives it
 * through a tiny harness that exposes each handler as a button, then asserts
 * the resulting state in the WorkspaceDoc's variable store (delete asks for
 * confirmation before removing, rename calls through, create-state toggles).
 *
 * Trophy-style: a real `WorkspaceDoc` via `renderWithDoc`, driven the way the
 * manager would, asserting on store state rather than callback spies.
 */
import { describe, expect, it, afterEach } from 'vitest';
import React from 'react';
import { screen, cleanup } from '@testing-library/react';
import type { Variable } from '@repo/engine/variables';
import type { WorkspaceDoc } from '@repo/workspace';
import { useVariableListActions } from '@/features/variables/shared/hooks';
import { renderWithDoc } from '../../_test-utils';

const SET_ID = 'palette';

function seedSet(doc: WorkspaceDoc) {
  doc.variableStore.addSet({
    id: SET_ID,
    name: 'Palette',
    variables: {
      'color.brand': {
        name: 'color.brand',
        type: 'color',
        value: { type: 'color', source: '#ff0000ff' },
      } satisfies Variable,
      'color.cta': {
        name: 'color.cta',
        type: 'color',
        value: { type: 'color', source: '#00ff00ff' },
      } satisfies Variable,
    },
  });
}

function Harness({ activeSetId }: { activeSetId: string | null }) {
  const {
    editingPath,
    creatingType,
    setEditingPath,
    setCreatingType,
    handleCloseEdit,
    handleDeleteVariable,
    handleRenameGroup,
    handleDuplicateGroup,
    handleDeleteGroup,
    confirmDialog,
  } = useVariableListActions(activeSetId);

  return (
    <>
      <div>editingPath: {editingPath ?? 'null'}</div>
      <div>creatingType: {creatingType ?? 'null'}</div>
      <button type="button" onClick={() => handleDeleteVariable('color.brand')}>
        Delete brand
      </button>
      <button type="button" onClick={() => handleRenameGroup('color', 'palette')}>
        Rename group
      </button>
      <button type="button" onClick={() => handleDuplicateGroup('color')}>
        Duplicate group
      </button>
      <button type="button" onClick={() => handleDeleteGroup('color')}>
        Trigger delete group
      </button>
      <button type="button" onClick={() => setEditingPath('color.brand')}>
        Edit brand
      </button>
      <button type="button" onClick={() => setCreatingType('color')}>
        Create color
      </button>
      <button type="button" onClick={handleCloseEdit}>
        Close edit
      </button>
      {confirmDialog}
    </>
  );
}

describe('useVariableListActions', () => {
  afterEach(() => cleanup());

  it('deleting a variable asks for confirmation, then removes it on confirm', async () => {
    const { user, doc } = await renderWithDoc(<Harness activeSetId={SET_ID} />, {
      setup: seedSet,
    });

    await user.click(screen.getByRole('button', { name: 'Delete brand' }));

    // Confirmation dialog appears — nothing removed yet.
    expect(screen.getByText(/Delete variable "color.brand"/)).toBeTruthy();
    expect(doc.variableStore.getSet(SET_ID)?.variables['color.brand']).toBeDefined();

    // Confirm — the destructive button is labelled "Delete".
    await user.click(screen.getByRole('button', { name: 'Delete', exact: true }));

    expect(doc.variableStore.getSet(SET_ID)?.variables['color.brand']).toBeUndefined();
    // Sibling untouched.
    expect(doc.variableStore.getSet(SET_ID)?.variables['color.cta']).toBeDefined();
  });

  it('cancelling the delete confirmation leaves the variable in place', async () => {
    const { user, doc } = await renderWithDoc(<Harness activeSetId={SET_ID} />, {
      setup: seedSet,
    });

    await user.click(screen.getByRole('button', { name: 'Delete brand' }));
    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(doc.variableStore.getSet(SET_ID)?.variables['color.brand']).toBeDefined();
  });

  it('renaming a group calls through to the store', async () => {
    const { user, doc } = await renderWithDoc(<Harness activeSetId={SET_ID} />, {
      setup: seedSet,
    });

    await user.click(screen.getByRole('button', { name: 'Rename group' }));

    const vars = doc.variableStore.getSet(SET_ID)?.variables ?? {};
    expect(vars['palette.brand']).toBeDefined();
    expect(vars['palette.cta']).toBeDefined();
    expect(vars['color.brand']).toBeUndefined();
  });

  it('duplicating a group calls through to the store', async () => {
    const { user, doc } = await renderWithDoc(<Harness activeSetId={SET_ID} />, {
      setup: seedSet,
    });

    await user.click(screen.getByRole('button', { name: 'Duplicate group' }));

    const vars = doc.variableStore.getSet(SET_ID)?.variables ?? {};
    // Originals stay; a `-copy` group lands alongside them.
    expect(vars['color.brand']).toBeDefined();
    expect(vars['color-copy.brand']).toBeDefined();
    expect(vars['color-copy.cta']).toBeDefined();
  });

  it('deleting a group asks for confirmation, then removes every member on confirm', async () => {
    const { user, doc } = await renderWithDoc(<Harness activeSetId={SET_ID} />, {
      setup: seedSet,
    });

    await user.click(screen.getByRole('button', { name: 'Trigger delete group' }));
    expect(screen.getByText(/Delete group "color"/)).toBeTruthy();

    // The confirm dialog's destructive button is labelled "Delete group".
    await user.click(screen.getByRole('button', { name: 'Delete group', exact: true }));

    const vars = doc.variableStore.getSet(SET_ID)?.variables ?? {};
    expect(vars['color.brand']).toBeUndefined();
    expect(vars['color.cta']).toBeUndefined();
  });

  it('create / edit state toggles and closes', async () => {
    const { user } = await renderWithDoc(<Harness activeSetId={SET_ID} />, {
      setup: seedSet,
    });

    expect(screen.getByText('editingPath: null')).toBeTruthy();
    expect(screen.getByText('creatingType: null')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Edit brand' }));
    expect(screen.getByText('editingPath: color.brand')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Close edit' }));
    expect(screen.getByText('editingPath: null')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Create color' }));
    expect(screen.getByText('creatingType: color')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Close edit' }));
    expect(screen.getByText('creatingType: null')).toBeTruthy();
  });

  it('handlers no-op when no set is active', async () => {
    const { user, doc } = await renderWithDoc(<Harness activeSetId={null} />, {
      setup: seedSet,
    });

    await user.click(screen.getByRole('button', { name: 'Delete brand' }));
    // No confirmation dialog, no removal — the guard short-circuits.
    expect(screen.queryByText(/Delete variable/)).toBeNull();
    expect(doc.variableStore.getSet(SET_ID)?.variables['color.brand']).toBeDefined();
  });
});
