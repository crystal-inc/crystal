import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ContextMenu } from '@repo/ui-kit/overlays';
import { SetRow } from '@/features/tokens/shared/components/SetRow';

function renderRow(status: 'enabled' | 'reference-only' | 'disabled') {
  const onRowClick = vi.fn();
  const onStatusChange = vi.fn();
  const user = userEvent.setup();
  render(
    <SetRow
      name="Foundation"
      selected={false}
      isRenaming={false}
      onRename={async () => true}
      onRenameDone={() => {}}
      onClick={onRowClick}
      control={{ kind: 'status', status, onChange: onStatusChange }}
    />,
  );
  return { user, onRowClick, onStatusChange };
}

describe('SetRow status interactions', () => {
  afterEach(cleanup);

  it('opens every status on click and writes the chosen one without selecting the row', async () => {
    const { user, onRowClick, onStatusChange } = renderRow('enabled');

    await user.click(screen.getByRole('button', { name: 'Status of Foundation: Enabled' }));
    // The status already shown is offered but disabled (ui-kit sets `disabled`).
    expect(screen.getByRole('menuitem', { name: 'Enabled' }).hasAttribute('disabled')).toBe(true);
    await user.click(screen.getByRole('menuitem', { name: 'Reference only' }));

    expect(onStatusChange).toHaveBeenCalledExactlyOnceWith('reference-only');
    expect(onRowClick).not.toHaveBeenCalled();
  });

  it('shows the short label and reaches Disabled by click', async () => {
    const { user, onStatusChange } = renderRow('reference-only');
    const control = screen.getByRole('button', { name: 'Status of Foundation: Reference only' });
    expect(control.textContent).toBe('Ref');

    await user.click(control);
    await user.click(screen.getByRole('menuitem', { name: 'Disabled' }));

    expect(onStatusChange).toHaveBeenCalledExactlyOnceWith('disabled');
  });

  it('left-clicking the row selects only and does not change status', async () => {
    const { user, onRowClick, onStatusChange } = renderRow('disabled');

    await user.click(screen.getByRole('button', { name: /^Foundation/ }));

    expect(onRowClick).toHaveBeenCalledOnce();
    expect(onStatusChange).not.toHaveBeenCalled();
  });

  /**
   * A row-level menu must wrap only the NAME button. A `ContextMenu` rendered
   * inside another one's trigger is read as a SUBMENU by the floating tree and
   * never opens, which would silently remove every status from every surface
   * that adds a row menu.
   */
  it('keeps the status menu reachable when a row-level menu wraps the row', async () => {
    const onStatusChange = vi.fn();
    const onRename = vi.fn();
    const user = userEvent.setup();
    render(
      <SetRow
        name='Foundation'
        selected={false}
        isRenaming={false}
        onRename={async () => true}
        onRenameDone={() => {}}
        onClick={() => {}}
        control={{ kind: 'status', status: 'enabled', onChange: onStatusChange }}
        menu={(nameButton) => (
          <ContextMenu>
            <ContextMenu.Trigger>{nameButton}</ContextMenu.Trigger>
            <ContextMenu.Content>
              <ContextMenu.Item onSelect={onRename}>Rename</ContextMenu.Item>
            </ContextMenu.Content>
          </ContextMenu>
        )}
      />,
    );

    await user.click(
      screen.getByRole('button', { name: 'Status of Foundation: Enabled' }),
    );
    await user.click(
      await screen.findByRole('menuitem', { name: 'Reference only' }),
    );

    expect(onStatusChange).toHaveBeenCalledExactlyOnceWith('reference-only');
    expect(onRename).not.toHaveBeenCalled();
  });

  it('opens the row-level menu from the name button', async () => {
    const onRename = vi.fn();
    const user = userEvent.setup();
    render(
      <SetRow
        name='Foundation'
        selected={false}
        isRenaming={false}
        onRename={async () => true}
        onRenameDone={() => {}}
        onClick={() => {}}
        control={{ kind: 'status', status: 'enabled', onChange: () => {} }}
        menu={(nameButton) => (
          <ContextMenu>
            <ContextMenu.Trigger>{nameButton}</ContextMenu.Trigger>
            <ContextMenu.Content>
              <ContextMenu.Item onSelect={onRename}>Rename</ContextMenu.Item>
            </ContextMenu.Content>
          </ContextMenu>
        )}
      />,
    );

    await user.pointer({
      keys: '[MouseRight]',
      target: screen.getByRole('button', { name: /^Foundation/ }),
    });
    await user.click(await screen.findByRole('menuitem', { name: 'Rename' }));

    expect(onRename).toHaveBeenCalledOnce();
  });
});
