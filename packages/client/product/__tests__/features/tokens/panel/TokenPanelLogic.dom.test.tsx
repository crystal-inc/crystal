import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TokenLiveEditSession } from '@/features/editor/core/workspace/projections/TokenLiveEditProjection';
import type { WorkspaceDoc } from '@repo/workspace';
import { useActiveTokenSetStore } from '@/features/editor/core/stores/activeTokenSet';
import { useTokensPanelViewStore } from '@/features/editor/core/stores/tokensPanelView';
import { renderTokensPanel } from '../_tokensPanelHarness';
import { addTestSet } from '../../../_tokenTestUtils';

function seed(doc: WorkspaceDoc) {
  addTestSet(doc.tokenStore, {
    id: 'core',
    name: 'Core',
    tokens: {
      'spacing.md': {
        name: 'spacing.md',
        type: 'spacing',
        value: { type: 'spacing', source: '16' },
      },
    },
  });
  for (const [id, name, source] of [
    ['light', 'UI/Light', '#ffffffff'],
    ['dark', 'UI/Dark', '#111111ff'],
  ] as const) {
    addTestSet(doc.tokenStore, {
      id,
      name,
      tokens: {
        'color.background': {
          name: 'color.background',
          type: 'color',
          value: { type: 'color', source },
        },
      },
    });
    doc.tokenStore.addTokenTheme({
      id: `${id}-theme`,
      name: id === 'light' ? 'Light' : 'Dark',
      groupId: 'appearance',
      sets: [
        { setId: 'core', status: 'enabled' },
        { setId: id, status: 'enabled' },
      ],
    });
  }
  doc.tokenStore.addTokenThemeGroup({
    id: 'appearance',
    name: 'Appearance',
    themeIds: ['light-theme', 'dark-theme'],
  });
  doc.tokenStore.setActiveTokenTheme('appearance', 'light-theme');
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  useActiveTokenSetStore.setState(useActiveTokenSetStore.getInitialState());
  useTokensPanelViewStore.setState(useTokensPanelViewStore.getInitialState());
});

describe('Token panel task navigation', () => {
  it('shows all effective tokens even after a set was inspected', async () => {
    useActiveTokenSetStore.getState().filter('light');
    await renderTokensPanel({ setup: seed });
    expect(screen.getByRole('button', { name: /^md/ })).toBeTruthy();
    expect(screen.queryByRole('group', { name: 'Set filter' })).toBeNull();
  });

  it('inspects a disabled set in management without changing the active theme', async () => {
    const { user, doc } = await renderTokensPanel({ setup: seed });
    const before = doc.undo.undoStackLength;
    await user.click(screen.getByRole('button', { name: 'Manage' }));
    const sets = within(screen.getByRole('region', { name: 'Token sets' }));
    await user.click(sets.getByRole('button', { name: 'Dark' }));
    expect(
      screen.getByRole('table', { name: 'Tokens in UI/Dark' }),
    ).toBeTruthy();
    expect(doc.tokenStore.getActiveTokenThemes().get('appearance')).toBe(
      'light-theme',
    );
    expect(doc.undo.undoStackLength).toBe(before);
    await user.click(screen.getByRole('button', { name: 'Back to Manage' }));
    await user.click(screen.getByRole('button', { name: 'Back to tokens' }));
    expect(screen.getByRole('button', { name: /^md/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^background/ })).toBeTruthy();
  });

  it('opens Table directly on Light and Dark comparison without management controls', async () => {
    const { user } = await renderTokensPanel({ setup: seed });
    await user.click(
      within(screen.getByRole('group', { name: 'View' })).getByRole('button', {
        name: 'Table',
      }),
    );
    const table = screen.getByRole('table', { name: 'Tokens by Appearance' });
    expect(
      within(table).getByRole('columnheader', { name: 'Light' }),
    ).toBeTruthy();
    expect(
      within(table).getByRole('columnheader', { name: 'Dark' }),
    ).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Token sets' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Manage' }));
    await user.click(screen.getByRole('button', { name: 'Back to tokens' }));
    expect(
      screen.getByRole('table', { name: 'Tokens by Appearance' }),
    ).toBeTruthy();
  });

  it('shows shared and theme-specific edit scope', async () => {
    const { user } = await renderTokensPanel({ setup: seed });
    await user.click(screen.getByRole('button', { name: /^md/ }));
    let dialog = screen.getByRole('dialog', { name: 'Edit Token' });
    expect(within(dialog).getByText('Stored in set')).toBeTruthy();
    expect(within(dialog).getByLabelText('Changes affect').textContent).toBe(
      'Light and Dark',
    );
    await user.click(
      within(dialog).getByRole('button', { name: 'Close token editor' }),
    );
    await user.click(screen.getByRole('button', { name: /^background/ }));
    dialog = screen.getByRole('dialog', { name: 'Edit Token' });
    expect(within(dialog).getByLabelText('Changes affect').textContent).toBe(
      'Light',
    );
  });

  it('leaves a removed management detail usable', async () => {
    const { user, doc } = await renderTokensPanel({ setup: seed });
    await user.click(screen.getByRole('button', { name: 'Manage' }));
    await user.click(
      within(screen.getByRole('region', { name: 'Token themes' })).getByRole(
        'button',
        { name: /^Light/ },
      ),
    );
    act(() => doc.tokenStore.removeTokenTheme('light-theme'));
    await waitFor(() =>
      expect(screen.getByRole('region', { name: 'Token sets' })).toBeTruthy(),
    );
  });
});

describe('Token edit impact', () => {
  it('excludes a theme where another set overrides the edited token', async () => {
    const { user } = await renderTokensPanel({
      setup: (doc) => {
        seed(doc);
        addTestSet(doc.tokenStore, {
          id: 'override',
          name: 'Override',
          tokens: {
            'spacing.md': {
              name: 'spacing.md',
              type: 'spacing',
              value: { type: 'spacing', source: '24' },
            },
          },
        });
        doc.tokenStore.updateTokenTheme('dark-theme', {
          sets: [
            { setId: 'core', status: 'enabled' },
            { setId: 'dark', status: 'enabled' },
            { setId: 'override', status: 'enabled' },
          ],
        });
      },
    });
    await user.click(screen.getByRole('button', { name: /^md/ }));
    expect(
      within(screen.getByRole('dialog', { name: 'Edit Token' })).getByLabelText(
        'Changes affect',
      ).textContent,
    ).toBe('Light');
  });

  it('includes reference-only foundations used by an enabled alias', async () => {
    const { user } = await renderTokensPanel({
      setup: (doc) => {
        seed(doc);
        addTestSet(doc.tokenStore, {
          id: 'aliases',
          name: 'Aliases',
          tokens: {
            'spacing.button': {
              name: 'spacing.button',
              type: 'spacing',
              value: { type: 'spacing', source: '{spacing.md}' },
            },
          },
        });
        for (const [themeId, setId] of [
          ['light-theme', 'light'],
          ['dark-theme', 'dark'],
        ] as const)
          doc.tokenStore.updateTokenTheme(themeId, {
            sets: [
              { setId: 'core', status: 'reference-only' },
              { setId, status: 'enabled' },
              { setId: 'aliases', status: 'enabled' },
            ],
          });
      },
    });
    await user.click(screen.getByRole('button', { name: 'Manage' }));
    await user.click(
      within(screen.getByRole('region', { name: 'Token sets' })).getByRole(
        'button',
        { name: 'Core' },
      ),
    );
    await user.click(
      screen.getByRole('button', { name: 'Value of spacing.md' }),
    );
    expect(screen.getByLabelText('Changes affect').textContent).toBe(
      'Light and Dark',
    );
  });
});

describe('Theme creation configuration', () => {
  it('chooses memberships before saving a new theme without switching the active theme', async () => {
    const { user, doc } = await renderTokensPanel({ setup: seed });
    const before = doc.undo.undoStackLength;
    await user.click(screen.getByRole('button', { name: 'Add theme' }));
    const name = screen.getByRole('textbox', { name: 'New theme name' });
    await user.type(name, 'Contrast');
    const core = within(screen.getByRole('group', { name: 'Core membership' }));
    expect(
      core
        .getByRole('button', { name: 'Included' })
        .getAttribute('aria-pressed'),
    ).toBe('true');
    const light = within(
      screen.getByRole('group', { name: 'UI/Light membership' }),
    );
    await user.click(light.getByRole('button', { name: 'Off' }));
    await user.click(
      within(
        screen.getByRole('group', { name: 'UI/Dark membership' }),
      ).getByRole('button', { name: 'Included' }),
    );
    await user.click(screen.getByRole('button', { name: 'Create theme' }));
    await waitFor(() =>
      expect(
        [...doc.tokenStore.getTokenThemes().values()].find(
          (theme) => theme.name === 'Contrast',
        ),
      ).toBeDefined(),
    );
    const created = [...doc.tokenStore.getTokenThemes().values()].find(
      (theme) => theme.name === 'Contrast',
    )!;
    expect(created.sets).toEqual([
      { setId: 'core', status: 'enabled' },
      { setId: 'light', status: 'disabled' },
      { setId: 'dark', status: 'enabled' },
    ]);
    expect(doc.tokenStore.getActiveTokenThemes().get('appearance')).toBe(
      'light-theme',
    );
    expect(doc.undo.undoStackLength).toBe(before + 1);
    await act(async () => doc.undo.undoAsync());
    expect(doc.tokenStore.getTokenThemes().has(created.id)).toBe(false);
  });
});

describe('Management completeness', () => {
  it('configures set membership when creating a theme from management', async () => {
    const { user, doc } = await renderTokensPanel({ setup: seed });
    await user.click(screen.getByRole('button', { name: 'Manage' }));
    await user.click(
      screen.getByRole('button', { name: 'Add theme to Appearance' }),
    );
    await user.type(
      screen.getByRole('textbox', { name: 'New theme name' }),
      'Contrast',
    );
    await user.click(
      within(
        screen.getByRole('group', { name: 'UI/Light membership' }),
      ).getByRole('button', { name: 'Off' }),
    );
    await user.click(
      within(
        screen.getByRole('group', { name: 'UI/Dark membership' }),
      ).getByRole('button', { name: 'Included' }),
    );
    await user.click(screen.getByRole('button', { name: 'Create theme' }));
    await waitFor(() =>
      expect(
        [...doc.tokenStore.getTokenThemes().values()].find(
          (theme) => theme.name === 'Contrast',
        )?.sets,
      ).toEqual([
        { setId: 'core', status: 'enabled' },
        { setId: 'light', status: 'disabled' },
        { setId: 'dark', status: 'enabled' },
      ]),
    );
    expect(doc.tokenStore.getActiveTokenThemes().get('appearance')).toBe(
      'light-theme',
    );
  });

  it('duplicates and deletes tokens in a disabled set', async () => {
    const { user, doc } = await renderTokensPanel({ setup: seed });
    await user.click(screen.getByRole('button', { name: 'Manage' }));
    await user.click(
      within(screen.getByRole('region', { name: 'Token sets' })).getByRole(
        'button',
        { name: 'Dark' },
      ),
    );
    await user.click(
      screen.getByRole('button', { name: 'Actions for color.background' }),
    );
    await user.click(screen.getByRole('menuitem', { name: 'Duplicate' }));
    await waitFor(() =>
      expect(doc.tokenStore.getSet('dark')?.tokens.size).toBe(2),
    );
    await user.click(
      screen.getByRole('button', { name: 'Actions for color.background' }),
    );
    await user.click(screen.getByRole('menuitem', { name: 'Delete' }));
    await user.click(
      within(screen.getByRole('dialog', { name: 'Delete Token' })).getByRole(
        'button',
        { name: 'Delete' },
      ),
    );
    await waitFor(() =>
      expect(
        doc.tokenStore.getTokenAtPath('dark', 'color.background').kind,
      ).toBe('Missing'),
    );
    expect(doc.tokenStore.getActiveTokenThemes().get('appearance')).toBe(
      'light-theme',
    );
  });

  it('offers group operations for tokens in a disabled set', async () => {
    const { user, doc } = await renderTokensPanel({ setup: seed });
    await user.click(screen.getByRole('button', { name: 'Manage' }));
    await user.click(
      within(screen.getByRole('region', { name: 'Token sets' })).getByRole(
        'button',
        { name: 'Dark' },
      ),
    );
    await user.click(
      screen.getByRole('button', { name: 'Actions for group color' }),
    );
    await user.click(screen.getByRole('menuitem', { name: 'Duplicate' }));
    await waitFor(() =>
      expect(doc.tokenStore.getSet('dark')?.tokens.size).toBe(2),
    );
  });

  it('keeps a cell draft and its error when navigation encounters a pending failed save', async () => {
    const { user, doc } = await renderTokensPanel({ setup: seed });
    await user.click(screen.getByRole('button', { name: 'Manage' }));
    await user.click(
      within(screen.getByRole('region', { name: 'Token sets' })).getByRole(
        'button',
        { name: 'Core' },
      ),
    );
    await user.click(
      screen.getByRole('button', { name: 'Value of spacing.md' }),
    );
    const input = screen.getByRole('textbox', { name: 'Value of spacing.md' });
    await user.clear(input);
    await user.type(input, '32');
    let rejectSave!: (error: Error) => void;
    const pending = new Promise<void>((_, reject) => {
      rejectSave = reject;
    });
    const commit = vi
      .spyOn(TokenLiveEditSession.prototype, 'commit')
      .mockReturnValueOnce(pending)
      .mockRejectedValueOnce(new Error('Persistence still unavailable'));
    await user.click(screen.getByRole('button', { name: 'Back to Manage' }));
    expect(commit).toHaveBeenCalledOnce();
    expect(screen.getByRole('table', { name: 'Tokens in Core' })).toBeTruthy();
    await act(async () => rejectSave(new Error('Persistence unavailable')));
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe(
        'Could not save Token',
      ),
    );
    const retained = screen.getByRole('textbox', {
      name: 'Value of spacing.md',
    });
    expect(retained instanceof HTMLInputElement ? retained.value : null).toBe(
      '32',
    );
    expect(screen.queryByRole('region', { name: 'Token sets' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Back to Manage' }));
    expect(
      screen.getByRole('textbox', { name: 'Value of spacing.md' }),
    ).toBeTruthy();
    await user.click(
      screen.getByRole('textbox', { name: 'Value of spacing.md' }),
    );
    await user.keyboard('{Enter}');
    await waitFor(() =>
      expect(
        doc.tokenStore.getSet('core')?.tokens.values().next().value?.value,
      ).toEqual({ type: 'spacing', source: '32' }),
    );
    await user.click(screen.getByRole('button', { name: 'Back to Manage' }));
    expect(screen.getByRole('region', { name: 'Token sets' })).toBeTruthy();
  });
});

it('keeps the active theme when switching would abandon a pending failed cell save', async () => {
  const { user, doc } = await renderTokensPanel({ setup: seed });
  await user.click(
    within(screen.getByRole('group', { name: 'View' })).getByRole('button', {
      name: 'Table',
    }),
  );
  await user.click(
    screen.getByRole('button', { name: 'Light value of spacing.md' }),
  );
  const input = screen.getByRole('textbox', {
    name: 'Light value of spacing.md',
  });
  await user.clear(input);
  await user.type(input, '32');
  let rejectSave!: (error: Error) => void;
  const pending = new Promise<void>((_, reject) => {
    rejectSave = reject;
  });
  vi.spyOn(TokenLiveEditSession.prototype, 'commit').mockReturnValueOnce(
    pending,
  );
  await user.click(
    within(screen.getByRole('group', { name: 'Themes' })).getByRole('button', {
      name: 'Dark',
    }),
  );
  expect(doc.tokenStore.getActiveTokenThemes().get('appearance')).toBe(
    'light-theme',
  );
  await act(async () => rejectSave(new Error('Persistence unavailable')));
  await waitFor(() =>
    expect(screen.getByRole('alert').textContent).toBe('Could not save Token'),
  );
  expect(doc.tokenStore.getActiveTokenThemes().get('appearance')).toBe(
    'light-theme',
  );
});
