import { afterEach, expect, it, vi } from 'vitest';
import { MCP_LOCAL_ORIGIN } from '@repo/api-contracts/mcp-host/relay';
import { beginNativeMcpHost } from '../../src/host/localMcpHost';
import { createDeviceServicesRuntime } from '../../src/host/deviceServicesRuntime';

afterEach(() => vi.restoreAllMocks());

it('exposes a local authorizer immediately and rediscovers the origin after launch', async () => {
  const invoke = vi.fn(async () => ({
    origin: 'http://127.0.0.1:23589',
    clients: [],
  }));
  const { host, opening } = beginNativeMcpHost({
    invoke,
    apiOrigin: 'https://api.example.test',
    hostOrigin: 'tauri://localhost',
  });
  expect(invoke).toHaveBeenCalledWith('local_mcp_start', {
    apiOrigin: 'https://api.example.test',
    hostOrigin: 'tauri://localhost',
    webOrigin: undefined,
  });
  expect(await opening).toBe('http://127.0.0.1:23589');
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
  await beginNativeMcpHost({
    invoke,
    apiOrigin: '',
    hostOrigin: 'tauri://localhost',
  }).opening;
  expect(warn).toHaveBeenCalledTimes(2);
  expect(warn).toHaveBeenCalledWith(
    '[crystal-native] MCP configuration conflict: manual',
  );
  expect(warn).toHaveBeenCalledWith(
    '[crystal-native] MCP configuration failed: broken',
  );
  warn.mockClear();
  const error = new Error('Unavailable');
  const { host, opening } = beginNativeMcpHost({
    invoke: async () => {
      throw error;
    },
    apiOrigin: '',
    hostOrigin: '',
  });
  expect(await opening).toBeUndefined();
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
  let mcp: ReturnType<typeof beginNativeMcpHost> | undefined;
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
      mcp = beginNativeMcpHost({ invoke, apiOrigin: '', hostOrigin: '' });
    },
    async stop() {
      await mcp?.opening;
      mcp = undefined;
      await invoke('local_mcp_stop');
    },
  });
  const controller = new AbortController();
  await runtime.acquire(controller.signal);
  await started;
  controller.abort();
  const second = runtime.acquire(new AbortController().signal);
  finish();
  const release = await second;
  expect(invoke.mock.calls.map(([command]) => command)).toEqual([
    'local_mcp_start',
    'local_mcp_stop',
    'local_mcp_start',
  ]);
  expect(mcp?.host.authorizeLocalHost).toBeTypeOf('function');
  await release();
  expect(mcp).toBeUndefined();
  expect(invoke.mock.calls.at(-1)).toEqual(['local_mcp_stop']);
});
