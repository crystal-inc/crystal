/**
 * Token CRUD from the basic Tokens panel: create (including the lazy Global
 * Set), edit, duplicate, move between Sets, delete, and rename with reference
 * rewriting — all through the canonical Store commands, each as one labeled
 * undo entry.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import type userEvent from '@testing-library/user-event';
import type { WorkspaceDoc } from '@repo/workspace';
import { renderTokensPanel } from './_tokensPanelHarness';
import { getTestVariable, setTestVariable } from '../../_variableTestUtils';

function seed(doc: WorkspaceDoc) {
  doc.variableStore.addSet({ id: 'core', name: 'core', variables: {} });
  doc.variableStore.addSet({ id: 'semantic', name: 'semantic', variables: {} });
  setTestVariable(doc.variableStore, 'core', 'color.brand', {
    name: 'color.brand',
    type: 'color',
    value: { type: 'color', source: '#ff0000ff' },
  });
  setTestVariable(doc.variableStore, 'core', 'color.alias', {
    name: 'color.alias',
    type: 'color',
    value: { type: 'color', source: '{color.brand}' },
  });
}

async function openRowMenu(
  user: ReturnType<typeof userEvent.setup>,
  rowName: RegExp,
) {
  const row = await screen.findByRole('button', { name: rowName });
  await user.pointer({ keys: '[MouseRight]', target: row });
}

async function typeName(
  user: ReturnType<typeof userEvent.setup>,
  value: string,
) {
  const nameInput = screen.getByLabelText('Name') as HTMLInputElement;
  await user.click(nameInput);
  await user.clear(nameInput);
  await user.keyboard(value);
}

describe('Tokens panel — Token CRUD', () => {
  afterEach(() => cleanup());

  it('creates the first Token with a lazy Global Set as ONE undo entry', async () => {
    const { user, doc } = await renderTokensPanel();

    await user.click(screen.getByRole('button', { name: /New token/i }));
    await screen.findByRole('dialog');
    await typeName(user, 'brand.primary');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(doc.variableStore.getSets().size).toBe(1));
    const sets = [...doc.variableStore.getSets().values()];
    expect(sets[0]?.name).toBe('Global');
    expect(getTestVariable(doc.variableStore, sets[0]!.id, 'brand.primary')).toBeDefined();
    expect(doc.undo.undoStackLength).toBe(1);

    await act(async () => doc.undo.undoAsync());
    expect(doc.variableStore.getSets().size).toBe(0);

    await act(async () => doc.undo.redoAsync());
    expect(doc.variableStore.getSetOrder()).toEqual([sets[0]!.id]);
  });

  it('rejects a duplicate path before mutating', async () => {
    const { user, doc } = await renderTokensPanel({ setup: seed });

    await user.click(screen.getByRole('button', { name: /New token/i }));
    await screen.findByRole('dialog');
    await typeName(user, 'color.brand');

    expect(await screen.findByText(/already exists/i)).toBeTruthy();
    expect(
      (screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(doc.variableStore.getSet('core')?.variables.size).toBe(2);
  });

  it('duplicates a Token beside itself', async () => {
    const { user, doc } = await renderTokensPanel({ setup: seed });

    await openRowMenu(user, /^brand/);
    await user.click(await screen.findByRole('menuitem', { name: 'Duplicate' }));

    await waitFor(() =>
      expect(
        doc.variableStore.getVariableAtPath('core', 'color.brand-copy').kind,
      ).toBe('Found'),
    );
  });

  it('moves a Token to another Set at the same path', async () => {
    const { user, doc } = await renderTokensPanel({ setup: seed });

    await openRowMenu(user, /^brand/);
    await user.click(await screen.findByRole('menuitem', { name: /Move to set/i }));
    await user.click(await screen.findByRole('menuitem', { name: 'semantic' }));

    await waitFor(() => {
      expect(doc.variableStore.getVariableAtPath('semantic', 'color.brand').kind).toBe(
        'Found',
      );
      expect(doc.variableStore.getVariableAtPath('core', 'color.brand').kind).toBe(
        'Missing',
      );
    });
  });

  it('renames a Token and rewrites every reference to it', async () => {
    const { user, doc } = await renderTokensPanel({ setup: seed });

    await openRowMenu(user, /^brand/);
    await user.click(await screen.findByRole('menuitem', { name: /^Edit/ }));
    await screen.findByRole('dialog');
    await typeName(user, 'color.primary');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      const alias = getTestVariable(doc.variableStore, 'core', 'color.alias');
      expect(alias?.value).toMatchObject({ source: '{color.primary}' });
    });
  });

  it('deletes a Token through the confirmed destructive action', async () => {
    const { user, doc } = await renderTokensPanel({ setup: seed });

    await openRowMenu(user, /^alias/);
    await user.click(await screen.findByRole('menuitem', { name: /Delete/ }));
    await user.click(await screen.findByRole('button', { name: 'Delete' }));

    await waitFor(() =>
      expect(doc.variableStore.getVariableAtPath('core', 'color.alias').kind).toBe(
        'Missing',
      ),
    );
  });
});
