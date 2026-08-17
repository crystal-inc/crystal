import { cleanup, screen, waitFor } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type { WorkspaceDoc } from '@repo/workspace';

import { ThemeSwitcher } from '@/features/tokens/theme-switcher/components/ThemeSwitcher';
import { renderWithDoc } from '../../_test-utils';

/**
 * Two Theme Groups, because that is the shape the domain rule is about: at most
 * ONE active Theme per Group, and SEVERAL Groups active at once. A single-Group
 * fixture cannot tell a correct switcher from one that clears the world on
 * every pick.
 */
function seedTwoGroups(workspace: WorkspaceDoc): void {
  workspace.tokenStore.addTheme({ id: 'light', name: 'Light', groupId: 'appearance', sets: [] });
  workspace.tokenStore.addTheme({ id: 'dark', name: 'Dark', groupId: 'appearance', sets: [] });
  workspace.tokenStore.addThemeGroup({
    id: 'appearance',
    name: 'Appearance',
    themeIds: ['light', 'dark'],
  });

  workspace.tokenStore.addTheme({ id: 'cozy', name: 'Cozy', groupId: 'density', sets: [] });
  workspace.tokenStore.addTheme({ id: 'compact', name: 'Compact', groupId: 'density', sets: [] });
  workspace.tokenStore.addThemeGroup({
    id: 'density',
    name: 'Density',
    themeIds: ['cozy', 'compact'],
  });
}

const themeControl = (): HTMLElement => screen.getByRole('combobox', { name: /theme/i });

const pick = async (user: UserEvent, name: string): Promise<void> => {
  await user.click(await screen.findByRole('option', { name }));
};

describe('ThemeSwitcher', () => {
  afterEach(cleanup);

  it('offers one control for the whole document, not one per Theme Group', async () => {
    const { user } = await renderWithDoc(<ThemeSwitcher />, { setup: seedTwoGroups });

    expect(screen.getAllByRole('combobox')).toHaveLength(1);

    await user.click(themeControl());

    // The Groups survive as the control's GROUPS, so a Theme still reads in the
    // context that decides which active slot it replaces.
    expect(screen.getByText('Appearance')).toBeTruthy();
    expect(screen.getByText('Density')).toBeTruthy();
    for (const name of ['Light', 'Dark', 'Cozy', 'Compact']) {
      expect(screen.getByRole('option', { name })).toBeTruthy();
    }
  });

  it('replaces only the acted-on Group, leaving another Group active', async () => {
    const { doc, user } = await renderWithDoc(<ThemeSwitcher />, { setup: seedTwoGroups });

    await user.click(themeControl());
    await pick(user, 'Dark');
    await waitFor(() => {
      expect(doc.tokenStore.getActiveThemes().get('appearance')).toBe('dark');
    });

    await pick(user, 'Compact');
    await waitFor(() => {
      expect(doc.tokenStore.getActiveThemes().get('density')).toBe('compact');
    });
    // The other Group is untouched — several Groups are active at once.
    expect(doc.tokenStore.getActiveThemes().get('appearance')).toBe('dark');

    // Within one Group the active Theme is REPLACED, never accumulated.
    await pick(user, 'Light');
    await waitFor(() => {
      expect(doc.tokenStore.getActiveThemes().get('appearance')).toBe('light');
    });
    expect(doc.tokenStore.getActiveThemes().get('density')).toBe('compact');
  });

  it('clears a Group when its active Theme is picked again', async () => {
    const { doc, user } = await renderWithDoc(<ThemeSwitcher />, { setup: seedTwoGroups });

    await user.click(themeControl());
    await pick(user, 'Dark');
    await waitFor(() => {
      expect(doc.tokenStore.getActiveThemes().get('appearance')).toBe('dark');
    });

    await pick(user, 'Dark');
    await waitFor(() => {
      expect(doc.tokenStore.getActiveThemes().has('appearance')).toBe(false);
    });
  });

  /**
   * The trigger names the active Themes, comma-joined, at every cardinality —
   * a count ("2 active Themes") said how many without saying which. Zero is the
   * one reading a join cannot produce, so it falls back to text that still says
   * the control is about Themes; there is no visible caption beside it any more.
   */
  it('reads out the active Theme names, comma-joined, at every cardinality', async () => {
    const { user } = await renderWithDoc(<ThemeSwitcher />, { setup: seedTwoGroups });

    expect(themeControl().textContent).toBe('No active Themes');

    await user.click(themeControl());
    await pick(user, 'Light');
    await waitFor(() => {
      expect(themeControl().textContent).toBe('Light');
    });

    await pick(user, 'Compact');
    await waitFor(() => {
      // Group order, not pick order — Appearance is declared before Density.
      expect(themeControl().textContent).toBe('Light,Compact');
    });

    await pick(user, 'Compact');
    await waitFor(() => {
      expect(themeControl().textContent).toBe('Light');
    });
  });

  it('carries no visible caption, only the named control', async () => {
    const { container } = await renderWithDoc(<ThemeSwitcher />, { setup: seedTwoGroups });

    expect(container.textContent).toBe('No active Themes');
    // The accessible name survives the caption's removal — `themeControl()`
    // queries by role and name, and every other case here goes through it.
    expect(themeControl()).toBeTruthy();
  });

  it('stays hidden while the document has no Theme Groups', async () => {
    const { container } = await renderWithDoc(<ThemeSwitcher />);

    expect(screen.queryByRole('combobox')).toBeNull();
    expect(container.textContent).toBe('');
  });

  it('restores pointer interaction inside the transparent editor top bar', async () => {
    await renderWithDoc(<ThemeSwitcher />, { setup: seedTwoGroups });

    expect(themeControl().closest('.pointer-events-auto')).toBeTruthy();
  });
});
