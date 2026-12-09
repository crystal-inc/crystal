import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import type { WorkspaceDoc } from '@repo/workspace';
import { useActiveTokenSetStore } from '@/features/editor/core/stores/activeTokenSet';
import { useTokensPanelViewStore } from '@/features/editor/core/stores/tokensPanelView';
import { renderTokensPanel } from '../../_tokensPanelHarness';
import { getTestToken, setTestToken } from '../../../../_tokenTestUtils';

function seed(doc: WorkspaceDoc) {
  for (const [setId, setName, themeId, themeName, source] of [
    ['core', 'Core', 'light', 'Light', '#ffffffff'],
    ['dark', 'Dark colors', 'darkt', 'Dark', '#000000ff'],
  ] as const) {
    doc.tokenStore.addSet({ id: setId, name: setName, tokens: {} });
    setTestToken(doc.tokenStore, setId, 'bg', {
      name: 'bg',
      type: 'color',
      value: { type: 'color', source },
    });
    doc.tokenStore.addTokenTheme({
      id: themeId,
      name: themeName,
      groupId: 'mode',
      sets: [{ setId, status: 'enabled' }],
    });
  }
  doc.tokenStore.addTokenThemeGroup({
    id: 'mode',
    name: 'Mode',
    themeIds: ['light', 'darkt'],
  });
}
const view = () => within(screen.getByRole('group', { name: 'View' }));
afterEach(() => {
  cleanup();
  useActiveTokenSetStore.setState(useActiveTokenSetStore.getInitialState());
  useTokensPanelViewStore.setState(useTokensPanelViewStore.getInitialState());
});

describe('Tokens comparison Table', () => {
  it('switches between List and comparison Table', async () => {
    const { user } = await renderTokensPanel({ setup: seed });
    await user.click(view().getByRole('button', { name: 'Table' }));
    expect(screen.getByRole('table', { name: 'Tokens by Mode' })).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Token sets' })).toBeNull();
    await user.click(view().getByRole('button', { name: 'List' }));
    expect(screen.getByRole('region', { name: 'Tokens' })).toBeTruthy();
  });

  it('creates from Table using the shared editor with an explicit storage choice', async () => {
    useTokensPanelViewStore.getState().setView('table');
    const { user, doc } = await renderTokensPanel({ setup: seed });
    await user.click(screen.getByRole('button', { name: 'Add token' }));
    const dialog = screen.getByRole('dialog', { name: 'New Token' });
    await user.click(within(dialog).getByRole('radio', { name: 'Spacing' }));
    await user.type(within(dialog).getByLabelText('Name'), 'space.md');
    await user.type(within(dialog).getByLabelText('Value'), '16');
    await user.click(within(dialog).getByRole('button', { name: 'Create' }));
    await waitFor(() =>
      expect(getTestToken(doc.tokenStore, 'core', 'space.md')).toBeDefined(),
    );
  });

  it('creates in the inspected disabled set regardless of a legacy List filter', async () => {
    useTokensPanelViewStore.getState().openManagement();
    useActiveTokenSetStore.getState().filter('dark');
    const { user, doc } = await renderTokensPanel({
      setup: (doc) => {
        seed(doc);
        doc.tokenStore.setTokenSetStatus('core', 'disabled');
      },
    });
    await user.click(
      within(screen.getByRole('region', { name: 'Token sets' })).getByRole(
        'button',
        { name: 'Core' },
      ),
    );
    await user.click(screen.getByRole('button', { name: 'Add token' }));
    await user.type(
      screen.getByRole('textbox', { name: 'New token name' }),
      'extra',
    );
    await user.click(screen.getByRole('combobox', { name: 'New token type' }));
    await user.click(screen.getByRole('option', { name: 'Spacing' }));
    expect(
      screen
        .getByRole('textbox', { name: 'New token name' })
        .hasAttribute('aria-invalid'),
    ).toBe(false);
    expect(
      screen
        .getByRole('textbox', {
          name: 'New token value',
          description: 'Value cannot be empty',
        })
        .getAttribute('aria-invalid'),
    ).toBe('true');
    await user.type(
      screen.getByRole('textbox', { name: 'New token value' }),
      '16',
    );
    await user.keyboard('{Enter}');
    await waitFor(() =>
      expect(getTestToken(doc.tokenStore, 'core', 'extra')).toBeDefined(),
    );
    expect(getTestToken(doc.tokenStore, 'dark', 'extra')).toBeUndefined();
  });

  it('a canvas Themes request opens management and focuses Add theme', async () => {
    useTokensPanelViewStore.getState().requestThemes();
    await renderTokensPanel({ setup: seed });
    expect(screen.getByRole('region', { name: 'Manage' })).toBeTruthy();
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('button', { name: 'Add theme' }),
      ),
    );
  });
});
