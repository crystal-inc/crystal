import { expect, it, vi } from 'vitest';
import { createFullServicesRuntime } from '../../src/host/fullServicesRuntime';
it('does not start full integrations until acquired and keeps one owner across views', async () => {
  const start = vi.fn(async () => {}),
    stop = vi.fn(async () => {});
  const runtime = createFullServicesRuntime({ start, stop });
  expect(start).not.toHaveBeenCalled();
  const a = await runtime.acquire(new AbortController().signal);
  const b = await runtime.acquire(new AbortController().signal);
  expect(start).toHaveBeenCalledTimes(1);
  await a();
  expect(stop).not.toHaveBeenCalled();
  await b();
  expect(stop).toHaveBeenCalledTimes(1);
});
it('serializes an aborted pending full startup before a later account starts it again', async () => {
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
  const runtime = createFullServicesRuntime({ start, stop });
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
