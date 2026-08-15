/**
 * Chrome + edit-popup behaviour of the Tokens left panel.
 *
 * The panel's information architecture (Team / Themes / Token Sets / registry
 * type catalog) is covered by `TokensPanel.dom.test.tsx`, and its Token CRUD by
 * `TokensPanelCrud.dom.test.tsx`. This file keeps the surface's own chrome
 * contract: the header, the pop-out / close actions, and the beside-panel edit
 * popup's re-target behaviour.
 *
 * Trophy-style: a real `WorkspaceDoc` via `renderWithDoc`, driven the way a user
 * would, asserting the variable store rather than callback spies. The panel
 * mounts without a workspace catalog here, which is the degraded editor path.
 */
import { describe, expect, it, afterEach, vi } from 'vitest';
import { screen, cleanup, act } from '@testing-library/react';
import type userEvent from '@testing-library/user-event';
import type { Variable } from '@repo/engine/variables';
import type { WorkspaceDoc } from '@repo/workspace';
import { VariablesView } from '@/features/variables/panel';
import { renderWithDoc } from '../../_test-utils';
import { getTestVariable, setTestVariable } from '../../_variableTestUtils';

/**
 * The active Set the view picks is the FIRST Set in cascade order. Fresh
 * documents intentionally have no Sets, so this fixture creates one.
 */
let activeSetId = '';

function seedSet(doc: WorkspaceDoc) {
  activeSetId = 'variables-view-set';
  doc.variableStore.addSet({ id: activeSetId, name: 'Core', variables: {} });
  setTestVariable(doc.variableStore, activeSetId, 'color.brand', {
    name: 'color.brand',
    type: 'color',
    value: { type: 'color', source: '#ff0000ff' },
  } satisfies Variable);
}

function renderView() {
  const onClose = vi.fn();
  const onPopOut = vi.fn();
  return renderWithDoc(
    <VariablesView onClose={onClose} onPopOut={onPopOut} />,
    { setup: seedSet },
  ).then((handle) => ({ ...handle, onClose, onPopOut }));
}

/**
 * Open the EDIT popup for the seeded `brand` Token. `VariableList` surfaces
 * edit through the row's right-click context menu "Edit…" item (a left-click
 * applies the Token to the current canvas selection, not opens edit).
 */
async function openEditForBrand(user: ReturnType<typeof userEvent.setup>) {
  const row = screen.getByRole('button', { name: /^brand/ });
  await user.pointer({ keys: '[MouseRight]', target: row });
  await user.click(await screen.findByRole('menuitem', { name: /^Edit/ }));
}

async function openEditForRenamed(user: ReturnType<typeof userEvent.setup>) {
  const row = await screen.findByRole('button', { name: /^renamed/ });
  await user.pointer({ keys: '[MouseRight]', target: row });
  await user.click(await screen.findByRole('menuitem', { name: /^Edit/ }));
}

describe('Tokens panel — chrome + beside-panel edit popup', () => {
  afterEach(() => cleanup());

  it('opens on the list (seeded Token visible, header reads "Tokens", no Back button)', async () => {
    await renderView();

    expect(screen.getByRole('button', { name: /^brand/ })).toBeTruthy();
    expect(screen.getByText('Tokens')).toBeTruthy();
    // There is no in-card drill-down anymore → never a Back button.
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
  });

  it('"New token" opens the EditVariableModal popup (portaled dialog titled "New Token")', async () => {
    const { user } = await renderView();

    await user.click(screen.getByRole('button', { name: /New token/i }));

    expect(await screen.findByRole('dialog')).toBeTruthy();
    // The popup is the create form, not an in-card screen.
    expect(await screen.findByText('New Token')).toBeTruthy();
  });

  it('edit flow: right-click a row → Edit… → the popup opens populated with the Token name', async () => {
    const { user } = await renderView();

    await openEditForBrand(user);

    expect(await screen.findByRole('dialog')).toBeTruthy();
    expect(await screen.findByText('Edit Token')).toBeTruthy();
    const nameInput = (await screen.findByLabelText('Name')) as HTMLInputElement;
    expect(nameInput.value).toBe('color.brand');
  });

  it('remounts a stale draft when the same Token is edited again at its remotely moved path', async () => {
    const { user, doc } = await renderView();
    await openEditForBrand(user);
    await user.type(screen.getByLabelText('Description'), 'stale local draft');

    const variableId = getTestVariable(doc.variableStore, activeSetId, 'color.brand')?.id;
    if (!variableId) throw new Error('Seeded Token is missing its ID');
    act(() => {
      const moved = doc.variableStore.moveVariable({
        variableId,
        expectedSource: { setId: activeSetId, path: 'color.brand' },
        destination: { setId: activeSetId, path: 'color.renamed' },
      });
      expect(moved.ok).toBe(true);
    });

    expect(screen.getByRole('alert').textContent).toMatch(/moved|changed/i);
    await openEditForRenamed(user);

    expect(screen.queryByRole('alert')).toBeNull();
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('color.renamed');
    expect((screen.getByLabelText('Description') as HTMLInputElement).value).toBe('');
    expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('✕ calls onClose; ⤢ calls onPopOut', async () => {
    const { user, onClose, onPopOut } = await renderView();

    expect(screen.getByRole('button', { name: 'Close' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Open in manager' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Open in manager' }));
    expect(onPopOut).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
