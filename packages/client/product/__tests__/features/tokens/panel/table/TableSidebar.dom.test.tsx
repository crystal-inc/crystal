import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import type { WorkspaceDoc } from '@repo/workspace';
import { useActiveTokenSetStore } from '@/features/editor/core/stores/activeTokenSet';
import { useTokensPanelViewStore } from '@/features/editor/core/stores/tokensPanelView';
import { TableSidebar } from '@/features/tokens/panel/table/sidebar/TableSidebar';
import { renderWithDoc } from '../../../../_test-utils';
import { chooseSetStatus } from '../../_setStatus';

function seedSets(doc: WorkspaceDoc) {
  doc.tokenStore.addSet({ id: 'core', name: 'core/primitives', tokens: {} });
  doc.tokenStore.addSet({ id: 'brand', name: 'brand', tokens: {} });
}
function seedThemes(doc: WorkspaceDoc) {
  seedSets(doc);
  doc.tokenStore.addTokenTheme({
    id: 'light',
    name: 'Light',
    groupId: 'mode',
    sets: [],
  });
  doc.tokenStore.addTokenThemeGroup({
    id: 'mode',
    name: 'Mode',
    themeIds: ['light'],
  });
}

function render(
  setup: (doc: WorkspaceDoc) => void,
  props: {
    shownThemeId?: string | null;
    onShowTheme?: (id: string) => void;
    onShowSet?: () => void;
  } = {},
) {
  return renderWithDoc(
    <TableSidebar
      shownThemeId={props.shownThemeId ?? null}
      onShowTheme={props.onShowTheme ?? vi.fn()}
      onShowSet={props.onShowSet ?? vi.fn()}
    />,
    { setup },
  );
}
const sets = () => within(screen.getByRole('region', { name: 'Token sets' }));
const themes = () =>
  within(screen.getByRole('region', { name: 'Token themes' }));

afterEach(() => {
  cleanup();
  useActiveTokenSetStore.setState(useActiveTokenSetStore.getInitialState());
  useTokensPanelViewStore.setState(useTokensPanelViewStore.getInitialState());
});

describe('Table left column — Sets', () => {
  it('lists Sets as a folder tree and shows one in the table', async () => {
    const onShowSet = vi.fn();
    const { user } = await render(seedSets, { onShowSet });
    expect(
      screen.getByRole('complementary', { name: 'Sets and themes' }),
    ).toBeTruthy();
    expect(sets().getByRole('button', { name: 'core' })).toBeTruthy();

    await user.click(sets().getByRole('button', { name: /^brand$/ }));

    expect(useActiveTokenSetStore.getState().pickedSetId).toBe('brand');
    expect(useActiveTokenSetStore.getState().filterSetId).toBe('brand');
    expect(onShowSet).toHaveBeenCalledOnce();
  });

  it('reaches every status by click', async () => {
    const { user, doc } = await render(seedSets);
    const cases = [
      ['Reference only', 'reference-only'],
      ['Disabled', 'disabled'],
      ['Enabled', 'enabled'],
    ] as const;
    for (const [label, status] of cases) {
      await chooseSetStatus(user, 'brand', label);
      await waitFor(() =>
        expect(doc.tokenStore.getTokenSetStatus('brand')).toBe(status),
      );
    }
  });

  it('names a new Set inline from New set and shows it', async () => {
    const { user, doc } = await render(seedSets);
    await user.click(sets().getByRole('button', { name: 'Add token set' }));
    await user.keyboard('semantic');
    await user.keyboard('{Enter}');
    await waitFor(() =>
      expect(
        [...doc.tokenStore.getSets().values()].map((set) => set.name),
      ).toContain('semantic'),
    );
    const created = [...doc.tokenStore.getSets().values()].find(
      (set) => set.name === 'semantic',
    )!;
    expect(useActiveTokenSetStore.getState().pickedSetId).toBe(created.id);
  });

  it('reorders from the row menu', async () => {
    const { user, doc } = await render(seedSets);
    await user.pointer({
      keys: '[MouseRight]',
      target: sets().getByRole('button', { name: /^brand$/ }),
    });
    await user.click(await screen.findByRole('menuitem', { name: 'Move up' }));
    await waitFor(() =>
      expect([...doc.tokenStore.getSetOrder()]).toEqual(['brand', 'core']),
    );
  });
});

describe('Table left column — Themes', () => {
  it('creates the first theme group, then a Theme in it with every Set off', async () => {
    const { user, doc } = await render(seedSets);
    await user.click(themes().getByRole('button', { name: 'Add theme group' }));
    await user.type(screen.getByLabelText('New theme group name'), 'Mode');
    await user.keyboard('{Enter}');
    await waitFor(() =>
      expect(themes().getByRole('button', { name: 'Mode' })).toBeTruthy(),
    );

    await user.click(
      themes().getByRole('button', { name: 'Add theme to Mode' }),
    );
    await user.type(screen.getByLabelText('New theme name'), 'Light');
    await user.keyboard('{Enter}');

    await waitFor(() =>
      expect(themes().getByRole('button', { name: 'Light' })).toBeTruthy(),
    );
    const group = [...doc.tokenThemeStore.getGroups().values()][0]!;
    const light = doc.tokenThemeStore.getTokenTheme(group.themeIds[0]!)!;
    expect(light.sets.every((config) => config.status === 'disabled')).toBe(
      true,
    );
  });

  it('refuses an invalid name and keeps the field with the reason', async () => {
    const { user, doc } = await render(seedThemes);
    await user.click(themes().getByRole('button', { name: 'Add theme group' }));
    await user.type(screen.getByLabelText('New theme group name'), 'Mode');
    await user.keyboard('{Enter}');
    expect(await screen.findByText('“Mode” already exists')).toBeTruthy();
    expect(screen.getByLabelText('New theme group name')).toBeTruthy();
    expect(doc.tokenThemeStore.getGroups().size).toBe(1);
  });

  it('shows a Theme’s Sets when its row is clicked', async () => {
    const onShowTheme = vi.fn();
    const { user } = await render(seedThemes, {
      onShowTheme,
      shownThemeId: 'light',
    });
    const row = themes().getByRole('button', { name: 'Light' });
    expect(row.getAttribute('aria-pressed')).toBe('true');
    await user.click(row);
    expect(onShowTheme).toHaveBeenCalledWith('light');
  });

  it('renames and deletes a group from its menu, confirming the delete', async () => {
    const { user, doc } = await render(seedThemes);
    await user.pointer({
      keys: '[MouseRight]',
      target: themes().getByRole('button', { name: 'Mode' }),
    });
    await user.click(await screen.findByRole('menuitem', { name: 'Rename' }));
    const field = screen.getByLabelText('Theme group name');
    await user.clear(field);
    await user.type(field, 'Appearance');
    await user.keyboard('{Enter}');
    await waitFor(() =>
      expect(doc.tokenThemeStore.getGroup('mode')?.name).toBe('Appearance'),
    );

    await user.pointer({
      keys: '[MouseRight]',
      target: themes().getByRole('button', { name: 'Appearance' }),
    });
    await user.click(await screen.findByRole('menuitem', { name: 'Delete' }));
    const dialog = await screen.findByRole('dialog', {
      name: 'Delete theme group',
    });
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }));
    await waitFor(() =>
      expect(doc.tokenThemeStore.getGroup('mode')).toBeUndefined(),
    );
  });

  it('renames a group from its ⋯ button with the keyboard', async () => {
    const { user, doc } = await render(seedThemes);
    const more = themes().getByRole('button', {
      name: 'More actions for Mode',
    });
    more.focus();
    await user.keyboard('{Enter}');
    const rename = await screen.findByRole('menuitem', { name: 'Rename' });
    await waitFor(() => expect(document.activeElement).toBe(rename));
    await user.keyboard('{Enter}');
    const field = await screen.findByLabelText('Theme group name');
    await user.clear(field);
    await user.type(field, 'Appearance');
    await user.keyboard('{Enter}');
    await waitFor(() =>
      expect(doc.tokenThemeStore.getGroup('mode')?.name).toBe('Appearance'),
    );
  });

  it('abandons an empty new group or Theme when its field loses focus', async () => {
    const { user, doc } = await render(seedThemes);
    await user.click(themes().getByRole('button', { name: 'Add theme group' }));
    expect(screen.getByLabelText('New theme group name')).toBeTruthy();
    await user.click(document.body);
    await waitFor(() =>
      expect(screen.queryByLabelText('New theme group name')).toBeNull(),
    );

    await user.click(
      themes().getByRole('button', { name: 'Add theme to Mode' }),
    );
    expect(screen.getByLabelText('New theme name')).toBeTruthy();
    await user.click(document.body);
    await waitFor(() =>
      expect(screen.queryByLabelText('New theme name')).toBeNull(),
    );
    expect(doc.tokenThemeStore.getGroups().size).toBe(1);
    expect(screen.queryByText(/required|empty/i)).toBeNull();
  });

  it('keeps an emptied rename field open with its reason', async () => {
    const { user, doc } = await render(seedThemes);
    await user.pointer({
      keys: '[MouseRight]',
      target: themes().getByRole('button', { name: 'Mode' }),
    });
    await user.click(await screen.findByRole('menuitem', { name: 'Rename' }));
    await user.clear(screen.getByLabelText('Theme group name'));
    await user.click(document.body);
    const field = screen.getByLabelText('Theme group name');
    await waitFor(() => expect(field.getAttribute('aria-invalid')).toBe('true'));
    expect(doc.tokenThemeStore.getGroup('mode')?.name).toBe('Mode');
  });

  it('names the active Theme as active to assistive tech', async () => {
    await render((doc) => {
      seedThemes(doc);
      doc.tokenStore.setActiveTokenTheme('mode', 'light');
    });
    expect(
      themes().getByRole('button', { name: 'Light (active)' }),
    ).toBeTruthy();
  });

  it('starts the first group when Themes are requested in a file without any', async () => {
    useTokensPanelViewStore.getState().requestThemes();
    const { user } = await render(seedSets);
    const field = screen.getByLabelText('New theme group name');
    expect(document.activeElement).toBe(field);
    // The request is consumed on arrival, not when the field closes.
    expect(useTokensPanelViewStore.getState().themesRequested).toBe(false);
    await user.type(field, 'Mode');
    await user.keyboard('{Enter}');
    await waitFor(() =>
      expect(useTokensPanelViewStore.getState().themesRequested).toBe(false),
    );
  });

  it('focuses Add theme group when Themes are requested and groups exist', async () => {
    useTokensPanelViewStore.getState().requestThemes();
    await render(seedThemes);
    expect(document.activeElement).toBe(
      themes().getByRole('button', { name: 'Add theme group' }),
    );
    expect(useTokensPanelViewStore.getState().themesRequested).toBe(false);
  });

  it('does not reopen the name field on a later visit once a request was abandoned', async () => {
    useTokensPanelViewStore.getState().requestThemes();
    await render(seedSets);
    expect(screen.getByLabelText('New theme group name')).toBeTruthy();
    cleanup();
    await render(seedSets);
    expect(screen.queryByLabelText('New theme group name')).toBeNull();
  });
});
