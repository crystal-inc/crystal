/**
 * The Tokens panel "Table" (spec §6) composed into the panel: the List | Table
 * switch, the header row that folds the left column, searches and picks the
 * columns, "+ Token" as a new row, and "Set up themes" / a Themes request
 * landing in the Table's Themes area.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import type { WorkspaceDoc } from '@repo/workspace';
import { useActiveTokenSetStore } from '@/features/editor/core/stores/activeTokenSet';
import { useTokensPanelViewStore } from '@/features/editor/core/stores/tokensPanelView';
import { renderTokensPanel } from '../../_tokensPanelHarness';
import { getTestToken, setTestToken } from '../../../../_tokenTestUtils';

function seed(doc: WorkspaceDoc) {
  doc.tokenStore.addSet({ id: 'core', name: 'Core', tokens: {} });
  doc.tokenStore.addSet({ id: 'dark', name: 'Dark colors', tokens: {} });
  setTestToken(doc.tokenStore, 'core', 'bg', {
    name: 'bg',
    type: 'color',
    value: { type: 'color', source: '#ffffffff' },
  });
  setTestToken(doc.tokenStore, 'dark', 'bg', {
    name: 'bg',
    type: 'color',
    value: { type: 'color', source: '#000000ff' },
  });
  doc.tokenStore.addTokenTheme({
    id: 'light',
    name: 'Light',
    groupId: 'mode',
    sets: [{ setId: 'core', status: 'enabled' }],
  });
  doc.tokenStore.addTokenTheme({
    id: 'darkt',
    name: 'Dark',
    groupId: 'mode',
    sets: [{ setId: 'dark', status: 'enabled' }],
  });
  doc.tokenStore.addTokenThemeGroup({
    id: 'mode',
    name: 'Mode',
    themeIds: ['light', 'darkt'],
  });
}
function seedWithoutThemes(doc: WorkspaceDoc) {
  doc.tokenStore.addSet({ id: 'core', name: 'Core', tokens: {} });
  setTestToken(doc.tokenStore, 'core', 'bg', {
    name: 'bg',
    type: 'color',
    value: { type: 'color', source: '#ffffffff' },
  });
}
const view = () => within(screen.getByRole('group', { name: 'View' }));

afterEach(() => {
  cleanup();
  useActiveTokenSetStore.setState(useActiveTokenSetStore.getInitialState());
  useTokensPanelViewStore.setState(useTokensPanelViewStore.getInitialState());
});

describe('Tokens panel — Table', () => {
  it('switches between List and Table', async () => {
    const { user } = await renderTokensPanel({ setup: seed });
    await user.click(view().getByRole('button', { name: 'Table' }));
    expect(screen.getByRole('region', { name: 'Token table' })).toBeTruthy();
    expect(
      screen.getByRole('complementary', { name: 'Sets and themes' }),
    ).toBeTruthy();
    expect(screen.getByRole('table', { name: 'Tokens in Core' })).toBeTruthy();
    expect(screen.queryByRole('combobox', { name: 'Set filter' })).toBeNull();

    await user.click(view().getByRole('button', { name: 'List' }));
    expect(screen.getByRole('region', { name: 'Tokens' })).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Token table' })).toBeNull();
  });

  it('folds the left column away and back', async () => {
    useTokensPanelViewStore.getState().setView('table');
    const { user } = await renderTokensPanel({ setup: seed });
    await user.click(
      screen.getByRole('button', { name: 'Hide sets and themes' }),
    );
    expect(
      screen.queryByRole('complementary', { name: 'Sets and themes' }),
    ).toBeNull();
    await user.click(
      screen.getByRole('button', { name: 'Show sets and themes' }),
    );
    expect(
      screen.getByRole('complementary', { name: 'Sets and themes' }),
    ).toBeTruthy();
  });

  it('switches Columns to a Theme group and back', async () => {
    useTokensPanelViewStore.getState().setView('table');
    const { user } = await renderTokensPanel({ setup: seed });
    await user.click(screen.getByRole('combobox', { name: 'Columns' }));
    await user.click(
      await screen.findByRole('option', { name: 'Columns: Mode' }),
    );
    expect(
      await screen.findByRole('table', { name: 'Tokens by Mode' }),
    ).toBeTruthy();
    await user.click(screen.getByRole('combobox', { name: 'Columns' }));
    await user.click(
      await screen.findByRole('option', { name: 'Columns: Value' }),
    );
    expect(
      await screen.findByRole('table', { name: 'Tokens in Core' }),
    ).toBeTruthy();
  });

  it('adds a new row from + Token in Table view', async () => {
    useTokensPanelViewStore.getState().setView('table');
    const { user } = await renderTokensPanel({ setup: seed });
    await user.click(screen.getByRole('button', { name: 'Add token' }));
    expect(
      screen.getByRole('combobox', { name: 'New token type' }),
    ).toBeTruthy();
    expect(document.activeElement).toBe(
      screen.getByRole('textbox', { name: 'New token name' }),
    );
  });

  it('creates a composite from the Table in the Table’s Set, not the List filter’s', async () => {
    useTokensPanelViewStore.getState().setView('table');
    // The List is narrowed to another Set; the Table shows Core.
    useActiveTokenSetStore.getState().filter('dark');
    const { user, doc } = await renderTokensPanel({ setup: seed });
    expect(screen.getByRole('table', { name: 'Tokens in Core' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Add token' }));
    await user.click(screen.getByRole('combobox', { name: 'New token type' }));
    await user.click(await screen.findByRole('option', { name: 'Typography' }));
    const dialog = await screen.findByRole('dialog', { name: 'New Token' });
    const field = async (label: string, value: string) => {
      const input = within(dialog).getByLabelText(label);
      await user.click(input);
      await user.clear(input);
      await user.keyboard(value);
    };
    await field('Name', 'heading');
    await field('Font family', 'Inter');
    await field('Font size', '16');
    await field('Font weight', '400');
    await field('Line height', '24');
    await field('Letter spacing', '0');
    await user.click(within(dialog).getByRole('button', { name: 'Create' }));

    await waitFor(() =>
      expect(getTestToken(doc.tokenStore, 'core', 'heading')?.type).toBe(
        'typography',
      ),
    );
    expect(getTestToken(doc.tokenStore, 'dark', 'heading')).toBeUndefined();
  });

  it('shows a Theme’s Sets, and a Set’s tokens again on a Set click', async () => {
    useTokensPanelViewStore.getState().setView('table');
    const { user } = await renderTokensPanel({ setup: seed });
    const themes = within(screen.getByRole('region', { name: 'Token themes' }));
    await user.click(themes.getByRole('button', { name: 'Light' }));
    expect(screen.getByRole('region', { name: 'Sets in Light' })).toBeTruthy();
    const sets = within(screen.getByRole('region', { name: 'Token sets' }));
    await user.click(sets.getByRole('button', { name: /^Dark colors$/ }));
    expect(
      screen.getByRole('table', { name: 'Tokens in Dark colors' }),
    ).toBeTruthy();
  });

  it('returns to the table when the shown Theme is deleted', async () => {
    useTokensPanelViewStore.getState().setView('table');
    const { user, doc } = await renderTokensPanel({ setup: seed });
    await user.click(
      within(screen.getByRole('region', { name: 'Token themes' })).getByRole(
        'button',
        { name: 'Light' },
      ),
    );
    act(() => {
      doc.tokenStore.removeTokenTheme('light');
    });
    await waitFor(() =>
      expect(
        screen.getByRole('table', { name: 'Tokens in Core' }),
      ).toBeTruthy(),
    );
  });

  it('a Themes request with groups present focuses Add theme group', async () => {
    // The canvas card's "Edit themes" asks for Themes before the panel opens.
    useTokensPanelViewStore.getState().requestThemes();
    await renderTokensPanel({ setup: seed });
    expect(screen.getByRole('region', { name: 'Token table' })).toBeTruthy();
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('button', { name: 'Add theme group' }),
      ),
    );
  });

  it('Set up themes opens the Table on a new theme group', async () => {
    const { user } = await renderTokensPanel({ setup: seedWithoutThemes });
    await user.click(screen.getByRole('button', { name: 'Set up themes' }));
    expect(screen.getByRole('region', { name: 'Token table' })).toBeTruthy();
    const field = await screen.findByLabelText('New theme group name');
    await waitFor(() => expect(document.activeElement).toBe(field));
  });
});
