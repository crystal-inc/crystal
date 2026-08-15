/**
 * Integration test for `VariablesView` — the in-sidebar variables card. The
 * card lists the active set's tokens; creating/editing a variable opens the
 * shared `EditVariableModal` as a popup BESIDE the panel (a portaled
 * `role="dialog"`), NOT an in-card drill-down.
 *
 * Trophy-style: a real `WorkspaceDoc` via `renderWithDoc`, driven the way a user
 * would, asserting on the variable store rather than callback spies. The
 * dialog's own chips/name/save flow mirrors `EditVariableModal.create.dom.test.tsx`.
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
 * The active set the view picks is the FIRST set in the store. Fresh documents
 * intentionally have no Sets, so this fixture creates one explicitly.
 */
let activeSetId = '';

function seedSet(doc: WorkspaceDoc) {
  activeSetId = 'variables-view-set';
  doc.variableStore.addSet({ id: activeSetId, name: 'Tokens', variables: {} });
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
 * Open the EDIT popup for the seeded `brand` token. `VariableList` surfaces
 * edit through the row's right-click context menu "Edit…" item (a left-click
 * applies the variable to the current canvas selection, not opens edit).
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

async function typeName(user: ReturnType<typeof userEvent.setup>, name: string) {
  const nameInput = screen.getByLabelText('Name') as HTMLInputElement;
  await user.click(nameInput);
  await user.clear(nameInput);
  await user.keyboard(name);
}

describe('VariablesView — in-sidebar card + beside-panel edit popup', () => {
  afterEach(() => cleanup());

  it('opens on the list (seeded token visible, header reads "Variables", no Back button)', async () => {
    await renderView();

    expect(screen.getByRole('button', { name: /^brand/ })).toBeTruthy();
    expect(screen.getByText('Variables')).toBeTruthy();
    // There is no in-card drill-down anymore → never a Back button.
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
  });

  it('"New variable" opens the EditVariableModal popup (portaled dialog titled "New Variable")', async () => {
    const { user } = await renderView();

    await user.click(screen.getByRole('button', { name: /New variable/i }));

    const dialog = await screen.findByRole('dialog');
    expect(dialog).toBeTruthy();
    // The popup is the create form, not an in-card screen.
    expect(await screen.findByText('New Variable')).toBeTruthy();
  });

  it('create flow: New variable → Number/Spacing chips → name → Save persists, then closes', async () => {
    const { user, doc } = await renderView();

    await user.click(screen.getByRole('button', { name: /New variable/i }));
    await screen.findByRole('dialog');

    // Pick the type via the dialog's inline chips (general → specialize).
    await user.click(screen.getByRole('button', { name: 'Number' }));
    await user.click(screen.getByRole('button', { name: 'Spacing' }));
    await typeName(user, 'space.gap');

    await user.click(screen.getByRole('button', { name: 'Save' }));

    // Trophy-style: assert the store, not a spy.
    const stored = getTestVariable(doc.variableStore, activeSetId, 'space.gap');
    expect(stored?.type).toBe('spacing');

    // The dialog closed on save and the new row lists in the card.
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(await screen.findByRole('button', { name: /^gap/ })).toBeTruthy();
  });

  it('edit flow: right-click a row → Edit… → the popup opens populated with the variable name', async () => {
    const { user } = await renderView();

    await openEditForBrand(user);

    const dialog = await screen.findByRole('dialog');
    expect(dialog).toBeTruthy();
    // Edit mode → titled "Edit Variable", name populated (store normalizes to
    // the leaf — `brand` for path `color.brand`).
    expect(await screen.findByText('Edit Variable')).toBeTruthy();
    const nameInput = (await screen.findByLabelText('Name')) as HTMLInputElement;
    expect(nameInput.value).toBe('color.brand');
  });

  it('remounts a stale draft when the same variable is edited again at its remotely moved path', async () => {
    const { user, doc } = await renderView();
    await openEditForBrand(user);
    await user.type(screen.getByLabelText('Description'), 'stale local draft');

    const variableId = getTestVariable(doc.variableStore, activeSetId, 'color.brand')?.id;
    if (!variableId) throw new Error('Seeded variable is missing its ID');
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

  it('creates the first Token with a lazy Global Set from an empty document', async () => {
    const { user, doc } = await renderWithDoc(
      <VariablesView onClose={vi.fn()} onPopOut={vi.fn()} />,
    );

    const btn = screen.getByRole('button', { name: /New variable/i }) as HTMLButtonElement;
    expect(btn.disabled).toBe(false);
    await user.click(btn);
    await screen.findByRole('dialog');
    await typeName(user, 'brand.primary');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    const sets = [...doc.variableStore.getSets().values()];
    expect(sets).toHaveLength(1);
    expect(sets[0]?.name).toBe('Global');
    expect(getTestVariable(doc.variableStore, sets[0]!.id, 'brand.primary')).toBeDefined();
    expect(doc.undo.undoStackLength).toBe(1);

    await act(async () => doc.undo.undoAsync());
    expect(doc.variableStore.getSets().size).toBe(0);
    expect(screen.getByText('No variable sets')).toBeTruthy();

    await act(async () => doc.undo.redoAsync());
    expect(doc.variableStore.getSetOrder()).toEqual([sets[0]!.id]);
    expect(await screen.findByRole('button', { name: /^primary/ })).toBeTruthy();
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
