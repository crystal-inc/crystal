/**
 * The Token Theme editor, at the two places it touches Token Sets.
 *
 * It used to draw its OWN list of Sets — its own rows, its own indentation, its
 * own nameless toggle buttons — beside the panel's. These tests hold the two
 * facts that made that worth deleting: the Token Theme form shows THE Set list (same
 * rows, reachable by the Set's name, with the same create affordance), and the
 * question it asks of those rows is its own — a Token Theme's membership, which is
 * not the document's Set status and must never be written as one.
 */
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WorkspaceDoc } from '@repo/workspace';

import { ManageTokenThemesModal } from '@/features/tokens/themes/components/ManageTokenThemesModal';
import { renderWithDoc } from '../../_test-utils';

function seedSets(doc: WorkspaceDoc): void {
  doc.tokenStore.addSet({ id: 'core', name: 'core', tokens: {} });
  doc.tokenStore.addSet({ id: 'brand', name: 'brand', tokens: {} });
  // A manual status the Token Theme form must not touch: the two questions land in
  // different places, and only a DIFFERENT starting answer can show that.
  doc.tokenStore.setTokenSetStatus('core', 'disabled');
}

const dialog = () => within(screen.getByRole('dialog'));

const openCreateForm = async (
  user: Awaited<ReturnType<typeof renderWithDoc>>['user'],
): Promise<void> => {
  await user.click(screen.getByRole('button', { name: 'New Theme' }));
  await screen.findByLabelText('Theme name');
};


/**
 * The confirmation, once focus has moved into it — the point a person can
 * first answer it from the keyboard.
 */
async function focusedConfirmation(name: string): Promise<HTMLElement> {
  const confirmation = await screen.findByRole('dialog', { name });
  await waitFor(() =>
    expect(confirmation.contains(document.activeElement)).toBe(true),
  );
  return confirmation;
}

describe('Manage Themes — empty state', () => {
  afterEach(cleanup);

  it('reports an empty document, but not while a Theme is being made', async () => {
    const { user } = await renderWithDoc(
      <ManageTokenThemesModal open onClose={() => {}} />,
    );

    expect(screen.getByText('No Themes yet')).toBeTruthy();

    await openCreateForm(user);

    // The form IS the answer to "there are none"; saying both at once is noise.
    expect(screen.queryByText('No Themes yet')).toBeNull();
  });

  it('says it again once the form is abandoned', async () => {
    const { user } = await renderWithDoc(
      <ManageTokenThemesModal open onClose={() => {}} />,
    );

    await openCreateForm(user);
    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    await waitFor(() => expect(screen.getByText('No Themes yet')).toBeTruthy());
  });
});

describe('Manage Themes — the Set list inside the Theme form', () => {
  afterEach(cleanup);

  it('renders Set rows reachable by the Set’s own name', async () => {
    const { user } = await renderWithDoc(
      <ManageTokenThemesModal open onClose={() => {}} />,
      { setup: seedSets },
    );

    await openCreateForm(user);

    // The previous bespoke rows announced nothing at all.
    expect(dialog().getByRole('button', { name: 'core' })).toBeTruthy();
    expect(dialog().getByRole('button', { name: 'brand' })).toBeTruthy();
  });

  it('asks about membership, not about the document’s Set status', async () => {
    const { user, doc } = await renderWithDoc(
      <ManageTokenThemesModal open onClose={() => {}} />,
      { setup: seedSets },
    );

    await openCreateForm(user);

    // The panel's status pill is a different question and does not appear here.
    expect(dialog().queryByRole('button', { name: /^Set status:/ })).toBeNull();

    const membership = dialog().getByRole('checkbox', {
      name: 'core in this Theme',
    });
    expect(membership.getAttribute('aria-checked')).toBe('false');

    await user.click(membership);

    await waitFor(() =>
      expect(
        dialog()
          .getByRole('checkbox', { name: 'core in this Theme' })
          .getAttribute('aria-checked'),
      ).toBe('true'),
    );
    // Including a Set in a Token Theme is not enabling it globally: the document's
    // own manual status is where it was.
    expect(doc.tokenStore.getManualTokenSetStatus('core')).toBe('disabled');
  });

  it('offers Reference only, so a Theme can still author the third state', async () => {
    const { user } = await renderWithDoc(
      <ManageTokenThemesModal open onClose={() => {}} />,
      { setup: seedSets },
    );

    await openCreateForm(user);

    await user.pointer({
      keys: '[MouseRight]',
      target: dialog().getByRole('checkbox', { name: 'core in this Theme' }),
    });
    await user.click(
      await screen.findByRole('menuitem', { name: 'Reference only' }),
    );

    await waitFor(() =>
      expect(
        dialog()
          .getByRole('checkbox', { name: 'core in this Theme' })
          .getAttribute('aria-checked'),
      ).toBe('mixed'),
    );
  });

  it('saves membership onto the Theme, leaving the document’s statuses alone', async () => {
    const { user, doc } = await renderWithDoc(
      <ManageTokenThemesModal open onClose={() => {}} />,
      { setup: seedSets },
    );

    await openCreateForm(user);
    await user.click(
      dialog().getByRole('checkbox', { name: 'core in this Theme' }),
    );
    await user.type(screen.getByLabelText('Theme Group'), 'Appearance');
    await user.type(screen.getByLabelText('Theme name'), 'Light');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(doc.tokenThemeStore.getTokenThemes().size).toBe(1));
    const [tokenTheme] = [...doc.tokenThemeStore.getTokenThemes().values()];
    expect(tokenTheme?.name).toBe('Light');
    expect([...(tokenTheme?.sets ?? [])]).toEqual(
      expect.arrayContaining([{ setId: 'core', status: 'enabled' }]),
    );
    expect(doc.tokenStore.getManualTokenSetStatus('core')).toBe('disabled');
  });

  it('makes a missing Set without leaving the form, and includes it', async () => {
    const { user, doc } = await renderWithDoc(
      <ManageTokenThemesModal open onClose={() => {}} />,
      { setup: seedSets },
    );

    await openCreateForm(user);
    await user.click(dialog().getByRole('button', { name: 'Add token set' }));

    const nameField = await screen.findByLabelText('New Token Set name');
    expect(document.activeElement).toBe(nameField);

    await user.keyboard('semantic{Enter}');

    await waitFor(() =>
      expect(
        [...doc.tokenStore.getSets().values()].map((set) => set.name),
      ).toContain('semantic'),
    );
    // Made from inside the Token Theme, so it arrives in it.
    await waitFor(() =>
      expect(
        dialog()
          .getByRole('checkbox', { name: 'semantic in this Theme' })
          .getAttribute('aria-checked'),
      ).toBe('true'),
    );
  });
});

/**
 * Putting it away. A full-screen modal that cannot be dismissed is worse than a
 * missing feature — it takes the whole document with it — and this one had two
 * separate ways of failing to go: a ✕ nothing could address, and an Escape that
 * stopped being heard the moment Save unmounted the button holding focus.
 */
describe('Manage Themes — closing', () => {
  afterEach(cleanup);

  it('offers a close control that says which surface it closes', async () => {
    const onClose = vi.fn();
    const { user } = await renderWithDoc(
      <ManageTokenThemesModal open onClose={onClose} />,
    );

    await user.click(
      dialog().getByRole('button', { name: 'Close Manage Themes' }),
    );

    expect(onClose).toHaveBeenCalled();
  });

  it('closes on Escape after Save has taken the focus away', async () => {
    const onClose = vi.fn();
    const { user } = await renderWithDoc(
      <ManageTokenThemesModal open onClose={onClose} />,
      { setup: seedSets },
    );

    await openCreateForm(user);
    await user.type(screen.getByLabelText('Theme Group'), 'Appearance');
    await user.type(screen.getByLabelText('Theme name'), 'Light');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    // Save closes the form, so the button that had focus is gone with it —
    // the exact state in which a dialog-local key handler goes deaf.
    await waitFor(() => expect(screen.queryByLabelText('Theme name')).toBeNull());
    expect(
      screen.getByRole('dialog').contains(document.activeElement),
    ).toBe(false);

    await user.keyboard('{Escape}');

    expect(onClose).toHaveBeenCalled();
  });
});

function seedMode(doc: WorkspaceDoc): void {
  doc.tokenStore.addTokenThemeGroup({ id: 'mode', name: 'Mode', themeIds: ['light', 'dark'] });
  doc.tokenStore.addTokenTheme({ id: 'light', name: 'Light', groupId: 'mode', sets: [] });
  doc.tokenStore.addTokenTheme({ id: 'dark', name: 'Dark', groupId: 'mode', sets: [] });
}

describe('Manage Themes — deleting', () => {
  afterEach(cleanup);

  it('asks before deleting a Theme, keeps it when cancelled, removes it when confirmed', async () => {
    const { user, doc } = await renderWithDoc(<ManageTokenThemesModal open onClose={vi.fn()} />, {
      setup: seedMode,
    });
    await user.click(screen.getByRole('button', { name: 'Delete theme Light' }));
    let confirmation = await screen.findByRole('dialog', { name: 'Delete theme' });
    expect(within(confirmation).getByText('Delete theme “Light”?')).toBeTruthy();
    await user.click(within(confirmation).getByRole('button', { name: 'Cancel' }));
    expect(doc.tokenStore.getTokenThemes().has('light')).toBe(true);
    // The management dialog survives a click inside the confirmation.
    expect(screen.getByRole('dialog', { name: 'Manage themes' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Delete theme Light' }));
    confirmation = await screen.findByRole('dialog', { name: 'Delete theme' });
    await user.click(within(confirmation).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(doc.tokenStore.getTokenThemes().has('light')).toBe(false));
  });

  /**
   * Both dialogs listen for Escape on the document; one key must put away
   * only the confirmation on top, never the management dialog under it.
   */
  it('puts away only the Theme confirmation on Escape', async () => {
    const onClose = vi.fn();
    const { user, doc } = await renderWithDoc(<ManageTokenThemesModal open onClose={onClose} />, {
      setup: seedMode,
    });
    await user.click(screen.getByRole('button', { name: 'Delete theme Light' }));
    await focusedConfirmation('Delete theme');
    await user.keyboard('{Escape}');

    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Delete theme' })).toBeNull());
    expect(onClose).not.toHaveBeenCalled();
    expect(doc.tokenStore.getTokenThemes().has('light')).toBe(true);
  });

  /**
   * Until focus has moved into the confirmation, the key lands on the
   * management dialog's own element — which must still refuse to close under
   * an open confirmation.
   */
  it('stays open when Escape arrives before focus reaches the confirmation', async () => {
    const onClose = vi.fn();
    const { user } = await renderWithDoc(<ManageTokenThemesModal open onClose={onClose} />, {
      setup: seedMode,
    });
    await user.click(screen.getByRole('button', { name: 'Delete theme Light' }));
    await screen.findByRole('dialog', { name: 'Delete theme' });
    await user.keyboard('{Escape}');

    expect(onClose).not.toHaveBeenCalled();
  });

  it('puts away only the Set confirmation inside the Theme form on Escape', async () => {
    const onClose = vi.fn();
    const { user, doc } = await renderWithDoc(<ManageTokenThemesModal open onClose={onClose} />, {
      setup: (workspace) => {
        seedMode(workspace);
        workspace.tokenStore.addSet({ id: 'core', name: 'core', tokens: {} });
      },
    });
    await openCreateForm(user);
    await user.pointer({ keys: '[MouseRight]', target: screen.getByRole('button', { name: 'core' }) });
    await user.click(await screen.findByRole('menuitem', { name: 'Delete' }));
    await focusedConfirmation('Delete set');
    await user.keyboard('{Escape}');

    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Delete set' })).toBeNull());
    expect(onClose).not.toHaveBeenCalled();
    expect(doc.tokenStore.getSetOrder()).toContain('core');
  });

  it('asks before deleting a Theme group, naming how many Themes go with it', async () => {
    const { user, doc } = await renderWithDoc(<ManageTokenThemesModal open onClose={vi.fn()} />, {
      setup: seedMode,
    });
    await user.pointer({ keys: '[MouseRight]', target: screen.getByRole('button', { name: 'Theme group: Mode' }) });
    await user.click(await screen.findByRole('menuitem', { name: 'Delete' }));
    const confirmation = await screen.findByRole('dialog', { name: 'Delete theme group' });
    expect(within(confirmation).getByText('Delete theme group “Mode” and its 2 themes?')).toBeTruthy();
    await user.click(within(confirmation).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(doc.tokenStore.getTokenThemeGroups().has('mode')).toBe(false));
  });
});
