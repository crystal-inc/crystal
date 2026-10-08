import { cleanup, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { UNGROUPED_TOKEN_THEME_GROUP_ID } from '@repo/engine/tokens';
import { ThemeCreationPane } from '@/features/tokens/panel/management/ThemeCreationPane';
import { renderWithDoc } from '../../../_test-utils';

afterEach(cleanup);

it('describes a refused theme name without broadcasting its field error', async () => {
  const { user } = await renderWithDoc(
    <ThemeCreationPane
      groupId={UNGROUPED_TOKEN_THEME_GROUP_ID}
      onCreated={() => undefined}
      onCancel={() => undefined}
    />,
  );
  const field = screen.getByRole('textbox', { name: 'New theme name' });
  await user.click(screen.getByRole('button', { name: 'Create theme' }));
  expect(field.getAttribute('aria-invalid')).toBe('true');
  const message = document.getElementById(
    field.getAttribute('aria-describedby')!,
  );
  expect(message?.textContent).toBeTruthy();
  expect(message?.getAttribute('aria-live')).toBe('off');
  expect(screen.queryByRole('alert')).toBeNull();
});

it.each([
  { name: '', reason: 'empty' },
  { name: 'Light', reason: 'duplicate' },
])(
  'returns button submit focus to a $reason theme name with its description ready',
  async ({ name }) => {
    const onCreated = vi.fn();
    const { user, doc } = await renderWithDoc(
      <ThemeCreationPane
        groupId={UNGROUPED_TOKEN_THEME_GROUP_ID}
        onCreated={onCreated}
        onCancel={() => undefined}
      />,
      {
        setup: (workspace) => {
          workspace.tokenStore.addTokenTheme({
            id: 'light',
            name: 'Light',
            groupId: UNGROUPED_TOKEN_THEME_GROUP_ID,
            sets: [],
          });
          workspace.tokenStore.addTokenThemeGroup({
            id: UNGROUPED_TOKEN_THEME_GROUP_ID,
            name: 'Themes',
            themeIds: ['light'],
          });
        },
      },
    );
    const field = screen.getByRole('textbox', { name: 'New theme name' });
    if (name) await user.type(field, name);
    let descriptionAtFocus: string | null = null;
    field.addEventListener('focus', () => {
      const descriptionId = field.getAttribute('aria-describedby');
      descriptionAtFocus = descriptionId
        ? (document.getElementById(descriptionId)?.textContent ?? null)
        : null;
    });
    await user.click(screen.getByRole('button', { name: 'Create theme' }));
    expect(document.activeElement).toBe(field);
    expect(descriptionAtFocus).toBeTruthy();
    expect(field.getAttribute('aria-invalid')).toBe('true');
    const description = document.getElementById(
      field.getAttribute('aria-describedby')!,
    );
    expect(description?.getAttribute('aria-live')).toBe('off');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(doc.tokenStore.getTokenThemes().size).toBe(1);
    expect(onCreated).not.toHaveBeenCalled();

    descriptionAtFocus = null;
    await user.click(screen.getByRole('button', { name: 'Create theme' }));
    expect(document.activeElement).toBe(field);
    expect(descriptionAtFocus).toBeTruthy();
  },
);

it('creates a corrected theme name with its selected sets', async () => {
  const onCreated = vi.fn();
  const { user, doc } = await renderWithDoc(
    <ThemeCreationPane
      groupId={UNGROUPED_TOKEN_THEME_GROUP_ID}
      onCreated={onCreated}
      onCancel={() => undefined}
    />,
    {
      setup: (workspace) => {
        workspace.tokenStore.addSet({ id: 'core', name: 'Core', tokens: {} });
      },
    },
  );
  await user.click(screen.getByRole('button', { name: 'Included' }));
  await user.click(screen.getByRole('button', { name: 'Create theme' }));
  const field = screen.getByRole('textbox', { name: 'New theme name' });
  await user.type(field, 'Dark');
  expect(field.getAttribute('aria-invalid')).toBeNull();
  expect(field.getAttribute('aria-describedby')).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Create theme' }));
  await waitFor(() => expect(doc.tokenStore.getTokenThemes().size).toBe(1));
  const theme = [...doc.tokenStore.getTokenThemes().values()][0]!;
  expect(theme.name).toBe('Dark');
  expect(theme.sets).toEqual([{ setId: 'core', status: 'enabled' }]);
  expect(doc.tokenStore.getActiveTokenThemes().size).toBe(0);
  expect(onCreated).toHaveBeenCalledExactlyOnceWith(theme.id);
});

it('keeps the refused draft available to cancel without creating a theme', async () => {
  const onCancel = vi.fn();
  const { user, doc } = await renderWithDoc(
    <ThemeCreationPane
      groupId={UNGROUPED_TOKEN_THEME_GROUP_ID}
      onCreated={() => undefined}
      onCancel={onCancel}
    />,
  );
  const field = screen.getByRole('textbox', { name: 'New theme name' });
  await user.type(field, 'bad/name');
  await user.click(screen.getByRole('button', { name: 'Create theme' }));
  expect(screen.getByDisplayValue('bad/name')).toBe(field);
  await user.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(onCancel).toHaveBeenCalledTimes(1);
  expect(doc.tokenStore.getTokenThemes().size).toBe(0);
});
