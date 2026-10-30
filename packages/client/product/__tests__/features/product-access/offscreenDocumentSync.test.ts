import { expect, it, vi } from 'vitest';
import { signedInProductAuth } from '../auth/_testProductRuntime';
import { installEmptyClientHost } from './_unitClientHost';

installEmptyClientHost();
const fixtures = vi.hoisted(() => {
  const runtime = {
    start: vi.fn(() => () => {}),
    ensureConnected: vi.fn(() => () => {}),
    waitForReady: vi.fn(async () => {}),
    enqueueLargeUpdate: vi.fn(),
    waitForPendingUpdates: vi.fn(async () => {}),
  };
  return {
    runtime,
    open: vi.fn(async (_options: unknown, _runtime: unknown) => {
      throw Error('resource captured');
    }),
  };
});
vi.mock('@/env', () => ({
  env: {
    VITE_API_URL: 'https://api.example.test',
    VITE_LOCAL_DOCUMENT_CONNECTION: 'true',
    VITE_HOSTED_WORKSPACE_CATALOG: 'true',
  },
}));
vi.mock(
  '@/features/editor/core/workspace/documentSync/createLocalDocumentSync',
  () => ({ createLocalDocumentSync: () => fixtures.runtime }),
);
vi.mock('@/features/editor/core/workspace/createEditorResourceOrigin', () => ({
  createEditorResourceOrigin: () => ({
    cacheKey: crypto.randomUUID(),
    readAccess: async () => undefined,
  }),
}));
vi.mock(
  '@/features/editor/core/workspace/WorkspaceRealtimeProvider',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('@/features/editor/core/workspace/WorkspaceRealtimeProvider')
    >()),
    openHostedWorkspaceResource: fixtures.open,
  }),
);
import { createProductServices } from '@/createProductServices';
it('offscreen hosted acquisitions share the started application outbox and retire that exact binding', async () => {
  const auth = signedInProductAuth();
  const services = createProductServices({
    context: {
      kind: 'online',
      access: {
        schemaVersion: 1,
        userId: 'test-user',
        edition: 'pro',
        revision: '1',
      },
    },
    session: auth.session,
  });
  const runtime = services.createDocumentSync!(auth.session),
    stop = runtime.start();
  await expect(
    services.documents!.open(
      services.documents!.reference('first'),
      new AbortController().signal,
    ),
  ).rejects.toThrow('resource captured');
  expect(fixtures.open.mock.calls[0]?.[1]).toBe(runtime);
  stop();
  await expect(
    services.documents!.open(
      services.documents!.reference('second'),
      new AbortController().signal,
    ),
  ).rejects.toThrow('resource captured');
  expect(fixtures.open.mock.calls[1]?.[1]).toBeNull();
  await services.dispose?.();
});
