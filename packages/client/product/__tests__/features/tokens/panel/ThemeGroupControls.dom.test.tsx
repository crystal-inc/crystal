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
  it('offers direct theme creation without Themes', async () => {
    const onCreateTheme = vi.fn();
    const { user, container } = await renderWithDoc(
      <ThemeGroupControls onCreateTheme={onCreateTheme} />,
    );
    expect(container.textContent).toBe('ThemesAdd theme');
    expect(screen.queryByRole('combobox')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Add theme' }));
    expect(onCreateTheme).toHaveBeenCalledTimes(1);
  });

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

  it('switches to a select at four Themes', async () => {
    await renderWithDoc(<ThemeGroupControls onCreateTheme={vi.fn()} />, {
      setup: (workspace) =>
        addGroup(workspace, 'brand', 'Brand', [
          'Acme',
          'Beta',
          'Gamma',
          'Delta',
        ]),
    });
    expect(screen.getByRole('combobox', { name: 'Themes' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add theme' })).toBeTruthy();
  });

  it('collapses four groups into one summary that opens the same controls', async () => {
    const { user } = await renderWithDoc(
      <ThemeGroupControls onCreateTheme={vi.fn()} />,
      {
        setup: (workspace) => {
          addGroup(workspace, 'mode', 'Mode', ['Light', 'Dark']);
          addGroup(workspace, 'brand', 'Brand', ['Acme']);
          addGroup(workspace, 'density', 'Density', ['Compact']);
          addGroup(workspace, 'contrast', 'Contrast', ['High']);
          workspace.tokenStore.setActiveTokenTheme('mode', 'mode-light');
        },
      },
    );
    expect(screen.queryByRole('group', { name: 'Mode' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Add theme' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: /Light · — · — · —/ }));
    expect(await screen.findByRole('group', { name: 'Mode' })).toBeTruthy();
  });

  it('gives every Theme row the same shape — no per-row edit control', async () => {
    // Every group offers the same creation action.
    await renderWithDoc(<ThemeGroupControls onCreateTheme={vi.fn()} />, {
      setup: (workspace) => {
        addGroup(workspace, 'mode', 'Mode', ['Light', 'Dark']);
        addGroup(workspace, 'brand', 'Brand', ['Acme', 'Beta']);
      },
    });
    expect(screen.getByRole('group', { name: 'Mode' })).toBeTruthy();
    expect(screen.getByRole('group', { name: 'Brand' })).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Add theme' })).toHaveLength(
      2,
    );
    expect(screen.queryByRole('button', { name: 'Edit themes' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Set up themes' })).toBeNull();
  });
});
