/**
 * The Tokens panel — "List" (spec §4): the header rows (List | Table, Theme
 * rows, search + Set filter + Token) over the effective list of pills, and the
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
import { renderTokensPanel } from './_tokensPanelHarness';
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

describe('Tokens panel — List', () => {
  it('has the header rows and no Tools pill or Sets region', async () => {
    await renderTokensPanel({ setup: seed });
    // List | Table is its own first row; the List is what is showing.
    const viewSwitch = within(screen.getByRole('group', { name: 'View' }));
    expect(
      viewSwitch.getByRole('button', { name: 'List' }).getAttribute('aria-pressed'),
    ).toBe('true');
    expect(
      viewSwitch.getByRole('button', { name: 'Table' }).getAttribute('aria-pressed'),
    ).toBe('false');
    expect(screen.getByRole('button', { name: 'Add token' })).toBeTruthy();
    const search = screen.getByRole('searchbox', { name: 'Search tokens' });
    expect(search.getAttribute('placeholder')).toBe('Search tokens');
    expect(
      screen.getByRole('combobox', { name: 'Set filter' }).textContent,
    ).toContain('All sets');
    expect(screen.queryByRole('button', { name: 'Tools' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add token set' })).toBeNull();
  });

  it('lists applicable tokens across Sets and hides reference-only ones by default', async () => {
    await renderTokensPanel({ setup: seed });
    const list = screen.getByRole('region', { name: 'Tokens' });
    expect(within(list).getByRole('button', { name: /^primary/ })).toBeTruthy();
    expect(within(list).getByRole('button', { name: /^md/ })).toBeTruthy();
    expect(within(list).queryByRole('button', { name: /^blue/ })).toBeNull();
  });

  it('narrows to one Set with the filter, dimming a reference-only Set', async () => {
    const { user } = await renderTokensPanel({ setup: seed });
    await user.click(screen.getByRole('combobox', { name: 'Set filter' }));
    await user.click(
      await screen.findByRole('option', { name: 'Base · reference' }),
    );
    const blue = within(
      screen.getByRole('region', { name: 'Tokens' }),
    ).getByRole('button', { name: /^blue/ });
    // Inert rather than disabled (it still opens the editor), so it is described.
    expect(description(blue)).toContain('is reference-only');
    expect(screen.queryByRole('button', { name: /^md/ })).toBeNull();
  });

  it('marks reference-only and disabled Sets in the Set filter', async () => {
    const { user } = await renderTokensPanel({
      setup: (doc) => {
        seed(doc);
        addTestSet(doc.tokenStore, { id: 'old', name: 'Old', tokens: {} });
        doc.tokenStore.setTokenSetStatus('old', 'disabled');
      },
    });
    await user.click(screen.getByRole('combobox', { name: 'Set filter' }));
    expect(await screen.findByRole('option', { name: 'Core' })).toBeTruthy();
    expect(screen.getByRole('option', { name: 'Base · reference' })).toBeTruthy();
    expect(screen.getByRole('option', { name: 'Old · disabled' })).toBeTruthy();
  });

  it('offers "Set up themes" when there are Tokens but no Themes, opening the Table on a new theme group', async () => {
    const { user } = await renderTokensPanel({ setup: seed });
    await user.click(screen.getByRole('button', { name: 'Set up themes' }));
    expect(screen.getByRole('region', { name: 'Token table' })).toBeTruthy();
    const field = await screen.findByLabelText('New theme group name');
    await waitFor(() => expect(document.activeElement).toBe(field));
  });

  it('shows the empty state and the View switch with no Tokens — no other header row', async () => {
    await renderTokensPanel();
    const viewSwitch = within(screen.getByRole('group', { name: 'View' }));
    expect(
      viewSwitch.getByRole('button', { name: 'List' }).getAttribute('aria-pressed'),
    ).toBe('true');
    expect(
      screen.getByRole('button', { name: 'Create first token' }),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add token' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Set up themes' })).toBeNull();
    expect(screen.queryByRole('searchbox', { name: 'Search tokens' })).toBeNull();
  });

  it('with no Tokens, reaches the Table to found a Set and comes back to the List', async () => {
    const { user, doc } = await renderTokensPanel();
    await user.click(
      within(screen.getByRole('group', { name: 'View' })).getByRole('button', {
        name: 'Table',
      }),
    );
    const sets = within(screen.getByRole('region', { name: 'Token sets' }));
    await user.click(sets.getByRole('button', { name: 'Add token set' }));
    await user.type(await sets.findByLabelText('New Token Set name'), 'Brand');
    await user.keyboard('{Enter}');
    await waitFor(() =>
      expect(
        [...doc.tokenStore.getSets().values()].map((set) => set.name),
      ).toContain('Brand'),
    );

    await user.click(
      within(screen.getByRole('group', { name: 'View' })).getByRole('button', {
        name: 'List',
      }),
    );
    // The Set holds no Token, so the List is still empty — and the way back to
    // the Table is still there.
    expect(
      screen.getByRole('button', { name: 'Create first token' }),
    ).toBeTruthy();
    expect(
      within(screen.getByRole('group', { name: 'View' }))
        .getByRole('button', { name: 'Table' })
        .getAttribute('aria-pressed'),
    ).toBe('false');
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

  it('applies on click and never unbinds on a second click; ✕ unbinds', async () => {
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
    await user.click(pill());
    await waitFor(() => expect(description(pill())).toContain('Applied'));
    const undoDepth = doc.undo.undoStackLength;
    await user.click(pill());
    expect(description(pill())).toContain('Applied');
    // A second click on an applied pill writes nothing at all.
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
      expect(getTestToken(doc.tokenStore, 'core', 'space.medium')).toBeDefined(),
    );
    const reopened = screen.getByRole('dialog', { name: 'Edit Token' });
    expect(within(reopened).queryByRole('alert')).toBeNull();
    expect(
      (within(reopened).getByLabelText('Name') as HTMLInputElement).value,
    ).toBe('space.medium');
  });

  it('closing the panel with an edit open keeps the valid edit', async () => {
    const { user, doc, unmount } = await renderTokensPanel({ setup: seed });
    await user.click(screen.getByRole('button', { name: /^md/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit Token' });
    const value = within(dialog).getByLabelText('Value');
    await user.clear(value);
    await user.type(value, '24');

    unmount();
    await waitFor(() =>
      expect(getTestToken(doc.tokenStore, 'core', 'space.md')?.value).toEqual({
        type: 'spacing',
        source: '24',
      }),
    );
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
      screen.getByText(
        'No tokens apply under the active themes — pick a set to see them',
      ),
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
