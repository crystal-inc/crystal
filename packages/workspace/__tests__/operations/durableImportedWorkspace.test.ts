import { WorkspaceWriteError } from '../../src/persistence/types';
import { expect, it, vi } from 'vitest';
import {
  createImportedWorkspace,
  flushPendingImports,
} from '../../src/operations/createImportedWorkspace';
import { WorkspaceDoc } from '../../src/design-document/WorkspaceDoc';
import { durableStorageRig } from '../persistence/_durableStorageRig';
it('retry_import_publishes_once and the populated document survives reopening', async () => {
  const rig = durableStorageRig('import');
  const register = vi.fn(async () => {}),
    populate = vi.fn(async (doc: WorkspaceDoc) => {
      doc.ydoc.getMap('images').set('asset', new Uint8Array([0, 127, 255]));
    });
  const options = {
    workspaceId: 'doc',
    workspaceName: 'Imported',
    namespace: rig.storage,
    attemptId: 'same-attempt',
    register,
  };
  const first = await createImportedWorkspace(options, populate);
  await first.dispose();
  const retry = await createImportedWorkspace(options, populate);
  expect(register).toHaveBeenCalledTimes(1);
  expect(populate).toHaveBeenCalledTimes(1);
  await retry.dispose();
  const reopened = await WorkspaceDoc.open({
    workspaceId: 'doc',
    storage: rig.storage.forDocument('doc'),
  });
  expect(reopened.ydoc.getMap('images').get('asset')).toEqual(
    new Uint8Array([0, 127, 255]),
  );
  await reopened.destroy();
});
it('a losing import cannot delete a document reserved by another attempt', async () => {
  const rig = durableStorageRig('losing');
  const owned = await rig.storage.reserve('doc', 'winner');
  await expect(
    createImportedWorkspace(
      {
        workspaceId: 'doc',
        workspaceName: 'Loser',
        namespace: rig.storage,
        attemptId: 'loser',
        register: async () => {},
      },
      async () => {},
    ),
  ).rejects.toThrow();
  expect(await rig.storage.inspect(owned)).toBe('reserved');
});
it('a populated private import resumes after a failed publication', async () => {
  const rig = durableStorageRig('resume');
  const populate = vi.fn(async (doc: WorkspaceDoc) => {
    doc.pluginData.writePrivate({
      targetId: 'document',
      pluginId: 'plugin.fixture',
      key: 'value',
      value: '7',
    });
  });
  const register = vi.fn(async (): Promise<void> => {
    throw new Error('publication unavailable');
  });
  const options = {
    workspaceId: 'doc',
    workspaceName: 'Imported',
    namespace: rig.storage,
    attemptId: 'attempt',
    register,
  };
  await expect(createImportedWorkspace(options, populate)).rejects.toThrow(
    'publication unavailable',
  );
  register.mockImplementation(async () => {});
  const retried = await createImportedWorkspace(options, populate);
  expect(populate).toHaveBeenCalledTimes(1);
  await retried.dispose();
});
it('restarts a private interrupted population without retaining its partial document', async () => {
  const rig = durableStorageRig('interrupted');
  await rig.storage.reserve('doc', 'attempt');
  const partial = await WorkspaceDoc.open({
    workspaceId: 'doc',
    storage: rig.storage.forDocument('doc'),
  });
  partial.ydoc.getMap('images').set('incomplete', new Uint8Array([1]));
  await partial.flushPersistence();
  await partial.destroy();
  const finished = await createImportedWorkspace(
    {
      workspaceId: 'doc',
      workspaceName: 'Imported',
      namespace: rig.storage,
      attemptId: 'attempt',
      register: async () => {},
    },
    async (doc) => {
      doc.ydoc.getMap('images').set('complete', new Uint8Array([2]));
    },
  );
  await finished.dispose();
  const reopened = await WorkspaceDoc.open({
    workspaceId: 'doc',
    storage: rig.storage.forDocument('doc'),
  });
  expect(reopened.ydoc.getMap('images').has('incomplete')).toBe(false);
  expect(reopened.ydoc.getMap('images').get('complete')).toEqual(
    new Uint8Array([2]),
  );
  await reopened.destroy();
});
it('drains a failed private import before resetting its storage on retry', async () => {
  const rig = durableStorageRig('failed-drain');
  rig.beforeAppend = async () => {
    throw new WorkspaceWriteError('not-committed', 'Disk full');
  };
  let attempt = 0;
  const populate = async (doc: WorkspaceDoc) => {
    attempt++;
    if (attempt === 2)
      expect(doc.ydoc.getMap('images').has('partial')).toBe(false);
    doc.ydoc
      .getMap('images')
      .set(attempt === 1 ? 'partial' : 'complete', new Uint8Array([1]));
  };
  const options = {
    workspaceId: 'doc',
    workspaceName: 'Import',
    namespace: rig.storage,
    attemptId: 'attempt',
    register: async () => {},
  };
  await expect(createImportedWorkspace(options, populate)).rejects.toThrow();
  rig.beforeAppend = undefined;
  const retry = await createImportedWorkspace(options, populate);
  await retry.dispose();
});

it('library retirement waits for an accepted import and releases its unclaimed handoff', async () => {
  const rig = durableStorageRig('active-retirement');
  let unblock!: () => void, populated!: () => void;
  const blocked = new Promise<void>((resolve) => {
    unblock = resolve;
  });
  const started = new Promise<void>((resolve) => {
    populated = resolve;
  });
  const register = vi.fn(async () => {});
  const importing = createImportedWorkspace(
    {
      workspaceId: 'document',
      workspaceName: 'Import',
      namespace: rig.storage,
      attemptId: 'attempt',
      register,
    },
    async (doc) => {
      populated();
      await blocked;
      doc.ydoc.getMap('images').set('value', new Uint8Array([7]));
    },
  );
  await started;
  let finished = false;
  const retiring = flushPendingImports(rig.storage.libraryId).then(() => {
    finished = true;
  });
  await new Promise((resolve) => setTimeout(resolve, 5));
  expect(finished).toBe(false);
  unblock();
  await importing;
  await retiring;
  expect(register).toHaveBeenCalledTimes(1);
  const opened = await WorkspaceDoc.open({
    workspaceId: 'document',
    storage: rig.storage.forDocument('document'),
  });
  expect(opened.ydoc.getMap('images').get('value')).toEqual(
    new Uint8Array([7]),
  );
  await opened.destroy();
});
