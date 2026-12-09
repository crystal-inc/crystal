import { afterEach, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { collectAssets, fromWorkspace } from '@repo/crystal-format';
import { createNode } from '@repo/engine/nodes';
import { computeImageHash } from '@repo/shared';
import { getToastsSnapshot } from '@repo/ui-kit/feedback/notify';
import {
  WorkspaceDoc,
  createLocalWorkspaceCatalog,
  installWorkspaceImageStoreProvider,
  type WorkspaceRef,
} from '@repo/workspace';
import { createLocalDocumentRecovery } from '@/features/local-library/localDocumentRecovery';
import { createPendingLocalRecovery } from '@/features/local-library/pendingLocalRecovery';
import {
  importLocalRecovery,
  inspectLocalRecovery,
} from '@/features/local-library/importLocalRecovery';
import { localLibraryFixture } from '../workspace-runtime/_library';
import { installLegacyImageOverride } from './_legacyImageRecovery';
afterEach(() => installWorkspaceImageStoreProvider(null));
it('refuses recovery against a catalog from another native library before staging any content', async () => {
  const lib = localLibraryFixture(),
    other = localLibraryFixture();
  const target = await lib.host.open('test-user'),
    foreign = await other.host.open('test-user');
  const catalog = await createLocalWorkspaceCatalog({
    storage: foreign.storage,
    values: foreign.values,
    seedWorkspace: false,
  });
  const source = await WorkspaceDoc.createEphemeral({
    workspaceId: 'same-id',
    imageStore: null,
  });
  const { bytes } = await createLocalDocumentRecovery(source, lib.ref);
  const before = vi.mocked(lib.journal.append).mock.calls.length;
  try {
    await expect(
      importLocalRecovery({ bytes, target, catalog }),
    ).rejects.toThrow(/catalog.*library/i);
    expect(vi.mocked(lib.journal.append).mock.calls.length).toBe(before);
  } finally {
    await source.destroy();
    await catalog.destroy();
    await target.close();
    await foreign.close();
  }
});
it('restores an older backup with an external image link and keeps the other layers editable', async () => {
  const lib = localLibraryFixture();
  const target = await lib.host.open('test-user');
  const catalog = await createLocalWorkspaceCatalog({
    storage: target.storage,
    values: target.values,
    seedWorkspace: false,
  });
  const source = await WorkspaceDoc.createEphemeral({
    workspaceId: lib.ref.workspaceId,
    imageStore: null,
  });
  const link = 'https://example.org/photo.png';
  const image = createNode('image', { image: { src: link, fit: 'fill' } });
  const rect = createNode('rect');
  try {
    const page = source.getPages()[0]!;
    page.sceneGraph.addNode(image);
    page.sceneGraph.addNode(rect);
    const { bytes } = await createLocalDocumentRecovery(source, lib.ref);
    const archive = { bytes, target, catalog };
    const first = await inspectLocalRecovery(archive);
    const second = await inspectLocalRecovery(archive);
    expect(first.kind === 'document' && first.source.update).toEqual(
      second.kind === 'document' && second.source.update,
    );
    const pending = await createPendingLocalRecovery([
      {
        kind: 'document',
        accountId: target.accountId,
        libraryId: target.libraryId,
        workspaceId: source.id,
        update: source.captureSnapshot().update,
      },
    ]);
    const pendingArchive = { ...archive, bytes: pending };
    await importLocalRecovery(pendingArchive);
    const firstAppend = vi.mocked(lib.journal.append).mock.lastCall?.[0];
    expect(firstAppend?.streamId).toBe(source.id);
    await importLocalRecovery(pendingArchive);
    expect(vi.mocked(lib.journal.append).mock.lastCall?.[0]).toEqual(
      firstAppend,
    );
    const [ref] = await importLocalRecovery(archive);
    const restored = await WorkspaceDoc.open({
      workspaceId: ref!.workspaceId,
      storage: target.storage.forDocument(ref!.workspaceId),
      imageStore: null,
    });
    try {
      const graph = restored.getPage(page.id)!.sceneGraph;
      expect(restored.isImportedImagePlaceholder(link, 'linked')).toBe(true);
      expect(graph.getNode(image.id)?.components.image?.src).toBe(link);
      await restored.atomic('Move rectangle', () =>
        graph.updateComponent(rect.id, 'transform', { x: 13 }),
      );
      expect(graph.getNode(rect.id)?.components.transform.x).toBe(13);
    } finally {
      await restored.destroy();
    }
  } finally {
    await source.destroy();
    await target.close();
    await catalog.destroy();
  }
});

it('recovers an already-saved workspace from an older importer with a missing override body', async () => {
  const lib = localLibraryFixture();
  const target = await lib.host.open('test-user');
  const catalog = await createLocalWorkspaceCatalog({
    storage: target.storage,
    values: target.values,
    seedWorkspace: false,
  });
  const source = await WorkspaceDoc.createEphemeral({
    workspaceId: lib.ref.workspaceId,
    imageStore: null,
  });
  try {
    const { image, overrides, pageId } =
      await installLegacyImageOverride(source);
    const prior = await WorkspaceDoc.createEphemeralFromSnapshot(
      source.captureSnapshot(),
      { imageStore: null },
    );
    let bytes: Uint8Array;
    try {
      await expect(prior.captureEmbeddedSnapshot()).rejects.toThrow(image);
      const file = await createLocalDocumentRecovery(prior, lib.ref);
      bytes = file.bytes;
      expect(file.missingOverrideImages).toEqual([image]);
      expect(getToastsSnapshot()).toEqual([]);
    } finally {
      await prior.destroy();
    }
    const inspected = await inspectLocalRecovery({ bytes, target, catalog });
    expect(inspected.missingOverrideImages).toEqual([image]);
    const [ref] = await importLocalRecovery({ bytes, target, catalog });
    expect(getToastsSnapshot()).toEqual([]);
    const recovered = await WorkspaceDoc.open({
      workspaceId: ref!.workspaceId,
      storage: target.storage.forDocument(ref!.workspaceId),
      imageStore: null,
    });
    try {
      expect(
        recovered.getPage(pageId)!.sceneGraph.getNode('inst')?.components
          .instanceOverrides?.properties,
      ).toEqual(overrides);
      expect(await recovered.loadImage('original')).toEqual(
        new Uint8Array([1]),
      );
      const partial = await collectAssets(recovered, fromWorkspace(recovered));
      expect(partial.images.has(image)).toBe(false);
      expect(partial.images.get('original')).toEqual(new Uint8Array([1]));
      recovered.addImage(image, new Uint8Array([7]));
      const restored = await recovered.captureRecoverySnapshot();
      expect(restored.missingOverrideImages).toEqual([]);
      const saved = await collectAssets(recovered, fromWorkspace(recovered));
      expect(saved.images.get(image)).toEqual(new Uint8Array([7]));
    } finally {
      await recovered.destroy();
    }
  } finally {
    await source.destroy();
    await catalog.destroy();
    await target.close();
  }
});

it('rejects an emergency archive with unavailable external images before any append or cloud lookup', async () => {
  const lib = localLibraryFixture(),
    target = await lib.host.open('test-user');
  const catalog = await createLocalWorkspaceCatalog({
    storage: target.storage,
    values: target.values,
    seedWorkspace: false,
  });
  const source = await WorkspaceDoc.createEphemeral({
    workspaceId: 'same-id',
    imageStore: { peek: () => null, put: () => {}, load: async () => null },
  });
  const body = new Uint8Array([41, 42]),
    key = computeImageHash(body);
  source.addImage(key, body);
  source
    .getPages()[0]!
    .sceneGraph.addNode(
      createNode('image', { image: { src: key, fit: 'cover' } }),
    );
  const bytes = await createPendingLocalRecovery([
    {
      kind: 'document',
      accountId: target.accountId,
      libraryId: target.libraryId,
      workspaceId: source.id,
      update: source.captureSnapshot().update,
    },
  ]);
  const cloud = vi.fn(() => ({
    peek: () => body,
    put: () => {},
    load: async () => body,
  }));
  installWorkspaceImageStoreProvider(cloud);
  const before = vi.mocked(lib.journal.append).mock.calls.length;
  try {
    await expect(
      importLocalRecovery({ bytes, target, catalog }),
    ).rejects.toThrow(/unavailable/);
    expect(vi.mocked(lib.journal.append).mock.calls.length).toBe(before);
    expect(cloud).not.toHaveBeenCalled();
  } finally {
    await source.destroy();
    await catalog.destroy();
    await target.close();
  }
});
it('imports complete image recovery without constructing a hosted image provider', async () => {
  const lib = localLibraryFixture(),
    target = await lib.host.open('test-user');
  const catalog = await createLocalWorkspaceCatalog({
    storage: target.storage,
    values: target.values,
    seedWorkspace: false,
  });
  const source = await WorkspaceDoc.createEphemeral({
    workspaceId: 'same-id',
    imageStore: null,
  });
  const body = new Uint8Array([51, 52]),
    key = computeImageHash(body);
  source.addImage(key, body);
  source
    .getPages()[0]!
    .sceneGraph.addNode(
      createNode('image', { image: { src: key, fit: 'cover' } }),
    );
  const { bytes } = await createLocalDocumentRecovery(source, lib.ref);
  const cloud = vi.fn(() => ({
    peek: () => null,
    put: () => {},
    load: async () => null,
  }));
  installWorkspaceImageStoreProvider(cloud);
  try {
    const [ref] = await importLocalRecovery({ bytes, target, catalog });
    const reopened = await WorkspaceDoc.open({
      workspaceId: ref!.workspaceId,
      storage: target.storage.forDocument(ref!.workspaceId),
      imageStore: null,
    });
    try {
      expect(await reopened.loadImage(key)).toEqual(body);
    } finally {
      await reopened.destroy();
    }
    expect(cloud).not.toHaveBeenCalled();
  } finally {
    await source.destroy();
    await catalog.destroy();
    await target.close();
  }
});
it('restores a complete emergency document as an idempotent separate native file without an extra seeded page', async () => {
  const lib = localLibraryFixture();
  const target = await lib.host.open('test-user');
  const catalog = await createLocalWorkspaceCatalog({
    storage: target.storage,
    values: target.values,
    seedWorkspace: false,
  });
  const source = await WorkspaceDoc.createEphemeral({ workspaceId: 'same-id' });
  source.renamePage(source.getPages()[0]!.id, 'Retained unsaved edit');
  const ref: WorkspaceRef = { workspaceId: source.id, origin: lib.ref.origin };
  const { bytes } = await createLocalDocumentRecovery(source, ref);
  try {
    const first = await importLocalRecovery({ bytes, target, catalog });
    const second = await importLocalRecovery({ bytes, target, catalog });
    expect(second).toEqual(first);
    expect(first[0]!.workspaceId).not.toBe(source.id);
    const reopened = await WorkspaceDoc.open({
      workspaceId: first[0]!.workspaceId,
      storage: target.storage.forDocument(first[0]!.workspaceId),
    });
    try {
      expect(reopened.getPages().map((page) => page.name)).toEqual([
        'Retained unsaved edit',
      ]);
    } finally {
      await reopened.destroy();
    }
  } finally {
    await source.destroy();
    await catalog.destroy();
    await target.close();
  }
});
it('rejects a foreign account and a pending archive for another library before any native append', async () => {
  const lib = localLibraryFixture();
  const target = await lib.host.open('test-user');
  const catalog = await createLocalWorkspaceCatalog({
    storage: target.storage,
    values: target.values,
    seedWorkspace: false,
  });
  const update = Y.encodeStateAsUpdate(new Y.Doc());
  try {
    for (const scope of [
      { accountId: 'someone-else', libraryId: target.libraryId },
      { accountId: target.accountId, libraryId: crypto.randomUUID() },
    ]) {
      const bytes = await createPendingLocalRecovery([
        { kind: 'document', ...scope, workspaceId: 'same-id', update },
      ]);
      const before = vi.mocked(lib.journal.append).mock.calls.length;
      await expect(
        importLocalRecovery({ bytes, target, catalog }),
      ).rejects.toThrow(/same account and library/);
      expect(vi.mocked(lib.journal.append).mock.calls.length).toBe(before);
    }
  } finally {
    await catalog.destroy();
    await target.close();
  }
});
it('rejects malformed catalog recovery before changing the live catalog', async () => {
  const lib = localLibraryFixture();
  const target = await lib.host.open('test-user');
  const catalog = await createLocalWorkspaceCatalog({
    storage: target.storage,
    values: target.values,
    seedWorkspace: false,
  });
  const { getLocalWorkspaceCatalogBinding } = await import('@repo/workspace');
  const binding = getLocalWorkspaceCatalogBinding(catalog)!;
  const before = await binding.captureRecovery();
  const bad = new Y.Doc();
  bad.getMap('workspaces').set('malformed', 'not a catalog record');
  try {
    await expect(
      binding.restoreRecovery(Y.encodeStateAsUpdate(bad), before.bootstrap),
    ).rejects.toThrow();
    expect((await binding.captureRecovery()).update).toEqual(before.update);
  } finally {
    bad.destroy();
    await catalog.destroy();
    await target.close();
  }
});
