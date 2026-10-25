import { expect, it, vi } from 'vitest';
import { registerLocalCloseBarrier } from '../../src/host/localCloseBarrier';
it('waits for the live writer and coalesces repeated native close deliveries', async () => {
  let receive!: (payload: unknown) => void, release!: () => void;
  const blocked = new Promise<void>((resolve) => {
    release = resolve;
  });
  const drain = vi.fn(() => blocked);
  const invoke = vi.fn(async (command: string) =>
    command === 'local_close_arm'
      ? { owner: 'owner', pending: null }
      : undefined,
  );
  const dispose = await registerLocalCloseBarrier(
    {
      invoke,
      listen: async (listener) => {
        receive = listener;
        return () => {};
      },
    },
    drain,
  );
  receive({ owner: 'owner', ticket: 'close' });
  receive({ owner: 'owner', ticket: 'close' });
  await Promise.resolve();
  expect(drain).toHaveBeenCalledTimes(1);
  expect(invoke).not.toHaveBeenCalledWith(
    'local_close_complete',
    expect.anything(),
  );
  release();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(invoke).toHaveBeenCalledWith('local_close_complete', {
    owner: 'owner',
    ticket: 'close',
  });
  dispose();
});
it('cancels a failed close while retaining the guard, and ignores retired deliveries', async () => {
  let receive!: (payload: unknown) => void;
  const drain = vi.fn(async () => {
    throw Error('Disk full');
  });
  const invoke = vi.fn(async (command: string) =>
    command === 'local_close_arm' ? { owner: 'new', pending: null } : undefined,
  );
  const dispose = await registerLocalCloseBarrier(
    {
      invoke,
      listen: async (listener) => {
        receive = listener;
        return () => {};
      },
    },
    drain,
  );
  receive({ owner: 'old', ticket: 'stale' });
  expect(drain).not.toHaveBeenCalled();
  receive({ owner: 'new', ticket: 'failed' });
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(invoke).toHaveBeenCalledWith('local_close_cancel', {
    owner: 'new',
    ticket: 'failed',
  });
  expect(invoke).not.toHaveBeenCalledWith(
    'local_close_complete',
    expect.anything(),
  );
  dispose();
});
