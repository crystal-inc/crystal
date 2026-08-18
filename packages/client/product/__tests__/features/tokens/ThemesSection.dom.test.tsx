import { cleanup, screen, waitFor } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type { WorkspaceDoc } from '@repo/workspace';

import { ThemesSection } from '@/features/tokens/panel/views/ThemesSection';
import { renderWithDoc } from '../../_test-utils';

/**
 * Two Theme Groups, because that is the shape the domain rule is about: at most
 * ONE active Theme per Group, and SEVERAL Groups active at once. A single-Group
 * fixture cannot tell a correct control from one that clears the world on every
 * pick.
 *
 * The rules themselves are the Store's (`TokenStore.setActiveTheme`) and the
 * workspace command's; what is under test here is that the panel drives those
 * commands through ONE control rather than reimplementing the policy beside
 * them.
 */
function seedTwoGroups(workspace: WorkspaceDoc): void {
  workspace.tokenStore.addTheme({
    id: 'light',
    name: 'Light',
    groupId: 'appearance',
    sets: [],
  });
  workspace.tokenStore.addTheme({
    id: 'dark',
    name: 'Dark',
    groupId: 'appearance',
    sets: [],
  });
  workspace.tokenStore.addThemeGroup({
    id: 'appearance',
    name: 'Appearance',
    themeIds: ['light', 'dark'],
  });

  workspace.tokenStore.addTheme({
    id: 'cozy',
    name: 'Cozy',
    groupId: 'density',
    sets: [],
  });
  workspace.tokenStore.addTheme({
    id: 'compact',
    name: 'Compact',
    groupId: 'density',
    sets: [],
  });
  workspace.tokenStore.addThemeGroup({
    id: 'density',
    name: 'Density',
    themeIds: ['cozy', 'compact'],
  });
}

const themeControl = (): HTMLElement =>
  screen.getByRole('combobox', { name: /theme/i });

const pick = async (user: UserEvent, name: string): Promise<void> => {
  await user.click(await screen.findByRole('option', { name }));
};

describe('Themes section', () => {
  afterEach(cleanup);

  it('offers one control for the whole document, not one per Theme Group', async () => {
    const { user } = await renderWithDoc(<ThemesSection />, {
      setup: seedTwoGroups,
    });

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
    const { doc, user } = await renderWithDoc(<ThemesSection />, {
      setup: seedTwoGroups,
    });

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
    const { doc, user } = await renderWithDoc(<ThemesSection />, {
      setup: seedTwoGroups,
    });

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
   * A lone Theme reads as ITSELF — its name says more than "1 active Theme"
   * ever could. Past one the names stop fitting the control, so it counts
   * instead and the list carries the detail.
   */
  it('summarises the active Themes at every cardinality', async () => {
    const { user } = await renderWithDoc(<ThemesSection />, {
      setup: seedTwoGroups,
    });

    expect(themeControl().textContent).toBe('No active Themes');

    await user.click(themeControl());
    await pick(user, 'Light');
    await waitFor(() => {
      expect(themeControl().textContent).toBe('Light');
    });

    await pick(user, 'Compact');
    await waitFor(() => {
      expect(themeControl().textContent).toBe('2 active Themes');
    });

    await pick(user, 'Compact');
    await waitFor(() => {
      expect(themeControl().textContent).toBe('Light');
    });
  });

  it('keeps the control in place before any Theme Group exists', async () => {
    // The control is WHERE Themes are. Swapping it for a sentence when the
    // document has none moves the thing a user is looking for, and moves it
    // back once they make one; it stays and reads empty instead.
    await renderWithDoc(<ThemesSection />);

    expect(themeControl().textContent).toBe('No active Themes');
    // The button beside it is named for the only job it can do here: there is
    // nothing to edit yet, so it offers to add.
    expect(screen.getByRole('button', { name: 'Add theme' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Edit themes' })).toBeNull();
  });

  it('offers editing once a Theme exists', async () => {
    await renderWithDoc(<ThemesSection />, { setup: seedTwoGroups });

    expect(screen.getByRole('button', { name: 'Edit themes' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add theme' })).toBeNull();
  });
});
