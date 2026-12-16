/**
 * Token CRUD from the basic Tokens panel: create (including the lazy Global
 * Set), edit, duplicate, move between Sets, delete, and rename with reference
 * rewriting; all through the canonical Store commands, each as one labeled
 * undo entry.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import type userEvent from '@testing-library/user-event';
import { createNode } from '@repo/engine/nodes';
import type { WorkspaceDoc } from '@repo/workspace';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import {
  applyTokenToSelection,
  renderTokensPanel,
} from './_tokensPanelHarness';
import { getTestToken, setTestToken } from '../../_tokenTestUtils';

function seed(doc: WorkspaceDoc) {
  doc.tokenStore.addSet({ id: 'core', name: 'core', tokens: {} });
  doc.tokenStore.addSet({ id: 'semantic', name: 'semantic', tokens: {} });
  setTestToken(doc.tokenStore, 'core', 'color.brand', {
    name: 'color.brand',
    type: 'color',
    value: { type: 'color', source: '#ff0000ff' },
  });
  setTestToken(doc.tokenStore, 'core', 'color.alias', {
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

/**
 * Open the create editor (from "Add token", or from the empty state's
 * "Create first token" while there are none) and pick `type` in its grid.
 */
async function openCreate(
  user: ReturnType<typeof userEvent.setup>,
  type: string,
) {
  await user.click(
    screen.queryByRole('button', { name: 'Add token' }) ??
      screen.getByRole('button', { name: 'Create first token' }),
  );
  const dialog = await screen.findByRole('dialog', { name: 'New Token' });
  await user.click(within(dialog).getByRole('radio', { name: type }));
  return dialog;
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

describe('Tokens panel: Token CRUD', () => {
  afterEach(() => {
    cleanup();
    useSelectionStore.setState(useSelectionStore.getInitialState());
  });

  it('creates the first Token with a lazy Global Set as ONE undo entry', async () => {
    const { user, doc } = await renderTokensPanel();

    await openCreate(user, 'Color');
    await typeName(user, 'brand.primary');
    await user.click(screen.getByRole('button', { name: 'Create' }));

    await waitFor(() => expect(doc.tokenStore.getSets().size).toBe(1));
    const sets = [...doc.tokenStore.getSets().values()];
    expect(sets[0]?.name).toBe('Global');
    expect(
      getTestToken(doc.tokenStore, sets[0]!.id, 'brand.primary'),
    ).toBeDefined();
    expect(doc.undo.undoStackLength).toBe(1);

    await act(async () => doc.undo.undoAsync());
    expect(doc.tokenStore.getSets().size).toBe(0);

    await act(async () => doc.undo.redoAsync());
    expect(doc.tokenStore.getSetOrder()).toEqual([sets[0]!.id]);
  });

  it('rejects duplicates and applies the separate copy, rename, delete, and move commands', async () => {
    const { user, doc } = await renderTokensPanel({ setup: seed });
    const entries = (setId: string) =>
      [...(doc.tokenStore.getSet(setId)?.tokens.values() ?? [])].sort((a, b) =>
        a.path.localeCompare(b.path),
      );
    const core = structuredClone(entries('core'));
    const semantic = structuredClone(entries('semantic'));
    const restore = async () => {
      await act(async () => doc.undo.undoAsync());
      expect(entries('core')).toEqual(core);
      expect(entries('semantic')).toEqual(semantic);
    };

    await openCreate(user, 'Color');
    await typeName(user, 'color.brand');

    expect(await screen.findByText(/already exists/i)).toBeTruthy();
    expect(
      (screen.getByRole('button', { name: 'Create' }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(doc.tokenStore.getSet('core')?.tokens.size).toBe(2);
    const invalidCreate = screen.getByRole('dialog', { name: 'New Token' });
    await user.click(
      within(invalidCreate).getByRole('button', { name: 'Close token editor' }),
    );
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'New Token' })).toBeNull(),
    );

    doc.undo.stopCapturing();
    await openRowMenu(user, /^brand/);
    await user.click(
      await screen.findByRole('menuitem', { name: 'Duplicate' }),
    );

    await waitFor(() =>
      expect(
        doc.tokenStore.getTokenAtPath('core', 'color.brand-copy').kind,
      ).toBe('Found'),
    );
    await restore();

    doc.undo.stopCapturing();
    await openRowMenu(user, /^brand/);
    await user.click(await screen.findByRole('menuitem', { name: /^Edit/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit Token' });
    await typeName(user, 'color.primary');
    // Closing the editor commits its live draft.
    await user.click(
      within(dialog).getByRole('button', { name: 'Close token editor' }),
    );

    await waitFor(() => {
      const alias = getTestToken(doc.tokenStore, 'core', 'color.alias');
      expect(alias?.value).toMatchObject({ source: '{color.primary}' });
    });
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Edit Token' })).toBeNull(),
    );
    await restore();

    doc.undo.stopCapturing();
    await openRowMenu(user, /^alias/);
    await user.click(await screen.findByRole('menuitem', { name: /^Delete/ }));
    await user.click(await screen.findByRole('button', { name: 'Delete' }));

    await waitFor(() =>
      expect(doc.tokenStore.getTokenAtPath('core', 'color.alias').kind).toBe(
        'Missing',
      ),
    );
    await restore();

    doc.undo.stopCapturing();
    await openRowMenu(user, /^brand/);
    await user.click(
      await screen.findByRole('menuitem', { name: /Move to set/i }),
    );
    await user.click(await screen.findByRole('menuitem', { name: 'semantic' }));

    await waitFor(() => {
      expect(
        doc.tokenStore.getTokenAtPath('semantic', 'color.brand').kind,
      ).toBe('Found');
      expect(doc.tokenStore.getTokenAtPath('core', 'color.brand').kind).toBe(
        'Missing',
      );
    });
  });

  /**
   * The short flow the surface has to prove end to end: with a node selected,
   * clicking a Token pill in the panel binds it to that node's best-match
   * Property, writing both the source and the resolved value.
   */
  it('binds a Token to the canvas selection by modifier-clicking its pill', async () => {
    const { user, doc } = await renderTokensPanel({
      setup: (workspace) => {
        workspace.tokenStore.addSet({ id: 'core', name: 'core', tokens: {} });
        setTestToken(workspace.tokenStore, 'core', 'size.card', {
          name: 'size.card',
          type: 'sizing',
          value: { type: 'sizing', source: '102' },
        });
      },
    });

    const page = doc.getPages()[0]!;
    attachSceneGraph(page.sceneGraph);
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    });
    page.sceneGraph.addNode(rect);
    act(() => {
      useSelectionStore.getState().select({ kind: 'node', nodeId: rect.id });
    });

    await applyTokenToSelection(
      user,
      await screen.findByRole('button', { name: /^card/ }),
    );

    await waitFor(() => {
      const stored = page.sceneGraph.getNode(rect.id);
      expect(stored?.components.valueSources?.sources).toMatchObject({
        'transform:width': { source: '{size.card}' },
      });
      expect(stored?.components.transform.width).toBe(102);
    });
  });
});
