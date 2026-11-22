import { afterEach, expect, it, vi } from 'vitest';
import { computeImageHash } from '@repo/shared';
import { createNode } from '@repo/engine/nodes';
import {
  WorkspaceDoc,
  installWorkspaceImageStoreProvider,
} from '@repo/workspace';
import { createProductServices } from '@/createProductServices';
import { registerImportedWorkspace } from '@/features/workspace-catalog/application/registerImportedWorkspace';
import {
  createLocalDocumentRecovery,
  decodeLocalDocumentRecovery,
} from '@/features/local-library/localDocumentRecovery';
import { decodePendingLocalRecovery } from '@/features/local-library/pendingLocalRecovery';
import { localLibraryFixture } from '../workspace-runtime/_library';
import { save as hostSave } from '../../_setup/clientHost';
import type { LocalLibraryHost } from '@/platform';
import * as resourceOwners from '@/features/local-library/localResourceOwner';

afterEach(() => {
  installWorkspaceImageStoreProvider(null);
  hostSave.mockClear();
  vi.restoreAllMocks();
});

function servicesFor(lib: ReturnType<typeof localLibraryFixture>) {
  const host: LocalLibraryHost = {
    ...lib.host,
    async open(...args) {
      const handle = await lib.host.open(...args);
      let closed = false;
      const values = new Proxy(handle.values, {
        get(target, property, receiver) {
          const value = Reflect.get(target, property, receiver);
          return typeof value === 'function'
            ? (...input: unknown[]) => {
                if (closed) throw Error('Resource lease has closed');
                return Reflect.apply(value, target, input);
              }
            : value;
        },
      });
      return {
        ...handle,
        values,
        async close() {
          closed = true;
          await handle.close();
        },
      };
    },
  };
  return createProductServices({
    context: {
      kind: 'local-library',
      accountId: 'test-user',
      libraryId: lib.ref.origin.libraryId,
    },
    localLibraryHost: host,
  });
}
async function addImage(doc: WorkspaceDoc, bytes: Uint8Array) {
  const key = computeImageHash(bytes);
  await doc.atomic('Add image', () => {
    doc.addImage(key, bytes);
    doc
      .getPages()[0]!
      .sceneGraph.addNode(
        createNode('image', { image: { src: key, fit: 'cover' } }),
      );
  });
  return key;
}

it('releases a document and its native resource lease when owner setup fails, then retries cleanly', async () => {
  const lib = localLibraryFixture();
  const services = servicesFor(lib);
  const setup = vi
    .spyOn(resourceOwners, 'createLocalResourceOwner')
    .mockImplementationOnce(() => {
      throw Error('Resource owner setup failed');
    });
  let opened:
    | Awaited<ReturnType<NonNullable<typeof services.documents>['open']>>
    | undefined;
  try {
    await expect(
      services.documents!.open(lib.ref, new AbortController().signal),
    ).rejects.toMatchObject({
      cause: expect.objectContaining({
        message: 'Resource owner setup failed',
      }),
    });
    expect(lib.close).toHaveBeenCalledOnce();
    setup.mockRestore();
    opened = await services.documents!.open(
      lib.ref,
      new AbortController().signal,
    );
    const bytes = new Uint8Array([71, 72, 73]),
      key = await addImage(opened.doc, bytes);
    await opened.close();
    opened = await services.documents!.open(
      lib.ref,
      new AbortController().signal,
    );
    expect(await opened.doc.loadImage(key)).toEqual(bytes);
  } finally {
    setup.mockRestore();
    await opened?.close();
    await services.dispose?.();
  }
});

it('keeps one native image owner through import handoff and catalog closure, then reopens every image offline', async () => {
  const lib = localLibraryFixture(crypto.randomUUID(), false);
  const services = servicesFor(lib);
  const catalog = await services.workspaceCatalog.createWorkspaceCatalog();
  const identity = await catalog.getLocalIdentity();
  const cloud = {
    peek: () => null,
    put: vi.fn(),
    load: vi.fn(async () => null),
  };
  installWorkspaceImageStoreProvider(() => cloud);
  const first = new Uint8Array([11, 12, 13]),
    second = new Uint8Array([21, 22, 23]);
  let populated: WorkspaceDoc | undefined;
  let imported:
    | Awaited<ReturnType<typeof registerImportedWorkspace>>
    | undefined;
  let opened:
    | Awaited<ReturnType<NonNullable<typeof services.documents>['open']>>
    | undefined;
  try {
    imported = await registerImportedWorkspace({
      catalog,
      workspaceId: 'same-id',
      workspaceName: 'Images',
      location: { kind: 'draft', userId: identity.userId },
      populate: async (doc) => {
        populated = doc;
        await addImage(doc, first);
      },
    });
    opened = await services.documents!.open(
      lib.ref,
      new AbortController().signal,
    );
    expect(opened.doc).toBe(populated);
    await catalog.destroy();
    await imported.dispose();
    await addImage(opened.doc, second);
    await opened.close();
    opened = await services.documents!.open(
      lib.ref,
      new AbortController().signal,
    );
    expect(await opened.doc.loadImage(computeImageHash(first))).toEqual(first);
    expect(await opened.doc.loadImage(computeImageHash(second))).toEqual(
      second,
    );
    expect(cloud.put).not.toHaveBeenCalled();
    expect(cloud.load).not.toHaveBeenCalled();
  } finally {
    await opened?.close();
    await imported?.dispose();
    await catalog.destroy();
    await services.dispose?.();
  }
});

it('embeds external images into an emergency document without modifying its live Yjs state', async () => {
  const lib = localLibraryFixture();
  const services = servicesFor(lib);
  const opened = await services.documents!.open(
    lib.ref,
    new AbortController().signal,
  );
  const bytes = new Uint8Array([31, 32, 33]);
  let copy: WorkspaceDoc | undefined;
  try {
    const key = await addImage(opened.doc, bytes);
    const before = opened.doc.captureSnapshot().update;
    const recovered = await decodeLocalDocumentRecovery(
      (await createLocalDocumentRecovery(opened.doc, lib.ref)).bytes,
    );
    expect(opened.doc.captureSnapshot().update).toEqual(before);
    copy = await WorkspaceDoc.createEphemeralFromSnapshot({
      workspaceId: lib.ref.workspaceId,
      update: recovered.update,
      revision: 'recovery',
    });
    expect(await copy.loadImage(key)).toEqual(bytes);
  } finally {
    await copy?.destroy();
    await opened.close();
    await services.dispose?.();
  }
});

it('audits resources again before publishing a resumed import and preserves its original population', async () => {
  const lib = localLibraryFixture(crypto.randomUUID(), false);
  const services = servicesFor(lib);
  const catalog = await services.workspaceCatalog.createWorkspaceCatalog();
  const identity = await catalog.getLocalIdentity();
  const bytes = new Uint8Array([61, 62, 63]),
    key = computeImageHash(bytes);
  const populate = vi.fn(async (doc: WorkspaceDoc) => {
    await addImage(doc, bytes);
  });
  const options = {
    catalog,
    workspaceId: 'same-id',
    attemptId: 'resource-retry',
    workspaceName: 'Retry',
    location: { kind: 'draft' as const, userId: identity.userId },
    populate,
  };
  let imported:
    | Awaited<ReturnType<typeof registerImportedWorkspace>>
    | undefined;
  try {
    const refused = vi
      .spyOn(catalog, 'createWorkspace')
      .mockRejectedValueOnce(Error('Publication interrupted'));
    await expect(registerImportedWorkspace(options)).rejects.toThrow(
      'Publication interrupted',
    );
    refused.mockRestore();
    const publish = vi.spyOn(catalog, 'createWorkspace');
    const read = lib.values.get.bind(lib.values);
    const fault = vi
      .spyOn(lib.values, 'get')
      .mockImplementation(async (storageKey) =>
        storageKey.includes(key) ? undefined : read(storageKey),
      );
    await expect(registerImportedWorkspace(options)).rejects.toThrow(/image/i);
    expect(publish).not.toHaveBeenCalled();
    fault.mockRestore();
    imported = await registerImportedWorkspace(options);
    expect(populate).toHaveBeenCalledOnce();
    const reopened = await services.documents!.open(
      lib.ref,
      new AbortController().signal,
    );
    try {
      expect(await reopened.doc.loadImage(key)).toEqual(bytes);
    } finally {
      await reopened.close();
    }
  } finally {
    vi.restoreAllMocks();
    await imported?.dispose();
    await catalog.destroy();
    await services.dispose?.();
  }
});

it('includes held external image bodies in pending recovery even when native reads fail', async () => {
  const lib = localLibraryFixture();
  const services = servicesFor(lib);
  const catalog = await services.workspaceCatalog.createWorkspaceCatalog();
  const opened = await services.documents!.open(
    lib.ref,
    new AbortController().signal,
  );
  const bytes = new Uint8Array([41, 42, 43]);
  let copy: WorkspaceDoc | undefined;
  try {
    const key = await addImage(opened.doc, bytes);
    const read = vi
      .spyOn(lib.values, 'get')
      .mockRejectedValue(Error('Native disk unavailable'));
    await services.exportRecovery!();
    read.mockRestore();
    const saved = hostSave.mock.calls.at(-1)?.[0];
    if (!(saved instanceof Uint8Array))
      throw Error('Expected binary pending archive');
    const parts = await decodePendingLocalRecovery(saved);
    const part = parts.find(
      (entry) =>
        entry.kind === 'document' && entry.workspaceId === lib.ref.workspaceId,
    );
    if (!part) throw Error('Missing pending document');
    copy = await WorkspaceDoc.createEphemeralFromSnapshot({
      workspaceId: lib.ref.workspaceId,
      update: part.update,
      revision: 'recovery',
    });
    expect(await copy.loadImage(key)).toEqual(bytes);
  } finally {
    vi.restoreAllMocks();
    await copy?.destroy();
    await opened.close();
    await catalog.destroy();
    await services.dispose?.();
  }
});

it('refuses an emergency export when a referenced external body is unavailable', async () => {
  const doc = await WorkspaceDoc.createEphemeral({
    workspaceId: 'missing-body',
    imageStore: null,
  });
  const key = computeImageHash(new Uint8Array([51]));
  doc
    .getPages()[0]!
    .sceneGraph.addNode(
      createNode('image', { image: { src: key, fit: 'cover' } }),
    );
  try {
    await expect(
      createLocalDocumentRecovery(doc, {
        workspaceId: doc.id,
        origin: {
          kind: 'local',
          accountId: 'test-user',
          libraryId: 'missing-library',
        },
      }),
    ).rejects.toThrow();
  } finally {
    await doc.destroy();
  }
});
