import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import type { WorkspaceDoc } from '@repo/workspace';
import { ThemeGroupControls } from '@/features/tokens/panel/header/ThemeGroupControls';
import { renderWithDoc } from '../../../_test-utils';

function addGroup(
  doc: WorkspaceDoc,
  id: string,
  name: string,
  themeNames: string[],
) {
  const themeIds = themeNames.map(
    (themeName) => `${id}-${themeName.toLowerCase()}`,
  );
  for (const [index, themeName] of themeNames.entries()) {
    doc.tokenStore.addTokenTheme({
      id: themeIds[index]!,
      name: themeName,
      groupId: id,
      sets: [],
    });
  }
  doc.tokenStore.addTokenThemeGroup({ id, name, themeIds });
}

afterEach(cleanup);

describe('ThemeGroupControls', () => {
  it('uses a segmented control for three Themes and switches the active one', async () => {
    const { user, doc } = await renderWithDoc(
      <ThemeGroupControls onCreateTheme={vi.fn()} />,
      {
        setup: (workspace) =>
          addGroup(workspace, 'mode', 'Mode', ['Light', 'Dark', 'Dim']),
      },
    );
    const row = screen.getByRole('group', { name: 'Themes' });
    await user.click(within(row).getByRole('button', { name: 'Dark' }));
    await waitFor(() =>
      expect(doc.tokenStore.getActiveTokenThemes().get('mode')).toBe(
        'mode-dark',
      ),
    );
    expect(
      within(row)
        .getByRole('button', { name: 'Dark' })
        .getAttribute('aria-pressed'),
    ).toBe('true');
  });

  it('writes nothing when the active Theme is chosen again', async () => {
    const { user, doc } = await renderWithDoc(
      <ThemeGroupControls onCreateTheme={vi.fn()} />,
      {
        setup: (workspace) => {
          addGroup(workspace, 'mode', 'Mode', ['Light', 'Dark']);
          workspace.tokenStore.setActiveTokenTheme('mode', 'mode-light');
        },
      },
    );
    const before = doc.undo.undoStackLength;
    const row = screen.getByRole('group', { name: 'Themes' });
    await user.click(within(row).getByRole('button', { name: 'Light' }));
    // A real switch afterwards proves the click path is live, not inert.
    await user.click(within(row).getByRole('button', { name: 'Dark' }));
    await waitFor(() =>
      expect(doc.tokenStore.getActiveTokenThemes().get('mode')).toBe(
        'mode-dark',
      ),
    );
    expect(doc.undo.undoStackLength).toBe(before + 1);
  });
});
