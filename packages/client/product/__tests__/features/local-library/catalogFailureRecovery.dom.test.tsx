import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import {
  createLocalWorkspaceCatalog,
  WorkspaceDoc,
  type WorkspaceCatalog,
  type WorkspaceRef,
  type WorkspaceId,
} from '@repo/workspace';
import { createNode } from '@repo/engine/nodes';
import { computeImageHash } from '@repo/shared';
import { WorkspaceWriteError } from '@repo/workspace/persistence';
import { LocalCatalogFailure } from '@/features/local-library/LocalCatalogFailure';
import { importLocalRecovery } from '@/features/local-library/importLocalRecovery';
import { decodePendingLocalRecovery } from '@/features/local-library/pendingLocalRecovery';
import * as platform from '@/platform';
import { localLibraryFixture } from '../workspace-runtime/_library';
let active: WorkspaceCatalog | undefined;
let owned: { doc: WorkspaceDoc; ref: WorkspaceRef }[] = [];
vi.mock('@/features/workspace-runtime/workspaceDocumentService', () => ({
  getOwnedLocalDocuments: async () => owned,
}));
vi.mock('@/features/workspace-catalog', () => ({
  useOptionalWorkspaceCatalog: () => (active ? { catalog: active } : null),
}));
afterEach(() => {
  cleanup();
  active = undefined;
  owned = [];
});
it.each([false, true])(
  'catalog-error recovery materializes durable and pending images; missing=%s',
  async (missing) => {
    const lib = localLibraryFixture();
    let failing = false;
    const append = lib.journal.append;
    lib.journal.append = async (input) => {
      if (failing && input.streamId === 'catalog')
        throw new WorkspaceWriteError('not-committed', 'DISK_FULL');
      return append(input);
    };
    const catalog = await createLocalWorkspaceCatalog({
      storage: lib.storage,
      values: lib.values,
      origin: lib.ref.origin,
      seedWorkspace: false,
    });
    active = catalog;
    const durable = new Uint8Array([1, 2, 3]),
      pending = new Uint8Array([4, 5, 6]);
    const bodies = new Map([
      [computeImageHash(durable), durable],
      [computeImageHash(pending), pending],
    ]);
    // Real document capture has one disk-backed body and one retained pending body.
    // The injected store is the resource boundary, not a mocked capture operation.
    const imageStore = {
      peek: (key: string) =>
        key === computeImageHash(pending) ? pending : null,
      put() {},
      load: async (key: string) => (missing ? null : (bodies.get(key) ?? null)),
    };
    const doc = await WorkspaceDoc.createEphemeral({
      workspaceId: lib.ref.workspaceId,
      imageStore,
    });
    owned = [{ doc, ref: lib.ref }];
    for (const [key, bytes] of bodies) {
      doc.addImage(key, bytes);
      doc
        .getPages()[0]!
        .sceneGraph.addNode(
          createNode('image', { image: { src: key, fit: 'cover' } }),
        );
    }
    const save = vi.fn(async (_bytes: Uint8Array) => 'saved' as const);
    const host = platform.getClientHost();
    vi.spyOn(platform, 'getClientHost').mockReturnValue({
      ...host,
      localLibrary: lib.host,
      files: { ...host.files, save },
    });
    const identity = await catalog.getLocalIdentity();
    failing = true;
    await expect(
      catalog.createWorkspace({
        id: 'same-id' as WorkspaceId,
        name: 'Pending',
        location: { kind: 'draft', userId: identity.userId },
        actorId: identity.userId,
        at: Date.now(),
      }),
    ).rejects.toThrow();
    try {
      render(<LocalCatalogFailure />);
      fireEvent.click(
        await screen.findByRole('button', { name: 'Export recovery copy' }),
      );
      if (missing) {
        await screen.findByText(/Storage is still unavailable/);
        expect(save).not.toHaveBeenCalled();
      } else {
        await waitFor(() => expect(save).toHaveBeenCalledOnce());
        const bytes = save.mock.calls[0]![0];
        const parts = await decodePendingLocalRecovery(bytes);
        const part = parts.find((part) => part.kind === 'document')!;
        const detached = await WorkspaceDoc.createEphemeralFromSnapshot(
          { workspaceId: doc.id, update: part.update, revision: 'recovery' },
          { imageStore: null },
        );
        try {
          for (const [key, body] of bodies)
            expect(await detached.loadImage(key)).toEqual(body);
        } finally {
          await detached.destroy();
        }
        // Retire live document owners before applying the offered archive.
        await doc.destroy();
        owned = [];
        failing = false;
        await catalog.destroy();
        const target = await lib.host.open('test-user');
        const reopenedCatalog = await createLocalWorkspaceCatalog({
          storage: target.storage,
          values: target.values,
          origin: lib.ref.origin,
          seedWorkspace: false,
        });
        try {
          expect(
            await importLocalRecovery({
              bytes,
              target,
              catalog: reopenedCatalog,
            }),
          ).toEqual([lib.ref]);
        } finally {
          await reopenedCatalog.destroy();
          await target.close();
        }
      }
    } finally {
      vi.restoreAllMocks();
      cleanup();
      failing = false;
      await doc.destroy();
      owned = [];
      await catalog.destroy();
    }
  },
);
