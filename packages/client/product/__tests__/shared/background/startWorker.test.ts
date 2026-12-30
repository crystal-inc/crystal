import { it, expect, vi } from 'vitest';
import { loadBackgroundWorker } from '@/shared/background/startBackgroundWorker.tauri';
import type { BackgroundWorkerLike } from '@/shared/background/backgroundProtocol';

it('forwards ready and transfers, and terminates an abandoned worker', async () => {
  const make = (): BackgroundWorkerLike => ({
    postMessage: vi.fn(),
    terminate: vi.fn(),
    onmessage: null,
    onerror: null,
    onmessageerror: null,
  });
  const a = make(),
    b = make();
  const first = loadBackgroundWorker(async () => a);
  const second = loadBackgroundWorker(async () => b);
  second.terminate();
  const receive = vi.fn();
  first.onmessage = receive;
  await Promise.resolve();
  expect(b.terminate).toHaveBeenCalledOnce();
  const ready = new MessageEvent('message', {
    data: { type: 'ready' as const },
  });
  a.onmessage?.(ready);
  expect(receive).toHaveBeenCalledWith(ready);
  const transfer = [new ArrayBuffer(4)];
  first.postMessage(
    { type: 'run', id: 1, task: 'check', input: transfer[0] },
    transfer,
  );
  expect(vi.mocked(a.postMessage).mock.calls[0]?.[1]).toBe(transfer);
  first.terminate();
  expect(a.terminate).toHaveBeenCalledOnce();
});

it('reports a failed factory only while its runner is alive', async () => {
  const fail = async () => {
    throw new Error('module unavailable');
  };
  const error = vi.fn();
  const live = loadBackgroundWorker(fail);
  const closed = loadBackgroundWorker(fail);
  live.onerror = closed.onerror = error;
  closed.terminate();
  await Promise.resolve();
  expect(error).toHaveBeenCalledOnce();
  expect(error.mock.calls[0]?.[0].type).toBe('error');
  live.terminate();
});
