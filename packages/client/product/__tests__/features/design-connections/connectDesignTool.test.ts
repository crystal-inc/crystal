import { DESIGN_CONNECTION_CHANNEL } from '@repo/api-contracts';
import { expect, it, vi } from 'vitest';
import { connectDesignTool } from '@/features/design-connections/connectDesignTool';
import type { SessionCarrier } from '@/platform';

const URL_ = 'https://api.example/design-connections/paper/start?attempt=mine';
const api = () => ({
  start: vi.fn(async (_input: { client: string; codeChallenge: string }) => ({
    url: URL_,
  })),
  finish: vi.fn(async (_input: { code: string; codeVerifier: string }) => ({
    tool: 'paper' as const,
  })),
});
type Options = Parameters<typeof connectDesignTool>[1];
const run = (server: ReturnType<typeof api>, options: Partial<Options>) =>
  connectDesignTool('paper', {
    api: server as unknown as Options['api'],
    carrier: { kind: 'cookie' },
    signal: new AbortController().signal,
    ...options,
  });

it('finishes with the code of its own attempt only', async () => {
  const server = api();
  const popup = { location: { href: '' } as Location, close: vi.fn() };
  const outcome = run(server, { open: () => popup });
  await vi.waitFor(() => expect(popup.location.href).toBe(URL_));
  const page = new BroadcastChannel(DESIGN_CONNECTION_CHANNEL);
  page.postMessage({ attempt: 'other tab', code: 'theirs' });
  page.postMessage('noise');
  page.postMessage({ attempt: 'mine', code: 'ours' });
  expect(await outcome).toBe('connected');
  page.close();
  expect(server.finish).toHaveBeenCalledTimes(1);
  expect(server.finish.mock.calls[0]![0].code).toBe('ours');
  expect(popup.close).toHaveBeenCalled();
});

it('goes through the system browser in the Mac app', async () => {
  const server = api();
  const openProviderSignIn = vi.fn(async () => ({ code: 'native' }));
  const carrier = {
    kind: 'bearer',
    openProviderSignIn,
  } as unknown as SessionCarrier;
  expect(await run(server, { carrier })).toBe('connected');
  expect(server.start.mock.calls[0]![0].client).toBe('native');
  expect(openProviderSignIn).toHaveBeenCalledWith(
    URL_,
    expect.any(AbortSignal),
  );
  openProviderSignIn.mockResolvedValue(null as never);
  expect(await run(server, { carrier })).toBe('given-up');
  expect(server.finish).toHaveBeenCalledTimes(1);
});

it('asks nothing when the browser blocks the window, and ends when given up', async () => {
  const server = api();
  expect(await run(server, { open: () => null })).toBe('blocked');
  expect(server.start).not.toHaveBeenCalled();
  const giveUp = new AbortController();
  const popup = { location: { href: '' } as Location, close: vi.fn() };
  const outcome = run(server, { open: () => popup, signal: giveUp.signal });
  await vi.waitFor(() => expect(popup.location.href).toBe(URL_));
  giveUp.abort();
  expect(await outcome).toBe('given-up');
  expect(popup.close).toHaveBeenCalled();
});
