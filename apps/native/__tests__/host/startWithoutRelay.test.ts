import { expect, it, vi } from 'vitest';
import { beginNativeMcpHost } from '../../src/host/localMcpHost';
import { createDeviceServicesRuntime } from '../../src/host/deviceServicesRuntime';

it.each(['http://127.0.0.1:23589', 'http://127.0.0.1:24701'])(
  'shares launch at %s and keeps stop ordered',
  async (origin) => {
    let complete!: (result: unknown) => void;
    const started = new Promise((resolve) => {
      complete = resolve;
    });
    const invoke = vi.fn(async () => started);
    let relay!: ReturnType<typeof beginNativeMcpHost>;
    const stopped = vi.fn();
    const runtime = createDeviceServicesRuntime({
      async start() {
        relay = beginNativeMcpHost({ invoke, apiOrigin: '', hostOrigin: '' });
      },
      async stop() {
        await relay.opening;
        stopped();
      },
    });
    const release = await runtime.acquire(new AbortController().signal);
    const resolving = relay.host.resolveRelayOrigin!();
    const retiring = release();
    await Promise.resolve();
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(stopped).not.toHaveBeenCalled();
    complete({ origin, clients: [] });
    expect(await resolving).toBe(origin);
    await retiring;
    expect(stopped).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledTimes(1);
  },
);

it('does not restart a failed launch for a registration whose owner has stopped', async () => {
  let fail!: (reason: Error) => void;
  const pending = new Promise<never>((_, reject) => {
    fail = reject;
  });
  const invoke = vi.fn(async () => pending);
  const relay = beginNativeMcpHost({ invoke, apiOrigin: '', hostOrigin: '' });
  const register = relay.host.resolveRelayOrigin!();
  const retiring = relay.retire();
  fail(new Error('Node not available'));
  await Promise.allSettled([register, retiring]);
  expect(invoke).toHaveBeenCalledTimes(1);
});

it('drains a retry already sent to native before stopping the service', async () => {
  const result = { origin: 'http://127.0.0.1:23589', clients: [] };
  let complete!: () => void;
  const retry = new Promise<typeof result>((resolve) => {
    complete = () => resolve(result);
  });
  const invoke = vi
    .fn(async () => retry)
    .mockRejectedValueOnce(new Error('not ready'));
  const relay = beginNativeMcpHost({ invoke, apiOrigin: '', hostOrigin: '' });
  await relay.opening;
  const register = relay.host.resolveRelayOrigin!();
  const stopped = vi.fn();
  const retiring = relay.retire().then(stopped);
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  expect(stopped).not.toHaveBeenCalled();
  complete();
  await Promise.all([register, retiring]);
  expect(stopped).toHaveBeenCalledOnce();
  await expect(relay.host.resolveRelayOrigin!()).rejects.toMatchObject({
    name: 'AbortError',
  });
  expect(invoke).toHaveBeenCalledTimes(2);
});
