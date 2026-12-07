import { afterEach, expect, it, vi } from 'vitest';
import { MCP_LOCAL_ORIGIN } from '@repo/api-contracts/mcp-host/relay';
import { startNativeMcpHost } from '../../src/host/localMcpHost';
import { createDeviceServicesRuntime } from '../../src/host/deviceServicesRuntime';

afterEach(() => vi.restoreAllMocks());

it('starts the native relay with a local authorizer and rediscovery before device acquisition completes', async () => {
  const invoke = vi.fn(async () => ({
    origin: 'http://127.0.0.1:23589',
    clients: [],
  }));
  const host = await startNativeMcpHost({
    invoke,
    apiOrigin: 'https://api.example.test',
    hostOrigin: 'tauri://localhost',
  });
  expect(invoke).toHaveBeenCalledWith('local_mcp_start', {
    apiOrigin: 'https://api.example.test',
    hostOrigin: 'tauri://localhost',
    webOrigin: undefined,
  });
  expect(host?.relayOrigin).toBe('http://127.0.0.1:23589');
  expect(host?.authorizeLocalHost).toBeTypeOf('function');
  invoke.mockResolvedValueOnce({
    origin: 'http://127.0.0.1:23590',
    clients: [],
  });
  expect(await host?.resolveRelayOrigin?.()).toBe('http://127.0.0.1:23590');
});

it('preserves configuration warnings and allows device startup when MCP is unavailable', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const invoke = vi.fn(async () => ({
    origin: 'http://127.0.0.1:23589',
    clients: [
      { client: 'configured', status: 'configured' },
      { client: 'manual', status: 'conflict' },
      { client: 'broken', status: 'failed' },
    ],
  }));
  await startNativeMcpHost({
    invoke,
    apiOrigin: '',
    hostOrigin: 'tauri://localhost',
  });
  expect(warn).toHaveBeenCalledTimes(2);
  expect(warn).toHaveBeenCalledWith(
    '[crystal-native] MCP configuration conflict: manual',
  );
  expect(warn).toHaveBeenCalledWith(
    '[crystal-native] MCP configuration failed: broken',
  );
  warn.mockClear();
  const error = new Error('Unavailable');
  const host = await startNativeMcpHost({
    invoke: async () => {
      throw error;
    },
    apiOrigin: '',
    hostOrigin: '',
  });
  expect(host).toMatchObject({
    relayOrigin: MCP_LOCAL_ORIGIN,
    resolveRelayOrigin: expect.any(Function),
    authorizeLocalHost: expect.any(Function),
  });
  expect(warn).toHaveBeenCalledExactlyOnceWith(
    '[crystal-native] Local MCP not started yet',
    error,
  );
});

it('retires the relay after abort during startup before a later account owns it', async () => {
  let finish!: () => void;
  let entered!: () => void;
  const opening = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  let mcp: Awaited<ReturnType<typeof startNativeMcpHost>>;
  const invoke = vi.fn(async (command: string) => {
    if (command === 'local_mcp_start') {
      entered();
      await opening;
      return { origin: 'http://127.0.0.1:23589', clients: [] };
    }
    return undefined;
  });
  const runtime = createDeviceServicesRuntime({
    async start() {
      mcp = await startNativeMcpHost({ invoke, apiOrigin: '', hostOrigin: '' });
    },
    async stop() {
      mcp = undefined;
      await invoke('local_mcp_stop');
    },
  });
  const controller = new AbortController();
  const first = runtime
    .acquire(controller.signal)
    .catch((error: unknown) => error);
  await started;
  controller.abort();
  const second = runtime.acquire(new AbortController().signal);
  finish();
  expect(await first).toMatchObject({ name: 'AbortError' });
  const release = await second;
  expect(invoke.mock.calls.map(([command]) => command)).toEqual([
    'local_mcp_start',
    'local_mcp_stop',
    'local_mcp_start',
  ]);
  expect(mcp?.authorizeLocalHost).toBeTypeOf('function');
  await release();
  expect(mcp).toBeUndefined();
  expect(invoke.mock.calls.at(-1)).toEqual(['local_mcp_stop']);
});
