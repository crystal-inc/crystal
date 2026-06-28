/**
 * Integration test for `VariablesView` — the host-agnostic vertical drill-down
 * (List → Edit → Type-picker) over the reusable `ViewStack` primitive, now
 * re-hosted as an in-sidebar card view (previously the floating `VariablesPopover`).
 *
 * Trophy-style: a real `WorkspaceDoc` via `renderWithDoc`, driven the way a user
 * would, asserting on the variable store / rendered views rather than callback
 * spies. The view lifts a single `useVariableDraft`, so a push/pop never destroys
 * form state — these tests exercise that by drilling in and back out.
 */
import { describe, expect, it, afterEach, vi } from 'vitest';
import React from 'react';
import { screen, cleanup } from '@testing-library/react';
import type userEvent from '@testing-library/user-event';
import type { Variable } from '@repo/engine/variables';
import type { WorkspaceDoc } from '@repo/workspace';
import { VariablesView } from '@/features/variables/panel';
import { renderWithDoc } from '../../_test-utils';

/**
 * The active set the view picks is the FIRST set in the store — the seeded
 * `global` set a fresh doc cold-boots with (its id is a random `set-<uuid>`).
 * We capture that real id during setup so assertions read the same set the
 * view renders, then seed a token into it.
 */
let activeSetId = '';

function seedSet(doc: WorkspaceDoc) {
  activeSetId = doc.variableStore.getSets().keys().next().value ?? '';
  doc.variableStore.setVariable(activeSetId, 'color.brand', {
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
 * Drill into the EDIT view for the seeded `brand` token. `VariableList` surfaces
 * edit through the row's right-click context menu "Edit…" item (a left-click
 * applies the variable to the current canvas selection, not opens edit), so the
 * drill-down is reached the same way.
 */
async function openEditForBrand(user: ReturnType<typeof userEvent.setup>) {
  const row = screen.getByRole('button', { name: /^brand/ });
  await user.pointer({ keys: '[MouseRight]', target: row });
  await user.click(await screen.findByRole('menuitem', { name: /^Edit/ }));
}

describe('VariablesView — in-sidebar drill-down', () => {
  afterEach(() => cleanup());

  it('opens on the LIST view (seeded token visible, no back button)', async () => {
    await renderView();

    // The seeded token lists; the header reads "Variables".
    expect(screen.getByRole('button', { name: /^brand/ })).toBeTruthy();
    expect(screen.getByText('Variables')).toBeTruthy();
    // The list is the root view → no back button.
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
  });

  it('opening a variable slides to EDIT in-place (name populated, back button shown)', async () => {
    const { user } = await renderView();

    await openEditForBrand(user);

    // The edit view's name field carries the variable's stored name (the store
    // normalizes it to the leaf — `brand` for path `color.brand`); the header
    // gains a Back button (drilled in).
    const nameInput = (await screen.findByLabelText('Name')) as HTMLInputElement;
    expect(nameInput.value).toBe('brand');
    expect(await screen.findByRole('button', { name: 'Back' })).toBeTruthy();
  });

  it('Back returns to the list', async () => {
    const { user } = await renderView();

    await openEditForBrand(user);
    await screen.findByLabelText('Name');

    await user.click(screen.getByRole('button', { name: 'Back' }));

    // The list content reappears (the variable row), and the back button is gone.
    expect(await screen.findByRole('button', { name: /^brand/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
  });

  it('create flow: New variable → Type row → picker → Number/Spacing → Save persists', async () => {
    const { user, doc } = await renderView();

    await user.click(screen.getByRole('button', { name: /New variable/i }));

    // Edit view in create mode — the header reads "New variable".
    expect(await screen.findByText('New variable')).toBeTruthy();

    // Open the type picker via the Type row, then pick Number → Spacing.
    await user.click(screen.getByRole('button', { name: /^Type/ }));
    expect(await screen.findByText('Select type')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Spacing' }));

    // Back on the edit view with the spacing value input. Fill name + Save.
    const nameInput = (await screen.findByLabelText('Name')) as HTMLInputElement;
    await user.click(nameInput);
    await user.clear(nameInput);
    await user.keyboard('space.gap');

    await user.click(screen.getByRole('button', { name: 'Save' }));

    // Trophy-style: assert the store, not a spy.
    const stored = doc.variableStore.getVariable(activeSetId, 'space.gap');
    expect(stored?.type).toBe('spacing');

    // The view returned to the list (the new variable's group/row appears).
    expect(await screen.findByRole('button', { name: /^gap/ })).toBeTruthy();
  });

  it('✕ calls onClose; ⤢ calls onPopOut — both present on list AND drilled-in views', async () => {
    const { user, onClose, onPopOut } = await renderView();

    // List view: both buttons present.
    expect(screen.getByRole('button', { name: 'Close' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Open in manager' })).toBeTruthy();

    // Drill in — pop-out stays visible on the edit view too.
    await openEditForBrand(user);
    await screen.findByLabelText('Name');
    expect(screen.getByRole('button', { name: 'Open in manager' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Close' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Open in manager' }));
    expect(onPopOut).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
