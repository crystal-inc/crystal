import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceActionRunner, type WorkspaceDoc } from '@repo/workspace';
import { useTokensPanelViewStore } from '@/features/editor/core/stores/tokensPanelView';
import { useActiveTokenSetStore } from '@/features/editor/core/stores/activeTokenSet';
import { renderTokensPanel } from '../_tokensPanelHarness';
import { addTestSet } from '../../../_tokenTestUtils';

function seed(doc: WorkspaceDoc) {
  addTestSet(doc.tokenStore, {
    id: 'core',
    name: 'Core',
    tokens: {
      'spacing.md': {
        name: 'spacing.md',
        type: 'spacing',
        value: { type: 'spacing', source: '16' },
      },
    },
  });
}

afterEach(() => {
  cleanup();
  useTokensPanelViewStore.setState(useTokensPanelViewStore.getInitialState());
  useActiveTokenSetStore.setState(useActiveTokenSetStore.getInitialState());
});

describe('Theme UX', () => {
  it('offers theme creation in an empty document', async () => {
    const { user, doc } = await renderTokensPanel();
    await user.click(screen.getByRole('button', { name: 'Add theme' }));
    await user.type(
      screen.getByRole('textbox', { name: 'New theme name' }),
      'Empty',
    );
    await user.click(screen.getByRole('button', { name: 'Create theme' }));
    await waitFor(() =>
      expect([...doc.tokenStore.getTokenThemes().values()][0]?.name).toBe(
        'Empty',
      ),
    );
  });

  it.each(['Reference only', 'Off'])(
    'creates a theme with only %s sets',
    async (status) => {
      const { user, doc } = await renderTokensPanel({ setup: seed });
      await user.click(screen.getByRole('button', { name: 'Add theme' }));
      await user.type(
        screen.getByRole('textbox', { name: 'New theme name' }),
        'Draft',
      );
      await user.click(
        within(
          screen.getByRole('group', { name: 'Core membership' }),
        ).getByRole('button', { name: status }),
      );
      await user.click(screen.getByRole('button', { name: 'Create theme' }));
      await waitFor(() => expect(doc.tokenStore.getTokenThemes().size).toBe(1));
      expect([...doc.tokenStore.getTokenThemes().values()][0]?.sets).toEqual([
        {
          setId: 'core',
          status: status === 'Off' ? 'disabled' : 'reference-only',
        },
      ]);
    },
  );

  it('waits for a pending rename and keeps a failed draft when navigating back', async () => {
    const { user } = await renderTokensPanel({ setup: seed });
    await user.click(screen.getByRole('button', { name: 'Add theme' }));
    await user.type(
      screen.getByRole('textbox', { name: 'New theme name' }),
      'Light',
    );
    await user.click(screen.getByRole('button', { name: 'Create theme' }));
    await screen.findByRole('button', { name: 'Rename theme Light' });
    let rejectRename: (() => void) | undefined;
    vi.spyOn(WorkspaceActionRunner.prototype, 'run').mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          rejectRename = () =>
            resolve({
              ok: false,
              error: {
                code: 'WorkspaceActionFailed',
                message: 'Persistence failed',
                cause: new Error('Persistence failed'),
                rolledBack: true,
              },
            });
        }),
    );
    await user.click(
      screen.getByRole('button', { name: 'Rename theme Light' }),
    );
    const field = screen.getByRole('textbox', { name: 'Theme name' });
    await user.clear(field);
    await user.type(field, 'Day');
    await user.click(screen.getByRole('button', { name: 'Back to Manage' }));
    expect(screen.getByRole('textbox', { name: 'Theme name' })).toBe(field);
    await act(async () => rejectRename?.());
    expect(await screen.findByText('Could not rename the theme')).toBeTruthy();
    expect(field.getAttribute('value')).toBe('Day');
    await user.click(screen.getByRole('button', { name: 'Back to Manage' }));
    expect(screen.getByRole('textbox', { name: 'Theme name' })).toBe(field);
  });

  it.each(['List', 'Table'])(
    'keeps search visible above %s tokens and shares the filter across views',
    async (view) => {
      const { user } = await renderTokensPanel({ setup: seed });
      if (view === 'Table')
        await user.click(screen.getByRole('button', { name: 'Table' }));
      expect(
        within(screen.getByRole('group', { name: 'Token tools' })).queryByRole(
          'button',
          { name: 'Search tokens' },
        ),
      ).toBeNull();
      expect(
        screen.queryByRole('button', { name: 'Close token search' }),
      ).toBeNull();
      const field = screen.getByRole('searchbox', { name: 'Search tokens' });
      await user.click(screen.getByRole('button', { name: 'Search tokens' }));
      expect(document.activeElement).toBe(field);
      await user.type(field, 'nonexistent');
      expect(screen.getByText('No tokens match “nonexistent”')).toBeTruthy();
      await user.click(
        screen.getByRole('button', {
          name: view === 'List' ? 'Table' : 'List',
        }),
      );
      expect(screen.getByRole('searchbox', { name: 'Search tokens' })).toBe(
        field,
      );
      expect(field.getAttribute('value')).toBe('nonexistent');
      expect(screen.getByText('No tokens match “nonexistent”')).toBeTruthy();
      await user.clear(field);
      expect(screen.queryByText('No tokens match “nonexistent”')).toBeNull();
      expect(screen.getByRole('searchbox', { name: 'Search tokens' })).toBe(
        field,
      );
    },
  );

  it('keeps Manage with import and export in the top tools row', async () => {
    const { user } = await renderTokensPanel({ setup: seed });
    const tools = within(screen.getByRole('group', { name: 'Token tools' }));
    expect(tools.getByRole('button', { name: 'Import tokens' })).toBeTruthy();
    expect(tools.getByRole('button', { name: 'Export tokens' })).toBeTruthy();
    await user.click(tools.getByRole('button', { name: 'Manage' }));
    expect(screen.getByRole('heading', { name: 'Manage' })).toBeTruthy();
  });

  it('creates a first theme without creating or naming a group first, in one Undo step', async () => {
    const { user, doc } = await renderTokensPanel({ setup: seed });
    const before = doc.undo.undoStackLength;
    await user.click(screen.getByRole('button', { name: 'Add theme' }));
    expect(doc.tokenStore.getTokenThemeGroups().size).toBe(0);
    expect(
      screen.getByRole('combobox', { name: 'Group' }).textContent,
    ).toContain('No group');
    await user.type(
      screen.getByRole('textbox', { name: 'New theme name' }),
      'Light',
    );
    await user.click(screen.getByRole('button', { name: 'Create theme' }));
    await waitFor(() => expect(doc.tokenStore.getTokenThemes().size).toBe(1));
    expect(doc.undo.undoStackLength).toBe(before + 1);
    await user.click(screen.getByRole('button', { name: 'Back to Manage' }));
    const themes = within(screen.getByRole('region', { name: 'Token themes' }));
    expect(themes.getByRole('button', { name: 'Light' })).toBeTruthy();
    const storedGroup = [...doc.tokenStore.getTokenThemeGroups().values()][0]!;
    expect(themes.queryByRole('button', { name: storedGroup.name })).toBeNull();
    await act(async () => doc.undo.undoAsync());
    expect(doc.tokenStore.getTokenThemes().size).toBe(0);
    expect(doc.tokenStore.getTokenThemeGroups().size).toBe(0);
  });

  it('keeps groups optional but allows choosing an existing group', async () => {
    const { user, doc } = await renderTokensPanel({
      setup: (doc) => {
        seed(doc);
        doc.tokenStore.addTokenThemeGroup({
          id: 'appearance',
          name: 'Appearance',
          themeIds: [],
        });
      },
    });
    await user.click(screen.getByRole('button', { name: 'Add theme' }));
    await user.click(screen.getByRole('combobox', { name: 'Group' }));
    await user.click(screen.getByRole('option', { name: 'Appearance' }));
    await user.type(
      screen.getByRole('textbox', { name: 'New theme name' }),
      'Dark',
    );
    await user.click(screen.getByRole('button', { name: 'Create theme' }));
    await waitFor(() =>
      expect([...doc.tokenStore.getTokenThemes().values()][0]?.groupId).toBe(
        'appearance',
      ),
    );
    expect(doc.tokenStore.getTokenThemeGroups().size).toBe(1);
  });

  it('lets management create a theme directly and cancellation writes nothing', async () => {
    const { user, doc } = await renderTokensPanel({ setup: seed });
    await user.click(screen.getByRole('button', { name: 'Manage' }));
    await user.click(
      within(screen.getByRole('region', { name: 'Token themes' })).getByRole(
        'button',
        { name: 'Add theme' },
      ),
    );
    await user.type(
      screen.getByRole('textbox', { name: 'New theme name' }),
      'Draft',
    );
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(doc.tokenStore.getTokenThemes().size).toBe(0);
    expect(doc.tokenStore.getTokenThemeGroups().size).toBe(0);
  });
});
