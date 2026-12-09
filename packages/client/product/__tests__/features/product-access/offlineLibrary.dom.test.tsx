import { useAuthActions } from '@/features/auth/mutations/useAuthActions';
import {
  cleanup,
  fireEvent,
  waitFor,
  render,
  screen,
  within,
} from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ProductApp } from '@/ProductApp';
import { createProductServices } from '@/createProductServices';
import * as platform from '@/platform';
import { signedInProductAuth } from '../auth/_testProductRuntime';
import { localLibraryFixture } from '../workspace-runtime/_library';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useProductRuntimeContext } from '@/features/product-access/ProductAccessProvider';
import type {
  BrowserAuthSession,
  BrowserAuthSnapshot,
} from '@/features/auth/authSession';
function LocalEditor() {
  const doc = useWorkspaceDoc();
  const identity = useProductRuntimeContext();
  return (
    <>
      <p>{identity.kind}</p>
      <p>{doc.getPages()[0]!.name}</p>
    </>
  );
}
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});
function offlineSession(snapshot: BrowserAuthSnapshot): BrowserAuthSession {
  const base = signedInProductAuth().session;
  return {
    ...base,
    getSnapshot: () => snapshot,
    bootstrap: vi.fn(async () => {}),
    getRequestAuthorization: vi.fn(async () => {
      throw new Error('No server credential');
    }),
    requireRealtimeProtocols: vi.fn(async () => {
      throw new Error('No realtime credential');
    }),
  };
}
it('offline_library_is_not_server_auth and reopens the same native file without product requests', async () => {
  const lib = localLibraryFixture();
  const identity = {
    version: 1 as const,
    accountId: 'test-user',
    libraryId: lib.ref.origin.libraryId,
    verifiedAt: 123,
  };
  const online = createProductServices({
    context: {
      kind: 'online',
      access: {
        schemaVersion: 1,
        userId: 'test-user',
        edition: 'free',
        revision: '1',
      },
    },
    session: signedInProductAuth().session,
    localLibraryHost: lib.host,
  });
  const opened = await online.documents!.open(
    lib.ref,
    new AbortController().signal,
  );
  opened.doc.renamePage(opened.doc.getPages()[0]!.id, 'Before logout');
  await opened.close();
  await online.dispose?.();
  const session = offlineSession({
    status: 'failed',
    error: 'Network unavailable',
  });
  const host = platform.getClientHost();
  vi.spyOn(platform, 'getClientHost').mockReturnValue({
    ...host,
    localLibrary: lib.host,
    localLibraryIdentity: {
      read: vi.fn(async () => identity),
      remember: vi.fn(async () => {}),
      forget: vi.fn(async () => {}),
    },
  });
  const auth = {
    ...signedInProductAuth(),
    session,
    access: {
      read: vi.fn(async () => {
        throw new Error('Offline');
      }),
    },
  };
  const created: ReturnType<typeof createProductServices>[] = [];
  window.history.replaceState(
    null,
    '',
    `/local/libraries/${identity.libraryId}/workspaces/same-id`,
  );
  render(
    <ProductApp
      composition={{
        screens: { editor: LocalEditor },
        auth,
        createServices: (context) => {
          const services = createProductServices({
            context,
            session,
            localLibraryHost: lib.host,
          });
          created.push(services);
          return services;
        },
      }}
    />,
  );
  await screen.findByText('Before logout');
  expect(screen.getByText('local-library')).toBeTruthy();
  expect(session.getSnapshot().status).not.toBe('authenticated');
  expect(session.getRequestAuthorization).not.toHaveBeenCalled();
  expect(session.requireRealtimeProtocols).not.toHaveBeenCalled();
  expect(auth.access.read).not.toHaveBeenCalled();
  expect(created[0]!.agent).toBeUndefined();
});
it.each(['failed', 'unauthenticated'] as const)(
  'does not invent offline identity for a first start or an authoritative denial (%s)',
  async (status) => {
    const lib = localLibraryFixture();
    const host = platform.getClientHost();
    vi.spyOn(platform, 'getClientHost').mockReturnValue({
      ...host,
      localLibrary: lib.host,
      localLibraryIdentity: {
        read: async () =>
          status === 'failed'
            ? null
            : {
                version: 1,
                accountId: 'test-user',
                libraryId: lib.ref.origin.libraryId,
                verifiedAt: 123,
              },
        remember: async () => {},
        forget: async () => {},
      },
    });
    const session = offlineSession(
      status === 'failed'
        ? { status, error: 'Network unavailable' }
        : { status },
    );
    const createServices = vi.fn(() => {
      throw new Error('Must not acquire products');
    });
    render(
      <ProductApp
        composition={{
          screens: { editor: LocalEditor },
          auth: { ...signedInProductAuth(), session },
          createServices,
        }}
      />,
    );
    if (status === 'failed') {
      await screen.findByText('Crystal could not restore your session.');
    } else {
      const login = await screen.findByRole('form', { name: 'Log in' });
      expect(
        within(login).getByRole('button', { name: 'Log in' }),
      ).toBeTruthy();
    }
    expect(createServices).not.toHaveBeenCalled();
    expect(screen.queryByText('local-library')).toBeNull();
  },
);
it('waits for local writer retirement before explicit logout and preserves the library', async () => {
  const lib = localLibraryFixture();
  const identity = {
    version: 1 as const,
    accountId: 'test-user',
    libraryId: lib.ref.origin.libraryId,
    verifiedAt: 123,
  };
  let snapshot: BrowserAuthSnapshot = {
    status: 'failed',
    error: 'Network unavailable',
  };
  const listeners = new Set<() => void>();
  const base = offlineSession(snapshot);
  const signOut = vi.fn(async () => {
    snapshot = { status: 'unauthenticated' };
    listeners.forEach((listener) => listener());
  });
  const session = {
    ...base,
    getSnapshot: () => snapshot,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    signOut,
  };
  const forget = vi.fn(async () => {});
  const host = platform.getClientHost();
  vi.spyOn(platform, 'getClientHost').mockReturnValue({
    ...host,
    localLibrary: lib.host,
    localLibraryIdentity: {
      read: async () => identity,
      remember: async () => {},
      forget,
    },
  });
  let release!: () => void;
  const drain = new Promise<void>((resolve) => {
    release = resolve;
  });
  window.history.replaceState(
    null,
    '',
    `/local/libraries/${identity.libraryId}/workspaces/same-id`,
  );
  render(
    <ProductApp
      composition={{
        screens: { editor: LogoutEditor },
        auth: { ...signedInProductAuth(), session },
        createServices: (context) => {
          const services = createProductServices({
            context,
            session,
            localLibraryHost: lib.host,
          });
          const dispose = services.dispose;
          return {
            ...services,
            dispose: async () => {
              await drain;
              await dispose?.();
            },
          };
        },
      }}
    />,
  );
  await screen.findByRole('button', { name: 'Leave local files' });
  fireEvent.click(screen.getByRole('button', { name: 'Leave local files' }));
  await screen.findByText('Finishing local changes…');
  expect(forget).not.toHaveBeenCalled();
  expect(signOut).not.toHaveBeenCalled();
  release();
  await waitFor(() => expect(signOut).toHaveBeenCalledOnce());
  expect(forget).toHaveBeenCalledOnce();
  const online = createProductServices({
    context: {
      kind: 'online',
      access: {
        schemaVersion: 1,
        userId: 'test-user',
        edition: 'free',
        revision: '1',
      },
    },
    session: signedInProductAuth().session,
    localLibraryHost: lib.host,
  });
  const reopened = await online.documents!.open(
    lib.ref,
    new AbortController().signal,
  );
  expect(reopened.doc.getPages()[0]!.name).toBe('Before logout');
  await reopened.close();
  await online.dispose?.();
});
function LogoutEditor() {
  const doc = useWorkspaceDoc();
  const { signOut } = useAuthActions();
  return (
    <button
      onClick={() => {
        doc.renamePage(doc.getPages()[0]!.id, 'Before logout');
        void signOut();
      }}
    >
      Leave local files
    </button>
  );
}
it.each([401, 403])(
  'does not use remembered files after an authoritative access rejection (%s)',
  async (status) => {
    const lib = localLibraryFixture();
    const host = platform.getClientHost();
    const read = vi.fn(async () => ({
      version: 1 as const,
      accountId: 'test-user',
      libraryId: lib.ref.origin.libraryId,
      verifiedAt: 123,
    }));
    vi.spyOn(platform, 'getClientHost').mockReturnValue({
      ...host,
      localLibrary: lib.host,
      localLibraryIdentity: {
        read,
        remember: async () => {},
        forget: async () => {},
      },
    });
    const createServices = vi.fn(() => {
      throw Error('Must not open');
    });
    render(
      <ProductApp
        composition={{
          screens: { editor: LocalEditor },
          auth: {
            ...signedInProductAuth(),
            access: {
              read: async () => {
                throw Object.assign(Error('Could not verify product access'), {
                  status,
                });
              },
            },
          },
          createServices,
        }}
      />,
    );
    await screen.findByText('Crystal could not verify product access.');
    expect(read).not.toHaveBeenCalled();
    expect(createServices).not.toHaveBeenCalled();
  },
);
