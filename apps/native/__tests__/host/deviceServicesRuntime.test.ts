import { expect, it, vi } from 'vitest';
import { createDeviceServicesRuntime } from '../../src/host/deviceServicesRuntime';
it('does not start device integrations until acquired and keeps one owner across views', async () => {
  const start = vi.fn(async () => {}),
    stop = vi.fn(async () => {});
  const runtime = createDeviceServicesRuntime({ start, stop });
  expect(start).not.toHaveBeenCalled();
  const a = await runtime.acquire(new AbortController().signal);
  const b = await runtime.acquire(new AbortController().signal);
  expect(start).toHaveBeenCalledTimes(1);
  await a();
  expect(stop).not.toHaveBeenCalled();
  await b();
  expect(stop).toHaveBeenCalledTimes(1);
});
it('serializes an aborted pending device startup before a later account starts it again', async () => {
  let entered!: () => void, finish!: () => void;
  const started = new Promise<void>((r) => (entered = r));
  const pending = new Promise<void>((r) => (finish = r));
  const events: string[] = [];
  const start = vi.fn(async () => {
    events.push('start');
    entered();
    if (events.length === 1) await pending;
  });
  const stop = vi.fn(async () => {
    events.push('stop');
  });
  const runtime = createDeviceServicesRuntime({ start, stop });
  const a = new AbortController();
  const first = runtime.acquire(a.signal);
  const failed = first.catch((error) => error);
  await started;
  a.abort();
  const second = runtime.acquire(new AbortController().signal);
  finish();
  expect(await failed).toMatchObject({ name: 'AbortError' });
  const release = await second;
  expect(events).toEqual(['start', 'stop', 'start']);
  await release();
  expect(events).toEqual(['start', 'stop', 'start', 'stop']);
});
it('does not let a retired account release stop a newer owner', async () => {
  const start = vi.fn(async () => {});
  const stop = vi.fn(async () => {});
  const runtime = createDeviceServicesRuntime({ start, stop });
  const oldAccount = new AbortController();
  const releaseOld = await runtime.acquire(oldAccount.signal);
  oldAccount.abort();
  const releaseNew = await runtime.acquire(new AbortController().signal);
  expect(start).toHaveBeenCalledTimes(2);
  expect(stop).toHaveBeenCalledTimes(1);
  await releaseOld();
  expect(stop).toHaveBeenCalledTimes(1);
  await releaseNew();
  expect(stop).toHaveBeenCalledTimes(2);
});
