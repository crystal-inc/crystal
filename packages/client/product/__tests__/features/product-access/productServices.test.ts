import { expect, it, vi } from 'vitest';
import { createProductServices } from '@/createProductServices';
import { createLocalWorkspaceCatalog } from '@repo/workspace';
import { localLibraryFixture } from '../workspace-runtime/_library';
import { signedInProductAuth } from '../auth/_testProductRuntime';
import { getSceneMirrorStore } from '@/features/editor/core/render-mirror/sceneMirrorStore';
import { installEmptyClientHost } from './_unitClientHost';

installEmptyClientHost();
it('Local owns its render-mirror cache without creating cloud sync', async () => {
  const lib = localLibraryFixture();
  const previous = getSceneMirrorStore();
  const services = createProductServices({
    context: {
      kind: 'local-library',
      accountId: 'test-user',
      libraryId: lib.ref.origin.libraryId,
    },
    localLibraryHost: lib.host,
  });
  try {
    expect(getSceneMirrorStore()).not.toBeNull();
    expect(getSceneMirrorStore()).not.toBe(previous);
    expect(services.createDocumentSync).toBeUndefined();
  } finally {
    await services.dispose?.();
  }
  expect(getSceneMirrorStore()).toBe(previous);
});
it('opens the native catalog without publishing a document that has no durable stream', async () => {
  const lib = localLibraryFixture();
  const auth = signedInProductAuth();
  const services = createProductServices({
    context: {
      kind: 'online',
      access: {
        schemaVersion: 1,
        userId: 'test-user',
        edition: 'free',
        revision: '1',
      },
    },
    session: auth.session,
    localLibraryHost: lib.host,
  });
  const catalog = await services.workspaceCatalog.createWorkspaceCatalog();
  try {
    expect(services.agent).toBeUndefined();
    expect(services.aiExecution).toBeUndefined();
    expect(services.createDocumentSync).toBeUndefined();
    expect(await catalog.getLocalIdentity()).toEqual({ userId: 'test-user' });
    const team = await catalog.getCurrentTeam();
    expect(team).not.toBeNull();
    expect(
      await catalog.listWorkspaces({
        kind: 'recent',
        teamId: team!.id,
        userId: (await catalog.getLocalIdentity()).userId,
      }),
    ).toHaveLength(0);
    expect(services.documents!.reference('same-id').origin).toEqual(
      lib.ref.origin,
    );
    await expect(
      services.documents!.open(
        {
          workspaceId: 'cloud',
          origin: {
            kind: 'hosted',
            endpoint: 'https://api.example.test/',
            accountId: 'test-user',
            sessionId: 'test-session',
          },
        },
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ code: 'PRODUCT_ACCESS_REQUIRED' });
  } finally {
    await catalog.destroy();
    await services.dispose?.();
  }
});
it('retains an existing migrated audit identity independently of the native account owner', async () => {
  const lib = localLibraryFixture();
  const legacy = await createLocalWorkspaceCatalog({
    storage: lib.storage,
    values: lib.values,
    bootstrapUserId: 'legacy-actor',
    seedWorkspace: false,
  });
  await legacy.destroy();
  const services = createProductServices({
    context: {
      kind: 'local-library',
      accountId: 'test-user',
      libraryId: lib.ref.origin.libraryId,
    },
    localLibraryHost: lib.host,
  });
  const catalog = await services.workspaceCatalog.createWorkspaceCatalog();
  try {
    expect((await catalog.getLocalIdentity()).userId).toBe('legacy-actor');
    expect(services.documents!.reference('same-id').origin.accountId).toBe(
      'test-user',
    );
  } finally {
    await catalog.destroy();
    await services.dispose?.();
  }
});
it('retirement drains a native catalog even when no document editor was opened', async () => {
  const lib = localLibraryFixture();
  const services = createProductServices({
    context: {
      kind: 'local-library',
      accountId: 'test-user',
      libraryId: lib.ref.origin.libraryId,
    },
    localLibraryHost: lib.host,
  });
  const catalog = await services.workspaceCatalog.createWorkspaceCatalog();
  let release!: () => void;
  // The fixture's `flush` is already a mock, and opening the catalog called
  // it: wait only for the flush retirement starts.
  vi.mocked(lib.journal.flush)
    .mockClear()
    .mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
  const retiring = services.dispose!();
  try {
    await vi.waitFor(() => expect(lib.journal.flush).toHaveBeenCalled());
  } finally {
    release?.();
  }
  await retiring;
  await catalog.destroy();
});
it('reopens the remembered library online so completed imports and recovered files do not appear to disappear at restart', async () => {
  const lib = localLibraryFixture();
  const auth = signedInProductAuth();
  const services = createProductServices({
    context: {
      kind: 'online',
      access: {
        schemaVersion: 1,
        userId: 'test-user',
        edition: 'free',
        revision: '1',
      },
    },
    session: auth.session,
    localLibraryHost: lib.host,
    localLibraryIdentity: {
      read: async () => ({
        version: 1,
        accountId: 'test-user',
        libraryId: lib.ref.origin.libraryId,
        verifiedAt: 123,
      }),
      remember: async () => {},
      forget: async () => {},
    },
  });
  const catalog = await services.workspaceCatalog.createWorkspaceCatalog();
  expect(lib.host.open).toHaveBeenCalledWith(
    'test-user',
    lib.ref.origin.libraryId,
  );
  await catalog.destroy();
  await services.dispose?.();
});
it('opens the account primary when native ownership rejects a remembered library', async () => {
  const lib = localLibraryFixture();
  const auth = signedInProductAuth();
  vi.spyOn(lib.host, 'open').mockRejectedValueOnce({ code: 'FOREIGN_LIBRARY' });
  const remember = vi.fn(async () => {});
  const services = createProductServices({
    context: {
      kind: 'online',
      access: {
        schemaVersion: 1,
        userId: 'test-user',
        edition: 'free',
        revision: '1',
      },
    },
    session: auth.session,
    localLibraryHost: lib.host,
    localLibraryIdentity: {
      read: async () => ({
        version: 1,
        accountId: 'test-user',
        libraryId: 'stale-remembered-library',
        verifiedAt: 123,
      }),
      remember,
      forget: vi.fn(async () => {}),
    },
  });
  try {
    const catalog = await services.workspaceCatalog.createWorkspaceCatalog();
    try {
      expect(await catalog.getLocalIdentity()).toEqual({ userId: 'test-user' });
      expect(services.documents!.reference('same-id').origin).toEqual(
        lib.ref.origin,
      );
      expect(lib.host.open).toHaveBeenNthCalledWith(
        1,
        'test-user',
        'stale-remembered-library',
      );
      expect(lib.host.open).toHaveBeenNthCalledWith(2, 'test-user');
      expect(remember).toHaveBeenCalledWith(
        expect.objectContaining({
          accountId: 'test-user',
          libraryId: lib.ref.origin.libraryId,
        }),
      );
    } finally {
      await catalog.destroy();
    }
  } finally {
    await services.dispose?.();
  }
});
it.each([
  { explicit: true, code: 'FOREIGN_LIBRARY' },
  { explicit: false, code: 'IO' },
])(
  'does not replace a selected library or hide a storage failure: %j',
  async ({ explicit, code }) => {
    const lib = localLibraryFixture();
    const auth = signedInProductAuth();
    vi.spyOn(lib.host, 'open').mockRejectedValueOnce({ code });
    const remember = vi.fn(async () => {});
    const forget = vi.fn(async () => {});
    const services = createProductServices({
      context: {
        kind: 'online',
        access: {
          schemaVersion: 1,
          userId: 'test-user',
          edition: 'free',
          revision: '1',
        },
      },
      session: auth.session,
      localLibraryHost: lib.host,
      localLibraryIdentity: {
        read: async () => ({
          version: 1,
          accountId: 'test-user',
          libraryId: 'remembered-library',
          verifiedAt: 123,
        }),
        remember,
        forget,
      },
    });
    try {
      await expect(
        services.workspaceCatalog.createWorkspaceCatalog(
          undefined,
          explicit
            ? { kind: 'local', libraryId: 'selected-library' }
            : undefined,
        ),
      ).rejects.toMatchObject({ cause: { code } });
      expect(lib.host.open).toHaveBeenCalledTimes(1);
      expect(remember).not.toHaveBeenCalled();
      expect(forget).not.toHaveBeenCalled();
    } finally {
      await services.dispose?.();
    }
  },
);
it('keeps the catalog value-store lease until the last shared facade closes', async () => {
  const lib = localLibraryFixture();
  const originalOpen = lib.host.open;
  const closed: boolean[] = [];
  lib.host.open = async (accountId, libraryId) => {
    const handle = await originalOpen(accountId, libraryId);
    const index = closed.length;
    closed.push(false);
    return {
      ...handle,
      values: {
        ...handle.values,
        async getMany<T>(keys: readonly string[]) {
          if (closed[index]) throw Error('Retired value-store lease');
          return handle.values.getMany<T>(keys);
        },
        async get<T>(key: string) {
          if (closed[index]) throw Error('Retired value-store lease');
          return handle.values.get<T>(key);
        },
      },
      async close() {
        closed[index] = true;
        await handle.close();
      },
    };
  };
  const services = createProductServices({
    context: {
      kind: 'local-library',
      accountId: 'test-user',
      libraryId: lib.ref.origin.libraryId,
    },
    localLibraryHost: lib.host,
  });
  const first = await services.workspaceCatalog.createWorkspaceCatalog(),
    second = await services.workspaceCatalog.createWorkspaceCatalog();
  await first.destroy();
  await expect(second.previews.getManifests([], Date.now())).resolves.toEqual(
    [],
  );
  const { getLocalWorkspaceCatalogBinding } = await import('@repo/workspace');
  await expect(
    getLocalWorkspaceCatalogBinding(second)!.captureRecovery(),
  ).resolves.toMatchObject({ update: expect.any(Uint8Array) });
  await second.destroy();
  await services.dispose?.();
  expect(closed.every(Boolean)).toBe(true);
});
it('can export a pending catalog recovery copy when the disk can no longer be read', async () => {
  const lib = localLibraryFixture();
  const services = createProductServices({
    context: {
      kind: 'local-library',
      accountId: 'test-user',
      libraryId: lib.ref.origin.libraryId,
    },
    localLibraryHost: lib.host,
  });
  const catalog = await services.workspaceCatalog.createWorkspaceCatalog();
  const { getLocalWorkspaceCatalogBinding } = await import('@repo/workspace');
  vi.spyOn(lib.values, 'get').mockRejectedValue(Error('Disk unavailable'));
  try {
    await expect(
      getLocalWorkspaceCatalogBinding(catalog)!.captureRecovery(),
    ).resolves.toMatchObject({
      update: expect.any(Uint8Array),
      bootstrap: expect.any(Object),
    });
  } finally {
    await catalog.destroy();
    await services.dispose?.();
  }
});
