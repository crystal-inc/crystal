/**
 * The Tokens panel ("List" (spec §4)): the header rows (List | Table, Theme
 * rows, Set segments, search + Token) over the effective list of pills, and the
 * one anchored editor they open.
 *
 * Trophy-style: a real `WorkspaceDoc`, driven the way a user drives it,
 * asserting the Token store, the bindings and the undo stack.
 */
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import type { WorkspaceDoc } from '@repo/workspace';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { useActiveTokenSetStore } from '@/features/editor/core/stores/activeTokenSet';
import { useTokensPanelViewStore } from '@/features/editor/core/stores/tokensPanelView';
import {
  applyTokenToSelection,
  renderTokensPanel,
} from './_tokensPanelHarness';
import { addTestSet, getTestToken } from '../../_tokenTestUtils';

function seed(doc: WorkspaceDoc) {
  addTestSet(doc.tokenStore, {
    id: 'core',
    name: 'Core',
    tokens: {
      'brand.primary': {
        name: 'brand.primary',
        type: 'color',
        value: { type: 'color', source: '#3b5bfdff' },
      },
      'space.md': {
        name: 'space.md',
        type: 'spacing',
        value: { type: 'spacing', source: '16' },
      },
    },
  });
  addTestSet(doc.tokenStore, {
    id: 'base',
    name: 'Base',
    tokens: {
      'palette.blue': {
        name: 'palette.blue',
        type: 'color',
        value: { type: 'color', source: '#0000ffff' },
      },
    },
  });
  doc.tokenStore.setTokenSetStatus('base', 'reference-only');
}

/** The text a pill's aria-describedby points at, or '' when it has none. */
function description(element: HTMLElement): string {
  const id = element.getAttribute('aria-describedby');
  return id === null ? '' : (document.getElementById(id)?.textContent ?? '');
}

afterEach(() => {
  cleanup();
  useActiveTokenSetStore.setState(useActiveTokenSetStore.getInitialState());
  useSelectionStore.setState(useSelectionStore.getInitialState());
  useTokensPanelViewStore.setState(useTokensPanelViewStore.getInitialState());
});

describe('Tokens panel: List', () => {
  it('opens direct theme creation when there are tokens but no themes', async () => {
    const { user } = await renderTokensPanel({ setup: seed });
    // List | Table is its own first row; the List is what is showing.
    const viewSwitch = within(screen.getByRole('group', { name: 'View' }));
    expect(
      viewSwitch
        .getByRole('button', { name: 'List' })
        .getAttribute('aria-pressed'),
    ).toBe('true');
    expect(
      viewSwitch
        .getByRole('button', { name: 'Table' })
        .getAttribute('aria-pressed'),
    ).toBe('false');
    expect(screen.getByRole('button', { name: 'Add token' })).toBeTruthy();
    const search = screen.getByRole('searchbox', { name: 'Search tokens' });
    expect(search.getAttribute('placeholder')).toBe('Search tokens');
    expect(screen.queryByRole('group', { name: 'Set filter' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Manage' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Tools' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add token set' })).toBeNull();

    const list = screen.getByRole('region', { name: 'Tokens' });
    expect(within(list).getByRole('button', { name: /^primary/ })).toBeTruthy();
    expect(within(list).getByRole('button', { name: /^md/ })).toBeTruthy();
    expect(within(list).queryByRole('button', { name: /^blue/ })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Add theme' }));
    expect(screen.getByRole('region', { name: 'Manage' })).toBeTruthy();
    const field = await screen.findByLabelText('New theme name');
    await waitFor(() => expect(document.activeElement).toBe(field));
  });

  it.each(['no Sets', 'only empty Sets'])(
    'shows the empty state without a View switch with %s',
    async (sets) => {
      await renderTokensPanel({
        setup: (doc) => {
          if (sets === 'only empty Sets') {
            doc.tokenStore.addSet({ id: 'core', name: 'Core', tokens: {} });
          }
        },
      });
      expect(screen.queryByRole('group', { name: 'View' })).toBeNull();
      expect(
        screen.getByRole('button', { name: 'Create first token' }),
      ).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Add token' })).toBeNull();
      expect(
        screen.queryByRole('button', { name: 'Set up themes' }),
      ).toBeNull();
      expect(
        screen.queryByRole('searchbox', { name: 'Search tokens' }),
      ).toBeNull();
    },
  );

  it('shows the View switch after creating the first Token and hides it when that Token is undone', async () => {
    const { user, doc } = await renderTokensPanel();
    expect(screen.queryByRole('group', { name: 'View' })).toBeNull();
    await user.click(
      screen.getByRole('button', { name: 'Create first token' }),
    );
    const dialog = await screen.findByRole('dialog', { name: 'New Token' });
    await user.click(within(dialog).getByRole('radio', { name: 'Color' }));
    await user.type(within(dialog).getByLabelText('Name'), 'brand.primary');
    await user.click(within(dialog).getByRole('button', { name: 'Create' }));
    expect(await screen.findByRole('group', { name: 'View' })).toBeTruthy();
    await user.click(
      within(screen.getByRole('group', { name: 'View' })).getByRole('button', {
        name: 'Table',
      }),
    );
    expect(screen.getByRole('region', { name: 'Token table' })).toBeTruthy();
    await act(async () => doc.undo.undoAsync());
    expect(doc.tokenStore.getSets().size).toBe(0);
    expect(screen.queryByRole('group', { name: 'View' })).toBeNull();
  });

  it('searches across Sections', async () => {
    const { user } = await renderTokensPanel({ setup: seed });
    await user.type(
      screen.getByRole('searchbox', { name: 'Search tokens' }),
      'md',
    );
    expect(screen.queryByRole('button', { name: 'Color' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Spacing' })).toBeTruthy();
  });

  it('edits with a selection without changing it and applies only on modifier click', async () => {
    const { user, doc } = await renderTokensPanel({ setup: seed });
    const page = doc.getPages()[0]!;
    attachSceneGraph(page.sceneGraph);
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    page.sceneGraph.addNode(rect);
    act(() =>
      useSelectionStore.getState().select({ kind: 'node', nodeId: rect.id }),
    );

    const pill = () => screen.getByRole('button', { name: /^primary/ });
    const beforeEdit = doc.undo.undoStackLength;
    await user.click(pill());
    const dialog = await screen.findByRole('dialog', { name: 'Edit Token' });
    expect(description(pill())).not.toContain('Applied');
    expect(doc.undo.undoStackLength).toBe(beforeEdit);
    await user.click(
      within(dialog).getByRole('button', { name: 'Close token editor' }),
    );

    await applyTokenToSelection(user, pill());
    await waitFor(() => expect(description(pill())).toContain('Applied'));
    const undoDepth = doc.undo.undoStackLength;
    await applyTokenToSelection(user, pill());
    expect(description(pill())).toContain('Applied');
    expect(screen.queryByRole('dialog', { name: 'Edit Token' })).toBeNull();
    expect(doc.undo.undoStackLength).toBe(undoDepth);
    await user.click(
      screen.getByRole('button', { name: 'Unbind brand.primary' }),
    );
    await waitFor(() => expect(description(pill())).not.toContain('Applied'));
  });

  it('opens the editor from a pill when nothing is selected and edits live', async () => {
    const { user, doc } = await renderTokensPanel({ setup: seed });
    await user.click(screen.getByRole('button', { name: /^md/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit Token' });
    const value = within(dialog).getByLabelText('Value');
    await user.clear(value);
    await user.type(value, '20');
    await user.click(
      within(dialog).getByRole('button', { name: 'Close token editor' }),
    );
    await waitFor(() =>
      expect(getTestToken(doc.tokenStore, 'core', 'space.md')?.value).toEqual({
        type: 'spacing',
        source: '20',
      }),
    );
  });

  it('opening another pill commits the first edit', async () => {
    const { user, doc } = await renderTokensPanel({ setup: seed });
    await user.click(screen.getByRole('button', { name: /^md/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit Token' });
    const value = within(dialog).getByLabelText('Value');
    await user.clear(value);
    await user.type(value, '20');

    await user.click(screen.getByRole('button', { name: /^primary/ }));
    await waitFor(() =>
      expect(
        (
          within(
            screen.getByRole('dialog', { name: 'Edit Token' }),
          ).getByLabelText('Name') as HTMLInputElement
        ).value,
      ).toBe('brand.primary'),
    );
    expect(getTestToken(doc.tokenStore, 'core', 'space.md')?.value).toEqual({
      type: 'spacing',
      source: '20',
    });
  });

  it('re-opening the pill being renamed commits the rename and opens it at its new path', async () => {
    const { user, doc } = await renderTokensPanel({ setup: seed });
    await user.click(screen.getByRole('button', { name: /^md/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit Token' });
    const name = within(dialog).getByLabelText('Name');
    await user.clear(name);
    await user.type(name, 'space.medium');

    await user.click(screen.getByRole('button', { name: /^medium/ }));
    await waitFor(() =>
      expect(
        getTestToken(doc.tokenStore, 'core', 'space.medium'),
      ).toBeDefined(),
    );
    const reopened = screen.getByRole('dialog', { name: 'Edit Token' });
    expect(within(reopened).queryByRole('alert')).toBeNull();
    expect(
      (within(reopened).getByLabelText('Name') as HTMLInputElement).value,
    ).toBe('space.medium');
  });

  it('closing the panel with an edit open keeps the valid edit', async () => {
    const { user, doc, rerender } = await renderTokensPanel({ setup: seed });
    await user.click(screen.getByRole('button', { name: /^md/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit Token' });
    const value = within(dialog).getByLabelText('Value');
    await user.clear(value);
    await user.type(value, '24');

    const undoBefore = doc.undo.undoStackLength;
    // Close only the panel: the captured workspace/view stays mounted.
    rerender(<div />);
    await waitFor(() =>
      expect(getTestToken(doc.tokenStore, 'core', 'space.md')?.value).toEqual({
        type: 'spacing',
        source: '24',
      }),
    );
    expect(doc.undo.undoStackLength - undoBefore).toBe(1);
    await act(async () => doc.undo.undoAsync());
    expect(getTestToken(doc.tokenStore, 'core', 'space.md')?.value).toEqual({
      type: 'spacing',
      source: '16',
    });
  });

  it('discards an invalid edit when another pill is opened', async () => {
    const { user, doc } = await renderTokensPanel({ setup: seed });
    await user.click(screen.getByRole('button', { name: /^md/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit Token' });
    await user.clear(within(dialog).getByLabelText('Name'));

    await user.click(screen.getByRole('button', { name: /^primary/ }));
    await waitFor(() =>
      expect(
        (
          within(
            screen.getByRole('dialog', { name: 'Edit Token' }),
          ).getByLabelText('Name') as HTMLInputElement
        ).value,
      ).toBe('brand.primary'),
    );
    expect(getTestToken(doc.tokenStore, 'core', 'space.md')).toBeDefined();
  });

  it('says so when Tokens exist but none apply under the active Themes', async () => {
    await renderTokensPanel({
      setup: (doc) => {
        seed(doc);
        doc.tokenStore.setTokenSetStatus('core', 'disabled');
      },
    });
    expect(
      screen.getByText('No tokens apply. Switch theme or open Manage'),
    ).toBeTruthy();
  });

  it('reopens a fresh editor when the same Token is edited again at its remotely moved path', async () => {
    const { user, doc } = await renderTokensPanel({ setup: seed });
    await user.click(screen.getByRole('button', { name: /^md/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit Token' });
    await user.type(within(dialog).getByLabelText('Description'), 'stale');

    const tokenId = getTestToken(doc.tokenStore, 'core', 'space.md')?.id;
    if (!tokenId) throw new Error('Seeded Token is missing its ID');
    act(() => {
      const moved = doc.tokenStore.moveToken({
        tokenId,
        expectedSource: { setId: 'core', path: 'space.md' },
        destination: { setId: 'core', path: 'space.renamed' },
      });
      expect(moved.ok).toBe(true);
    });

    await user.click(screen.getByRole('button', { name: /^renamed/ }));
    const reopened = await screen.findByRole('dialog', { name: 'Edit Token' });
    expect(
      (within(reopened).getByLabelText('Name') as HTMLInputElement).value,
    ).toBe('space.renamed');
    expect(
      (within(reopened).getByLabelText('Description') as HTMLInputElement)
        .value,
    ).toBe('');
  });

  it('creates from "Add token" into the default Set', async () => {
    const { user, doc } = await renderTokensPanel({ setup: seed });
    await user.click(screen.getByRole('button', { name: 'Add token' }));
    const dialog = await screen.findByRole('dialog', { name: 'New Token' });
    await user.click(within(dialog).getByRole('radio', { name: 'Spacing' }));
    await user.type(within(dialog).getByLabelText('Name'), 'space.lg');
    await user.type(within(dialog).getByLabelText('Value'), '24');
    await user.click(within(dialog).getByRole('button', { name: 'Create' }));
    await waitFor(() =>
      expect(getTestToken(doc.tokenStore, 'core', 'space.lg')).toBeDefined(),
    );
  });
});
