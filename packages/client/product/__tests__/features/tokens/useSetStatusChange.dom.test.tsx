import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import type { TokenSetStatus } from '@repo/engine/tokens';
import type { WorkspaceDoc } from '@repo/workspace';
import { useSetStatusChange } from '@/features/tokens/shared/hooks';
import { renderWithDoc } from '../../_test-utils';

function Harness({ setId, next }: { setId: string; next: TokenSetStatus }) {
  const { change, confirmDialog } = useSetStatusChange();
  return (
    <>
      <button type='button' onClick={() => void change(setId, next)}>
        Change
      </button>
      {confirmDialog}
    </>
  );
}

function seed(active: boolean) {
  return (doc: WorkspaceDoc) => {
    doc.tokenStore.addSet({ id: 'core', name: 'core', tokens: {} });
    doc.tokenStore.addTokenTheme({
      id: 'light',
      name: 'Light',
      groupId: 'mode',
      sets: [{ setId: 'core', status: 'enabled' }],
    });
    doc.tokenStore.addTokenThemeGroup({
      id: 'mode',
      name: 'Mode',
      themeIds: ['light'],
    });
    if (active) doc.tokenStore.setActiveTokenTheme('mode', 'light');
  };
}

afterEach(cleanup);

describe('useSetStatusChange', () => {
  it('writes at once when no Theme is active', async () => {
    const { user, doc } = await renderWithDoc(
      <Harness setId='core' next='disabled' />,
      {
        setup: seed(false),
      },
    );
    const undoBefore = doc.undo.undoStackLength;
    await user.click(screen.getByRole('button', { name: 'Change' }));
    await waitFor(() =>
      expect(doc.tokenStore.getTokenSetStatus('core')).toBe('disabled'),
    );
    expect(
      screen.queryByRole('dialog', { name: 'Change set status' }),
    ).toBeNull();
    expect(doc.undo.undoStackLength).toBe(undoBefore + 1);
  });

  it('asks first while Themes are active, naming them', async () => {
    const { user } = await renderWithDoc(
      <Harness setId='core' next='disabled' />,
      {
        setup: seed(true),
      },
    );
    await user.click(screen.getByRole('button', { name: 'Change' }));
    const dialog = await screen.findByRole('dialog', {
      name: 'Change set status',
    });
    expect(dialog.textContent).toContain('Themes are active (Light)');
  });

  it('cancel writes nothing and keeps the active Themes', async () => {
    const { user, doc } = await renderWithDoc(
      <Harness setId='core' next='disabled' />,
      {
        setup: seed(true),
      },
    );
    const undoBefore = doc.undo.undoStackLength;
    await user.click(screen.getByRole('button', { name: 'Change' }));
    const dialog = await screen.findByRole('dialog', {
      name: 'Change set status',
    });
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() =>
      expect(
        screen.queryByRole('dialog', { name: 'Change set status' }),
      ).toBeNull(),
    );
    expect(doc.tokenStore.getTokenSetStatus('core')).toBe('enabled');
    expect(doc.tokenThemeStore.getActiveTokenThemes().get('mode')).toBe(
      'light',
    );
    expect(doc.undo.undoStackLength).toBe(undoBefore);
  });

  it('confirm writes once and clears the active Themes', async () => {
    const { user, doc } = await renderWithDoc(
      <Harness setId='core' next='disabled' />,
      {
        setup: seed(true),
      },
    );
    const undoBefore = doc.undo.undoStackLength;
    await user.click(screen.getByRole('button', { name: 'Change' }));
    const dialog = await screen.findByRole('dialog', {
      name: 'Change set status',
    });
    await user.click(
      within(dialog).getByRole('button', { name: 'Change status' }),
    );
    await waitFor(() =>
      expect(doc.tokenStore.getTokenSetStatus('core')).toBe('disabled'),
    );
    expect(doc.tokenThemeStore.getActiveTokenThemes().size).toBe(0);
    expect(doc.undo.undoStackLength).toBe(undoBefore + 1);
  });

  it('writes and asks nothing for the status the Set already shows', async () => {
    const { user, doc } = await renderWithDoc(
      <Harness setId='core' next='enabled' />,
      {
        setup: seed(true),
      },
    );
    const undoBefore = doc.undo.undoStackLength;
    await user.click(screen.getByRole('button', { name: 'Change' }));
    expect(
      screen.queryByRole('dialog', { name: 'Change set status' }),
    ).toBeNull();
    expect(doc.undo.undoStackLength).toBe(undoBefore);
  });
});
