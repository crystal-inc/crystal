import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import type { WorkspaceDoc } from '@repo/workspace';
import { ThemeGroupControls } from '@/features/tokens/panel/header/ThemeGroupControls';
import { renderWithDoc } from '../../../_test-utils';

function addGroup(doc: WorkspaceDoc, id: string, name: string, themeNames: string[]) {
  const themeIds = themeNames.map((themeName) => `${id}-${themeName.toLowerCase()}`);
  for (const [index, themeName] of themeNames.entries()) {
    doc.tokenStore.addTokenTheme({ id: themeIds[index]!, name: themeName, groupId: id, sets: [] });
  }
  doc.tokenStore.addTokenThemeGroup({ id, name, themeIds });
}

afterEach(cleanup);

describe('ThemeGroupControls', () => {
  it('renders nothing without Themes', async () => {
    const { container } = await renderWithDoc(<ThemeGroupControls onEditThemes={vi.fn()} />);
    expect(container.textContent).toBe('');
  });

  it('uses a segmented control for three Themes and switches the active one', async () => {
    const { user, doc } = await renderWithDoc(<ThemeGroupControls onEditThemes={vi.fn()} />, {
      setup: (workspace) => addGroup(workspace, 'mode', 'Mode', ['Light', 'Dark', 'Dim']),
    });
    const row = screen.getByRole('group', { name: 'Mode' });
    await user.click(within(row).getByRole('button', { name: 'Dark' }));
    await waitFor(() => expect(doc.tokenStore.getActiveTokenThemes().get('mode')).toBe('mode-dark'));
    expect(within(row).getByRole('button', { name: 'Dark' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('writes nothing when the active Theme is chosen again', async () => {
    const { user, doc } = await renderWithDoc(<ThemeGroupControls onEditThemes={vi.fn()} />, {
      setup: (workspace) => {
        addGroup(workspace, 'mode', 'Mode', ['Light', 'Dark']);
        workspace.tokenStore.setActiveTokenTheme('mode', 'mode-light');
      },
    });
    const before = doc.undo.undoStackLength;
    const row = screen.getByRole('group', { name: 'Mode' });
    await user.click(within(row).getByRole('button', { name: 'Light' }));
    // A real switch afterwards proves the click path is live, not inert.
    await user.click(within(row).getByRole('button', { name: 'Dark' }));
    await waitFor(() => expect(doc.tokenStore.getActiveTokenThemes().get('mode')).toBe('mode-dark'));
    expect(doc.undo.undoStackLength).toBe(before + 1);
  });

  it('switches to a select at four Themes', async () => {
    await renderWithDoc(<ThemeGroupControls onEditThemes={vi.fn()} />, {
      setup: (workspace) => addGroup(workspace, 'brand', 'Brand', ['Acme', 'Beta', 'Gamma', 'Delta']),
    });
    expect(screen.getByRole('combobox', { name: 'Brand' })).toBeTruthy();
  });

  it('collapses four groups into one summary that opens the same controls', async () => {
    const { user } = await renderWithDoc(<ThemeGroupControls onEditThemes={vi.fn()} />, {
      setup: (workspace) => {
        addGroup(workspace, 'mode', 'Mode', ['Light', 'Dark']);
        addGroup(workspace, 'brand', 'Brand', ['Acme']);
        addGroup(workspace, 'density', 'Density', ['Compact']);
        addGroup(workspace, 'contrast', 'Contrast', ['High']);
        workspace.tokenStore.setActiveTokenTheme('mode', 'mode-light');
      },
    });
    expect(screen.queryByRole('group', { name: 'Mode' })).toBeNull();
    await user.click(screen.getByRole('button', { name: /Light · — · — · —/ }));
    expect(await screen.findByRole('group', { name: 'Mode' })).toBeTruthy();
  });

  it('opens Theme management from the rows', async () => {
    const onEditThemes = vi.fn();
    const { user } = await renderWithDoc(<ThemeGroupControls onEditThemes={onEditThemes} />, {
      setup: (workspace) => addGroup(workspace, 'mode', 'Mode', ['Light', 'Dark']),
    });
    await user.click(screen.getByRole('button', { name: 'Edit themes' }));
    expect(onEditThemes).toHaveBeenCalledTimes(1);
  });
});
