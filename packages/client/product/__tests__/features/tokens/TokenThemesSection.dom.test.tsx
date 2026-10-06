import { cleanup, screen, waitFor } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WorkspaceDoc } from '@repo/workspace';

import { TokenThemesSection } from '@/features/tokens/panel/views/TokenThemesSection';
import { renderWithDoc } from '../../_test-utils';

/**
 * Two Token Theme Groups, because that is the shape the domain rule is about: at most
 * ONE active Token Theme per Group, and SEVERAL Groups active at once. A single-Group
 * fixture cannot tell a correct control from one that clears the world on every
 * pick.
 *
 * The rules themselves are the Store's (`TokenStore.setActiveTokenTheme`) and the
 * workspace command's; what is under test here is that the panel drives those
 * commands through ONE control rather than reimplementing the policy beside
 * them.
 */
function seedTwoGroups(workspace: WorkspaceDoc): void {
  workspace.tokenStore.addTokenTheme({
    id: 'light',
    name: 'Light',
    groupId: 'appearance',
    sets: [],
  });
  workspace.tokenStore.addTokenTheme({
    id: 'dark',
    name: 'Dark',
    groupId: 'appearance',
    sets: [],
  });
  workspace.tokenStore.addTokenThemeGroup({
    id: 'appearance',
    name: 'Appearance',
    themeIds: ['light', 'dark'],
  });

  workspace.tokenStore.addTokenTheme({
    id: 'cozy',
    name: 'Cozy',
    groupId: 'density',
    sets: [],
  });
  workspace.tokenStore.addTokenTheme({
    id: 'compact',
    name: 'Compact',
    groupId: 'density',
    sets: [],
  });
  workspace.tokenStore.addTokenThemeGroup({
    id: 'density',
    name: 'Density',
    themeIds: ['cozy', 'compact'],
  });
}

const tokenThemeControl = (): HTMLElement =>
  screen.getByRole('combobox', { name: /theme/i });

const pick = async (user: UserEvent, name: string): Promise<void> => {
  await user.click(await screen.findByRole('option', { name }));
};

describe('Themes section', () => {
  afterEach(cleanup);

  it('offers one control for the whole document, not one per Theme Group', async () => {
    const { user } = await renderWithDoc(<TokenThemesSection onEditThemes={vi.fn()} />, {
      setup: seedTwoGroups,
    });

    expect(screen.getAllByRole('combobox')).toHaveLength(1);

    await user.click(tokenThemeControl());

    // The Groups survive as the control's GROUPS, so a Token Theme still reads in the
    // context that decides which active slot it replaces.
    expect(screen.getByText('Appearance')).toBeTruthy();
    expect(screen.getByText('Density')).toBeTruthy();
    for (const name of ['Light', 'Dark', 'Cozy', 'Compact']) {
      expect(screen.getByRole('option', { name })).toBeTruthy();
    }
  });

  it('replaces only the acted-on Group, leaving another Group active', async () => {
    const { doc, user } = await renderWithDoc(<TokenThemesSection onEditThemes={vi.fn()} />, {
      setup: seedTwoGroups,
    });

    await user.click(tokenThemeControl());
    await pick(user, 'Dark');
    await waitFor(() => {
      expect(doc.tokenStore.getActiveTokenThemes().get('appearance')).toBe('dark');
    });

    await pick(user, 'Compact');
    await waitFor(() => {
      expect(doc.tokenStore.getActiveTokenThemes().get('density')).toBe('compact');
    });
    // The other Group is untouched — several Groups are active at once.
    expect(doc.tokenStore.getActiveTokenThemes().get('appearance')).toBe('dark');

    // Within one Group the active Token Theme is REPLACED, never accumulated.
    await pick(user, 'Light');
    await waitFor(() => {
      expect(doc.tokenStore.getActiveTokenThemes().get('appearance')).toBe('light');
    });
    expect(doc.tokenStore.getActiveTokenThemes().get('density')).toBe('compact');
  });

  it('clears a Group when its active Theme is picked again', async () => {
    const { doc, user } = await renderWithDoc(<TokenThemesSection onEditThemes={vi.fn()} />, {
      setup: seedTwoGroups,
    });

    await user.click(tokenThemeControl());
    await pick(user, 'Dark');
    await waitFor(() => {
      expect(doc.tokenStore.getActiveTokenThemes().get('appearance')).toBe('dark');
    });

    await pick(user, 'Dark');
    await waitFor(() => {
      expect(doc.tokenStore.getActiveTokenThemes().has('appearance')).toBe(false);
    });
  });

  /**
   * A lone Token Theme reads as ITSELF — its name says more than "1 active Token Theme"
   * ever could. Past one the names stop fitting the control, so it counts
   * instead and the list carries the detail.
   */
  it('summarises the active Themes at every cardinality', async () => {
    const { user } = await renderWithDoc(<TokenThemesSection onEditThemes={vi.fn()} />, {
      setup: seedTwoGroups,
    });

    expect(tokenThemeControl().textContent).toBe('No active Themes');

    await user.click(tokenThemeControl());
    await pick(user, 'Light');
    await waitFor(() => {
      expect(tokenThemeControl().textContent).toBe('Light');
    });

    await pick(user, 'Compact');
    await waitFor(() => {
      expect(tokenThemeControl().textContent).toBe('2 active Themes');
    });

    await pick(user, 'Compact');
    await waitFor(() => {
      expect(tokenThemeControl().textContent).toBe('Light');
    });
  });

  it('keeps the control in place before any Theme Group exists', async () => {
    // The control is WHERE Token Themes are. Swapping it for a sentence when the
    // document has none moves the thing a user is looking for, and moves it
    // back once they make one; it stays and reads empty instead.
    await renderWithDoc(<TokenThemesSection onEditThemes={vi.fn()} />);

    expect(tokenThemeControl().textContent).toBe('No active Themes');
    // The button beside it is named for the only job it can do here: there is
    // nothing to edit yet, so it offers to add.
    expect(screen.getByRole('button', { name: 'Add theme' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Edit themes' })).toBeNull();
  });

  it('offers editing once a Theme exists', async () => {
    await renderWithDoc(<TokenThemesSection onEditThemes={vi.fn()} />, { setup: seedTwoGroups });

    expect(screen.getByRole('button', { name: 'Edit themes' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add theme' })).toBeNull();
  });

  it('asks the panel to show Themes from Edit', async () => {
    const onEditThemes = vi.fn();
    const { user } = await renderWithDoc(
      <TokenThemesSection onEditThemes={onEditThemes} />,
      { setup: seedTwoGroups },
    );
    await user.click(screen.getByRole('button', { name: 'Edit themes' }));
    expect(onEditThemes).toHaveBeenCalledOnce();
  });

  it('asks the panel to show Themes from Add before any Theme exists', async () => {
    const onEditThemes = vi.fn();
    const { user } = await renderWithDoc(
      <TokenThemesSection onEditThemes={onEditThemes} />,
    );
    await user.click(screen.getByRole('button', { name: 'Add theme' }));
    expect(onEditThemes).toHaveBeenCalledOnce();
  });
});
