import { getToastsSnapshot } from '@repo/ui-kit/feedback/notify';
import { afterEach, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import {
  WorkspaceDoc,
  createLocalWorkspaceCatalog,
  installWorkspaceImageStoreProvider,
  type WorkspaceRef,
} from '@repo/workspace';
import { createLocalDocumentRecovery } from '@/features/local-library/localDocumentRecovery';
import { createPendingLocalRecovery } from '@/features/local-library/pendingLocalRecovery';
import { localLibraryFixture } from '../workspace-runtime/_library';
import { applyPatch, collectAssets, diff, fromWorkspace, parse } from '@repo/crystal-format';
import { importLocalRecovery, inspectLocalRecovery } from '@/features/local-library/importLocalRecovery';
import { computeImageHash } from '@repo/shared';
import { createNode } from '@repo/engine/nodes';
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
  const bytes = await createLocalDocumentRecovery(source, lib.ref);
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
it('recovers an already-saved workspace from an older importer with a missing override body', async () => {
  const lib = localLibraryFixture();
  const target = await lib.host.open('test-user');
  const catalog = await createLocalWorkspaceCatalog({ storage: target.storage, values: target.values, seedWorkspace: false });
  const source = await WorkspaceDoc.createEphemeral({ workspaceId: lib.ref.workspaceId, imageStore: null });
  const pageId = source.getPages()[0]!.id;
  const image = computeImageHash(new Uint8Array([7]));
  const overrides = [{ layerPath: ['photo'], property: { kind: 'component-field', component: 'image', path: ['src'] }, value: { kind: 'value', value: image } }];
  const parsed = parse(`<Crystal><Page id="${pageId}"><ComponentSet id="s" axes={[]} defaultVariant="v"><Variant id="v" variant={{}}>
    <Image id="base" layer="photo" src="original"/></Variant></ComponentSet><Instance id="inst" of="v" ofSet="s" overrides={${JSON.stringify(overrides)}}/></Page></Crystal>`, { mode: 'strict' });
  if (!parsed.ok) throw Error('Invalid fixture');
  try {
    // An old importer saved the scene and the original image, with no record of the omission.
    source.addImage('original', new Uint8Array([1]));
    const applied = await applyPatch(source, diff(fromWorkspace(source), parsed.doc), { label: 'Legacy import' });
    expect(applied.rejected).toEqual([]);
    const prior = await WorkspaceDoc.createEphemeralFromSnapshot(source.captureSnapshot(), { imageStore: null });
    let bytes: Uint8Array;
    try {
      await expect(prior.captureEmbeddedSnapshot()).rejects.toThrow(image);
      bytes = await createLocalDocumentRecovery(prior, lib.ref);
      expect(getToastsSnapshot()).toContainEqual(expect.objectContaining({ severity: 'warning', message: expect.stringContaining(image) }));
    } finally {
      await prior.destroy();
    }
    const inspected = await inspectLocalRecovery({ bytes, target, catalog });
    expect(inspected.missingOverrideImages).toEqual([image]);
    const [ref] = await importLocalRecovery({ bytes, target, catalog });
    const recovered = await WorkspaceDoc.open({ workspaceId: ref!.workspaceId, storage: target.storage.forDocument(ref!.workspaceId), imageStore: null });
    try {
      expect(recovered.getPage(pageId)!.sceneGraph.getNode('inst')?.components.instanceOverrides?.properties).toEqual(overrides);
      expect(await recovered.loadImage('original')).toEqual(new Uint8Array([1]));
      await expect(collectAssets(recovered, fromWorkspace(recovered))).rejects.toThrow(image);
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
  const bytes = await createLocalDocumentRecovery(source, lib.ref);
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
  const bytes = await createLocalDocumentRecovery(source, ref);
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
