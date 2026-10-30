import { expect, it, vi } from 'vitest';
import {
  WorkspaceDoc,
  createLocalWorkspaceCatalog,
  getLocalWorkspaceCatalogBinding,
} from '@repo/workspace';
import { localLibraryFixture } from '../workspace-runtime/_library';
it('keeps local trash indefinitely and restores metadata without deleting the document bytes', async () => {
  const lib = localLibraryFixture();
  const release = vi.spyOn(lib.storage, 'releaseOwned');
  const catalog = await createLocalWorkspaceCatalog({
    storage: lib.storage,
    values: lib.values,
  });
  const team = (await catalog.getCurrentTeam())!,
    project = (await catalog.listProjects(team.id))[0]!;
  const [file] = await catalog.listWorkspaces({
    kind: 'project',
    teamId: team.id,
    projectId: project.id,
  });
  const actor = (await catalog.getLocalIdentity()).userId;
  const binding = getLocalWorkspaceCatalogBinding(catalog)!;
  const reservation = await lib.storage.reserve(file!.id, 'trash-proof');
  const document = await WorkspaceDoc.open({
    workspaceId: file!.id,
    storage: lib.storage.forDocument(file!.id),
  });
  document.addImage('retained', new Uint8Array([0, 255, 9]));
  await document.flushPersistence();
  await document.destroy();
  await lib.storage.markPopulated(reservation);
  await lib.storage.markPublished(reservation);
  await catalog.trashWorkspace(file!.id, actor, 1);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2036-01-01'));
  try {
    expect((await binding.trash.list()).map((item) => item.id)).toEqual([
      file!.id,
    ]);
    await binding.trash.restore(file!.id, actor, Date.now());
    expect(await catalog.getWorkspace(file!.id)).toMatchObject({
      trashedAt: null,
    });
    expect(await binding.trash.list()).toHaveLength(0);
    const reopened = await WorkspaceDoc.open({
      workspaceId: file!.id,
      storage: lib.storage.forDocument(file!.id),
    });
    expect(reopened.getImage('retained')).toEqual(new Uint8Array([0, 255, 9]));
    await reopened.destroy();
  } finally {
    vi.useRealTimers();
    await catalog.destroy();
  }
  expect(release).not.toHaveBeenCalled();
});
