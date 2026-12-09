import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import type { WorkspaceDoc } from '@repo/workspace';
import {
  useTokenThemeManagement,
  type TokenThemeManagement,
} from '@/features/tokens/themes/hooks/useTokenThemeManagement';
import { renderWithDoc } from '../../_test-utils';

let api: TokenThemeManagement;
const capture = (management: TokenThemeManagement) => {
  api = management;
};
function Harness({
  onRender,
}: {
  onRender: (management: TokenThemeManagement) => void;
}) {
  const management = useTokenThemeManagement();
  onRender(management);
  return <>{management.confirmDialog}</>;
}

function seed(doc: WorkspaceDoc) {
  doc.tokenStore.addSet({ id: 'core', name: 'core', tokens: {} });
  doc.tokenStore.addSet({ id: 'brand', name: 'brand', tokens: {} });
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

afterEach(cleanup);

describe('useTokenThemeManagement', () => {
  it('creates a group and a Theme in it with every Set off', async () => {
    const { doc } = await renderWithDoc(<Harness onRender={capture} />, {
      setup: seed,
    });
    let groupId: string | null = null;
    await act(async () => {
      groupId = await api.createGroup('Brand');
    });
    expect(groupId).not.toBeNull();
    let themeId: string | null = null;
    await act(async () => {
      themeId = await api.createTheme(groupId!, 'Acme');
    });
    const theme = doc.tokenThemeStore.getTokenTheme(themeId!);
    expect(theme?.sets.every((config) => config.status === 'disabled')).toBe(
      true,
    );
    expect(doc.tokenThemeStore.getGroup(groupId!)?.themeIds).toEqual([themeId]);
  });

  it('refuses an invalid or duplicate name before writing', async () => {
    const { doc } = await renderWithDoc(<Harness onRender={capture} />, {
      setup: seed,
    });
    expect(api.groupNameError('Mode')).toBe('“Mode” already exists');
    expect(api.groupNameError('Mode', 'mode')).toBeNull();
    expect(api.themeNameError('mode', 'Light')).toBe('“Light” already exists');
    const undoBefore = doc.undo.undoStackLength;
    let created: string | null = 'unset';
    await act(async () => {
      created = await api.createGroup('a/b');
    });
    expect(created).toBeNull();
    expect(doc.undo.undoStackLength).toBe(undoBefore);
  });

  it('treats keeping a group’s or Theme’s name as done, writing nothing', async () => {
    const { doc } = await renderWithDoc(<Harness onRender={capture} />, {
      setup: seed,
    });
    const undoBefore = doc.undo.undoStackLength;
    let group = false;
    let theme = false;
    await act(async () => {
      group = await api.renameGroup('mode', ' Mode ');
      theme = await api.renameTheme('light', 'Light');
    });
    expect(group).toBe(true);
    expect(theme).toBe(true);
    expect(doc.undo.undoStackLength).toBe(undoBefore);
  });

  it('writes one Set’s membership as the whole list, in one undo step', async () => {
    const { doc } = await renderWithDoc(<Harness onRender={capture} />, {
      setup: seed,
    });
    const undoBefore = doc.undo.undoStackLength;
    await act(async () => {
      await api.setMembership('light', 'brand', 'reference-only');
    });
    expect(doc.tokenThemeStore.getTokenTheme('light')?.sets).toEqual([
      { setId: 'core', status: 'disabled' },
      { setId: 'brand', status: 'reference-only' },
    ]);
    expect(doc.undo.undoStackLength).toBe(undoBefore + 1);
  });

  it('asks before deleting a Theme, keeping it when cancelled', async () => {
    const { user, doc } = await renderWithDoc(<Harness onRender={capture} />, {
      setup: seed,
    });
    let pending!: Promise<boolean>;
    act(() => {
      pending = api.deleteTheme('light');
    });
    const dialog = await screen.findByRole('dialog', { name: 'Delete theme' });
    expect(dialog.textContent).toContain('Delete theme “Light”?');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(await pending).toBe(false);
    expect(doc.tokenThemeStore.getTokenTheme('light')).toBeDefined();
  });

  it('deletes a group once confirmed, naming how many Themes go with it', async () => {
    const { user, doc } = await renderWithDoc(<Harness onRender={capture} />, {
      setup: seed,
    });
    act(() => {
      void api.deleteGroup('mode');
    });
    const dialog = await screen.findByRole('dialog', {
      name: 'Delete theme group',
    });
    expect(dialog.textContent).toContain(
      'Delete theme group “Mode” and its 1 theme?',
    );
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }));
    await waitFor(() =>
      expect(doc.tokenThemeStore.getGroup('mode')).toBeUndefined(),
    );
  });
});
