import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import type { WorkspaceDoc } from '@repo/workspace';
import { awaitWorkspaceActionsIdle } from '@/features/editor/core/workspace/workspaceActions';
import { ThemeMembershipPane } from '@/features/tokens/panel/table/themes/ThemeMembershipPane';
import { renderWithDoc } from '../../../../_test-utils';
import { setTestToken } from '../../../../_tokenTestUtils';

function seed(doc: WorkspaceDoc) {
  doc.tokenStore.addSet({ id: 'core', name: 'core', tokens: {} });
  doc.tokenStore.addSet({
    id: 'light-colors',
    name: 'light-colors',
    tokens: {},
  });
  setTestToken(doc.tokenStore, 'core', 'bg', {
    name: 'bg',
    type: 'color',
    value: { type: 'color', source: '#ffffffff' },
  });
  setTestToken(doc.tokenStore, 'core', 'ink', {
    name: 'ink',
    type: 'color',
    value: { type: 'color', source: '#000000ff' },
  });
  setTestToken(doc.tokenStore, 'light-colors', 'bg', {
    name: 'bg',
    type: 'color',
    value: { type: 'color', source: '#fafafaff' },
  });
  doc.tokenStore.addTokenTheme({
    id: 'light',
    name: 'Light',
    groupId: 'mode',
    sets: [
      { setId: 'core', status: 'enabled' },
      { setId: 'light-colors', status: 'enabled' },
    ],
  });
  doc.tokenStore.addTokenThemeGroup({
    id: 'mode',
    name: 'Mode',
    themeIds: ['light'],
  });
}

afterEach(cleanup);

describe('ThemeMembershipPane', () => {
  it('shows coverage and writes only the changed membership as one undo step', async () => {
    const { user, doc } = await renderWithDoc(
      <ThemeMembershipPane themeId='light' />,
      { setup: seed },
    );
    const pane = within(screen.getByRole('region', { name: 'Sets in Light' }));
    const core = within(pane.getByRole('group', { name: 'core' }));
    expect(
      core
        .getByRole('button', { name: /^Included\b/ })
        .getAttribute('aria-pressed'),
    ).toBe('true');
    // light-colors holds 1 of the group's 2 paths.
    expect(
      within(pane.getByRole('group', { name: 'light-colors' })).getByText(
        '1/2',
      ),
    ).toBeTruthy();
    const undoBefore = doc.undo.undoStackLength;
    await user.click(core.getByRole('button', { name: /^Included\b/ }));
    await act(async () => awaitWorkspaceActionsIdle(doc));
    expect(doc.undo.undoStackLength).toBe(undoBefore);
    await user.click(core.getByRole('button', { name: /^Reference\b/ }));
    await waitFor(() =>
      expect(doc.tokenThemeStore.getTokenTheme('light')?.sets).toContainEqual({
        setId: 'core',
        status: 'reference-only',
      }),
    );
    expect(doc.undo.undoStackLength).toBe(undoBefore + 1);
  });

  it('confirms deletion of an untouched Theme and renames a separate Theme', async () => {
    const { user, doc, rerender } = await renderWithDoc(
      <ThemeMembershipPane key='light' themeId='light' />,
      {
        setup: (workspace) => {
          seed(workspace);
          workspace.tokenStore.addTokenTheme({
            id: 'warm',
            name: 'Warm',
            groupId: 'contrast',
            sets: [],
          });
          workspace.tokenStore.addTokenThemeGroup({
            id: 'contrast',
            name: 'Contrast',
            themeIds: ['warm'],
          });
        },
      },
    );

    await user.click(
      screen.getByRole('button', { name: 'Delete theme Light' }),
    );
    const dialog = await screen.findByRole('dialog', { name: 'Delete theme' });
    expect(within(dialog).getByText('Delete theme “Light”?')).toBeTruthy();
    expect(doc.tokenThemeStore.getTokenTheme('light')?.name).toBe('Light');
    expect(doc.tokenThemeStore.getTokenTheme('warm')?.name).toBe('Warm');
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }));
    await waitFor(() => {
      expect(doc.tokenThemeStore.getTokenTheme('light')).toBeUndefined();
      expect(screen.queryByRole('dialog', { name: 'Delete theme' })).toBeNull();
      expect(
        screen.queryByRole('region', { name: 'Sets in Light' }),
      ).toBeNull();
    });
    expect(doc.tokenThemeStore.getTokenTheme('warm')?.name).toBe('Warm');

    rerender(<ThemeMembershipPane key='warm' themeId='warm' />);
    await user.click(screen.getByRole('button', { name: 'Rename theme Warm' }));
    const field = screen.getByLabelText('Theme name');
    await user.clear(field);
    await user.type(field, 'Day');
    await user.keyboard('{Enter}');
    await waitFor(() =>
      expect(doc.tokenThemeStore.getTokenTheme('warm')?.name).toBe('Day'),
    );
    expect(screen.queryByLabelText('Theme name')).toBeNull();
  });

  it('renders nothing once the Theme is deleted', async () => {
    const { doc } = await renderWithDoc(
      <ThemeMembershipPane themeId='light' />,
      { setup: seed },
    );
    act(() => {
      doc.tokenStore.removeTokenTheme('light');
    });
    await waitFor(() =>
      expect(
        screen.queryByRole('region', { name: 'Sets in Light' }),
      ).toBeNull(),
    );
  });
});
