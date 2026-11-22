import {
  WorkspaceDoc,
  type WorkspaceDocOptions,
  type LocalWorkspaceCatalogBinding,
} from '@repo/workspace';
import type {
  KeyedValueStore,
  WorkspaceStorageBinding,
} from '@repo/workspace/persistence';
import { createLocalImageStore } from './localImageStore';
import { createLocalResourceOwner } from './localResourceOwner';

type ResourceOwner = {
  storage: WorkspaceStorageBinding;
  images: ReturnType<typeof createLocalImageStore>;
  resources: ReturnType<typeof createLocalResourceOwner>;
  retire(): Promise<void>;
};
// Canonical IO/preparation belongs to the pooled Doc, not an editor or import borrower.
const owners = new WeakMap<WorkspaceDoc, ResourceOwner>();

/** Bind every native import path before opening the pooled document. */
export async function acquireLocalImportedDocument(
  binding: LocalWorkspaceCatalogBinding,
  document: WorkspaceDocOptions & { storage: WorkspaceStorageBinding },
  missingImages?: ReadonlySet<string>,
) {
  const lease = await binding.acquireDocument?.(document.workspaceId);
  if (lease && lease.storage.poolKey !== document.storage.poolKey) {
    await lease.close();
    throw new Error('Import storage belongs to a different native document');
  }
  return openLocalWorkspaceDocument({
    document: { ...document, storage: lease?.storage ?? document.storage },
    values: lease?.values ?? binding.values,
    releaseStorage: () => lease?.close() ?? Promise.resolve(),
    missingImages,
  });
}

export async function openLocalWorkspaceDocument(input: {
  document: WorkspaceDocOptions & { storage: WorkspaceStorageBinding };
  values: KeyedValueStore;
  releaseStorage(): Promise<void>;
  missingImages?: ReadonlySet<string>;
}) {
  const images = createLocalImageStore(
    input.values,
    input.document.workspaceId,
  );
  let doc: WorkspaceDoc;
  try {
    doc = await WorkspaceDoc.open({ ...input.document, imageStore: images });
  } catch (error) {
    images.dispose();
    await input.releaseStorage();
    throw error;
  }
  let owner = owners.get(doc);
  if (owner) {
    images.dispose();
    try {
      await input.releaseStorage();
    } catch (error) {
      await doc.destroy();
      throw error;
    }
  } else {
    let resources: ReturnType<typeof createLocalResourceOwner>;
    try {
      resources = createLocalResourceOwner(doc, undefined, { images });
      doc.setPersistencePreparation(resources);
    } catch (error) {
      try {
        await doc.destroy();
      } finally {
        images.dispose();
        await input.releaseStorage();
      }
      throw error;
    }
    let closing: Promise<void> | undefined;
    let closed = false;
    const retire = (): Promise<void> => {
      if (!doc.ydoc.isDestroyed || closed) return Promise.resolve();
      return (closing ??= (async () => {
        resources.dispose();
        images.dispose();
        await input.releaseStorage();
        closed = true;
      })().catch((error) => {
        closing = undefined;
        throw error;
      }));
    };
    owner = { images, resources, storage: input.document.storage, retire };
    owners.set(doc, owner);
    doc.subscribeDestroyed(() => {
      void retire().catch(() => {});
    });
  }
  const canonical = owner;
  const finishImport =
    input.missingImages &&
    canonical.resources.acceptImportedPlaceholders(input.missingImages);
  let releasing: Promise<void> | undefined;
  return {
    doc,
    storage: canonical.storage,
    async flush() {
      await canonical.images.flush();
      await doc.flushPersistence();
    },
    async prepareForPublication() {
      canonical.resources.auditExisting();
      do {
        await canonical.resources.prepare('direct');
      } while (canonical.resources.pending());
      await doc.flushPersistence();
      finishImport?.();
    },
    close(): Promise<void> {
      finishImport?.();
      return (releasing ??= (async () => {
        await canonical.images.flush();
        await doc.destroy();
        await canonical.retire();
      })().catch((error) => {
        releasing = undefined;
        throw error;
      }));
    },
  };
}
