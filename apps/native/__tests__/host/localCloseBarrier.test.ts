import { expect, it, vi } from 'vitest';
import {
  type CloseProgress,
  registerLocalCloseBarrier,
} from '../../src/host/localCloseBarrier';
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
    { beforeClose: vi.fn(), drain },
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
    { beforeClose: vi.fn(), drain },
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

it('drains before unregistering without preparing a close, and unregisters only once', async () => {
  let finishWriting!: () => void;
  const writing = new Promise<void>((resolve) => {
    finishWriting = resolve;
  });
  const beforeClose = vi.fn();
  const drain = vi.fn(() => writing);
  const stop = vi.fn();
  const invoke = vi.fn(async (command: string) =>
    command === 'local_close_arm'
      ? { owner: 'owner', pending: null }
      : undefined,
  );
  const release = await registerLocalCloseBarrier(
    { invoke, listen: async () => stop },
    { beforeClose, drain },
  );
  release();
  release();
  await Promise.resolve();
  expect(beforeClose).not.toHaveBeenCalled();
  expect(stop).toHaveBeenCalledOnce();
  expect(drain).toHaveBeenCalledOnce();
  expect(invoke).not.toHaveBeenCalledWith(
    'local_close_disarm',
    expect.anything(),
  );
  finishWriting();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(invoke).toHaveBeenCalledWith('local_close_disarm', { owner: 'owner' });
});

it('drains a quit delivered after native arm but before its reply reaches the page', async () => {
  let receive!: (payload: unknown) => void;
  const beforeClose = vi.fn();
  const drain = vi.fn(async () => {});
  const intent = { owner: 'new', ticket: 'quit' };
  const invoke = vi.fn(async (command: string) => {
    if (command === 'local_close_arm') {
      receive(intent);
      receive({ owner: 'old', ticket: 'retired' });
      return { owner: 'new', pending: null };
    }
  });
  const dispose = await registerLocalCloseBarrier(
    {
      invoke,
      listen: async (listener) => {
        receive = listener;
        return () => {};
      },
    },
    { beforeClose, drain },
  );
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(beforeClose).toHaveBeenCalledOnce();
  expect(drain).toHaveBeenCalledOnce();
  expect(invoke).toHaveBeenCalledWith('local_close_complete', intent);
  dispose();
});

it('acknowledges once before teardown and reports actual write progress only while draining', async () => {
  const progress: CloseProgress = {};
  const calls: string[] = [];
  let receive!: (value: unknown) => void;
  let finish!: () => void;
  const writing = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const dispose = await registerLocalCloseBarrier(
    {
      invoke: async (name) => {
        if (name === 'local_close_arm') return { owner: 'main' };
        calls.push(name);
      },
      listen: async (listener) => {
        receive = listener;
        return () => {};
      },
    },
    { beforeClose: () => calls.push('before'), drain: () => writing },
    progress,
  );
  const intent = { owner: 'main', ticket: 'quit' };
  receive(intent);
  receive(intent);
  await Promise.resolve();
  expect(calls).toEqual(['local_close_progress', 'before']);
  progress.report?.();
  finish();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(calls).toEqual([
    'local_close_progress',
    'before',
    'local_close_progress',
    'local_close_complete',
  ]);
  expect(progress.report).toBeUndefined();
  dispose();
});

it('cancels a known failed save even after the page stops listening', async () => {
  let receive!: (value: unknown) => void;
  let reject!: (error: Error) => void;
  const writing = new Promise<void>((_, fail) => {
    reject = fail;
  });
  const invoke = vi.fn(async (command: string) =>
    command === 'local_close_arm' ? { owner: 'main' } : undefined,
  );
  const failed = vi.fn();
  const dispose = await registerLocalCloseBarrier(
    {
      invoke,
      listen: async (listener) => {
        receive = listener;
        return () => {};
      },
    },
    { beforeClose: vi.fn(), drain: () => writing, failed },
  );
  const intent = { owner: 'main', ticket: 'quit' };
  receive(intent);
  await Promise.resolve();
  dispose();
  reject(new Error('DISK_FULL'));
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(invoke).toHaveBeenCalledWith('local_close_cancel', intent);
  expect(failed).not.toHaveBeenCalled();
  expect(invoke).not.toHaveBeenCalledWith(
    'local_close_disarm',
    expect.anything(),
  );
});

it('handles a fresh ticket delivered before the previous cancel reply', async () => {
  let receive!: (value: unknown) => void;
  const retry = { owner: 'main', ticket: 'retry' };
  const drain = vi
    .fn(async () => {})
    .mockRejectedValueOnce(new Error('DISK_FULL'));
  const invoke = vi.fn(async (command: string) => {
    if (command === 'local_close_arm') return { owner: 'main' };
    if (command === 'local_close_cancel') {
      receive(retry);
      receive(retry);
    }
  });
  const dispose = await registerLocalCloseBarrier(
    {
      invoke,
      listen: async (listener) => {
        receive = listener;
        return () => {};
      },
    },
    { beforeClose: vi.fn(), drain },
  );
  receive({ owner: 'main', ticket: 'first' });
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(drain).toHaveBeenCalledTimes(2);
  expect(invoke).toHaveBeenCalledWith('local_close_complete', retry);
  dispose();
});

it('cancels if the departing page fails its last drain after the first succeeded', async () => {
  let receive!: (value: unknown) => void;
  const invoke = vi.fn(async (command: string) =>
    command === 'local_close_arm' ? { owner: 'main' } : undefined,
  );
  const drain = vi
    .fn(async () => {})
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(new Error('DISK_FULL'));
  const dispose = await registerLocalCloseBarrier(
    {
      invoke,
      listen: async (listener) => {
        receive = listener;
        return () => {};
      },
    },
    { beforeClose: vi.fn(), drain },
  );
  const intent = { owner: 'main', ticket: 'quit' };
  receive(intent);
  await Promise.resolve();
  dispose();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(drain).toHaveBeenCalledTimes(2);
  expect(invoke).toHaveBeenCalledWith('local_close_cancel', intent);
  expect(invoke).not.toHaveBeenCalledWith('local_close_complete', intent);
});

it('cancels the queued retry if disposal takes over and its final drain fails', async () => {
  let receive!: (value: unknown) => void;
  const page = { dispose: () => {} };
  const retry = { owner: 'main', ticket: 'retry' };
  const drain = vi.fn(async () => {
    throw new Error('DISK_FULL');
  });
  const invoke = vi.fn(
    async (command: string, input?: Record<string, unknown>) => {
      if (command === 'local_close_arm') return { owner: 'main' };
      if (command === 'local_close_cancel' && input?.ticket === 'first') {
        receive(retry);
        page.dispose();
      }
    },
  );
  page.dispose = await registerLocalCloseBarrier(
    {
      invoke,
      listen: async (listener) => {
        receive = listener;
        return () => {};
      },
    },
    { beforeClose: vi.fn(), drain },
  );
  receive({ owner: 'main', ticket: 'first' });
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(drain).toHaveBeenCalledTimes(2);
  expect(invoke).toHaveBeenCalledWith('local_close_cancel', retry);
  expect(invoke).not.toHaveBeenCalledWith(
    'local_close_disarm',
    expect.anything(),
  );
});
