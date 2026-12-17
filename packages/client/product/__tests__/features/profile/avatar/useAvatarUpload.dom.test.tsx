import { ORPCError } from '@orpc/client';
import { webcrypto } from 'node:crypto';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import type { AvatarOperationStatus, Profile } from '@repo/api-contracts';
import { AuthServicesProvider } from '@/features/auth/core/authServices';
import type { BrowserAuthSnapshot } from '@/features/auth/authSession';
import { signedInProductAuth } from '../../auth/_testProductRuntime';
import { useAvatarUpload } from '@/features/profile/avatar/mutations/useAvatarUpload';

const io = vi.hoisted(() => ({
  pick: vi.fn(),
  prepare: vi.fn(),
  status: vi.fn(),
  cancel: vi.fn(),
  finalize: vi.fn(),
  upload: vi.fn(),
}));
vi.mock('@/shared/images/pickAvatarImage', () => ({
  pickAvatarImage: io.pick,
}));
vi.mock('@/features/uploads/uploadStagedBytes', () => ({
  uploadStagedBytes: io.upload,
}));
vi.mock('@/shared/api/client', () => ({
  apiClient: {
    profile: {
      get: async () => ({}),
      avatar: {
        prepare: io.prepare,
        status: io.status,
        cancel: io.cancel,
        finalize: io.finalize,
      },
    },
  },
}));
const crop = { x: 0, y: 0, width: 100, height: 100 };
const profile: Profile = {
  email: 'ada@test.dev',
  displayName: 'Ada',
  avatarUrl: null,
  managedAvatarId: '648ea90c-59c5-41ef-b7c1-2e4816a4a8db',
  bio: null,
  locale: 'en',
  timezone: null,
};
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}
function setup() {
  const auth = signedInProductAuth();
  let snapshot = auth.session.getSnapshot();
  const listeners = new Set<() => void>();
  const session = {
    ...auth.session,
    getSnapshot: () => snapshot,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  const queryClient = new QueryClient();
  const hook = renderHook(useAvatarUpload, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>
        <AuthServicesProvider session={session} api={auth.api}>
          {children}
        </AuthServicesProvider>
      </QueryClientProvider>
    ),
  });
  return {
    ...hook,
    /** The snapshot moves before the session has told its listeners. */
    replaceSnapshotUnannounced(value: BrowserAuthSnapshot) {
      snapshot = value;
    },
    switchAccount(value: BrowserAuthSnapshot) {
      snapshot = value;
      for (const listener of listeners) listener();
    },
  };
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('crypto', webcrypto);
  const file = new File(['source'], 'photo.png', { type: 'image/png' });
  Object.defineProperty(file, 'arrayBuffer', {
    value: async () => new TextEncoder().encode('source').buffer,
  });
  io.pick.mockResolvedValue(file);
  io.prepare.mockImplementation(
    async ({ operationId }: { operationId: string }) => ({
      operationId,
      uploadId: 'staged-1',
      url: '/rpc/uploads/staged-1',
      capabilities: {
        maxBodyBytes: 20,
        creationWithUpload: true,
        maxImageBytes: 10 * 1024 * 1024,
      },
    }),
  );
  io.upload.mockResolvedValue(undefined);
  io.status.mockResolvedValue({ state: 'pending' });
  io.finalize.mockResolvedValue({ state: 'published', profile });
  io.cancel.mockResolvedValue({ state: 'cancelled' });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('cancels an in-flight transfer without letting its late completion restore the flow', async () => {
  const transfer = deferred<void>();
  io.upload.mockReturnValue(transfer.promise);
  const h = setup();
  await act(() => h.result.current.changePhoto());
  let saving!: Promise<void>;
  act(() => {
    saving = h.result.current.confirm(crop);
  });
  await waitFor(() => expect(io.upload).toHaveBeenCalled());
  expect(h.result.current.state.stage).toBe('uploading');
  await act(() => h.result.current.cancel());
  expect(h.result.current.state.stage).toBe('idle');
  await act(async () => {
    transfer.resolve();
    await saving;
  });
  expect(h.result.current.state.stage).toBe('idle');
  expect(io.finalize).not.toHaveBeenCalled();
});
it('ignores late file selection after signing out', async () => {
  const file = deferred<File | null>();
  io.pick.mockReturnValue(file.promise);
  const h = setup();
  let selecting!: Promise<void>;
  act(() => {
    selecting = h.result.current.changePhoto();
  });
  act(() => h.switchAccount({ status: 'unauthenticated' }));
  await act(async () => {
    file.resolve(new File(['x'], 'x.png'));
    await selecting;
  });
  expect(h.result.current.state.stage).toBe('idle');
  expect(io.prepare).not.toHaveBeenCalled();
});
it('preserves uncertainty when cancellation races publication and allows a status-confirmed result', async () => {
  const publishing = deferred<AvatarOperationStatus>();
  io.finalize.mockReturnValue(publishing.promise);
  io.cancel.mockResolvedValue({ state: 'published', profile });
  const h = setup();
  await act(() => h.result.current.changePhoto());
  let saving!: Promise<void>;
  act(() => {
    saving = h.result.current.confirm(crop);
  });
  await waitFor(() => expect(h.result.current.state.stage).toBe('finalizing'));
  expect(h.result.current.state.stage).toBe('finalizing');
  await act(() => h.result.current.cancel());
  expect(h.result.current.state.stage).toBe('idle');
  await act(async () => {
    publishing.resolve({ state: 'published', profile });
    await saving;
  });
  expect(h.result.current.state.stage).toBe('idle');
});

it('closes a confirmed absent operation after failed preparation and permits a new photo', async () => {
  io.prepare.mockRejectedValue(new Error('request never arrived'));
  io.cancel.mockRejectedValue(
    new ORPCError('AVATAR_NOT_FOUND', { status: 404 }),
  );
  const h = setup();
  await act(() => h.result.current.changePhoto());
  await act(() => h.result.current.confirm(crop));
  expect(h.result.current.state.stage).toBe('error');
  await act(() => h.result.current.cancel());
  expect(h.result.current.state.stage).toBe('idle');
  await act(() => h.result.current.changePhoto());
  expect(h.result.current.state.stage).toBe('cropping');
});
it('settles a failed save quietly when the account changed before the failure is shown', async () => {
  const h = setup();
  io.prepare.mockImplementation(async () => {
    h.replaceSnapshotUnannounced({ status: 'unauthenticated' });
    throw new Error('request failed');
  });
  await act(() => h.result.current.changePhoto());
  await act(() =>
    expect(h.result.current.confirm(crop)).resolves.toBe(undefined),
  );
});
it('retries an incomplete source using the same operation and ticket', async () => {
  io.finalize.mockRejectedValueOnce(
    new ORPCError('AVATAR_UPLOAD_INCOMPLETE', { status: 409 }),
  );
  const h = setup();
  await act(() => h.result.current.changePhoto());
  await act(() => h.result.current.confirm(crop));
  expect(h.result.current.state).toMatchObject({
    stage: 'error',
    retryable: true,
  });
  await act(() => h.result.current.confirm(crop));
  expect(h.result.current.state.stage).toBe('idle');
  expect(io.prepare).toHaveBeenCalledTimes(1);
  expect(io.upload).toHaveBeenCalledTimes(2);
});
