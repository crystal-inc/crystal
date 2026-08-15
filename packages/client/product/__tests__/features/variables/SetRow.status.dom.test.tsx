import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SetRow } from '@/features/variables/manager/components/SetRow';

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
      status={status}
      onStatusChange={onStatusChange}
    />,
  );
  return { user, onRowClick, onStatusChange };
}

describe('SetRow status interactions', () => {
  afterEach(cleanup);

  it('left-clicking the status control toggles enabled to disabled without selecting the row', async () => {
    const { user, onRowClick, onStatusChange } = renderRow('enabled');

    await user.click(screen.getByRole('button', { name: 'Set status: Enabled' }));

    expect(onStatusChange).toHaveBeenCalledExactlyOnceWith('disabled');
    expect(onRowClick).not.toHaveBeenCalled();
  });

  it('left-clicking the row selects only and does not change status', async () => {
    const { user, onRowClick, onStatusChange } = renderRow('disabled');

    await user.click(screen.getByRole('button', { name: /Foundation/ }));

    expect(onRowClick).toHaveBeenCalledOnce();
    expect(onStatusChange).not.toHaveBeenCalled();
  });

  it('offers Reference only from the status context menu', async () => {
    const { user, onRowClick, onStatusChange } = renderRow('enabled');
    const status = screen.getByRole('button', { name: 'Set status: Enabled' });

    await user.pointer({ keys: '[MouseRight]', target: status });
    await user.click(await screen.findByRole('menuitem', { name: 'Reference only' }));

    expect(onStatusChange).toHaveBeenCalledExactlyOnceWith('reference-only');
    expect(onRowClick).not.toHaveBeenCalled();
  });
});
