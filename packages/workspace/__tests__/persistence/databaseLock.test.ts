import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestWebLocks } from '../../src/testing';
beforeEach(() => vi.stubGlobal('navigator', { locks: createTestWebLocks() }));
afterEach(() => vi.unstubAllGlobals());
import * as Y from 'yjs';
import { deleteWorkspaceDatabaseIfUnused } from '../../src/persistence/databaseLock';
import { Persistence } from '../../src/persistence/Persistence';
import { compactResourcesDbName, compactWorkspaceDbName } from '../../src/persistence/CompactPersistence';
import { parseAcquisitionDbName, workspaceDbName } from '../../src/persistence/types';

const exists = async (name: string) =>
  (await indexedDB.databases()).some((database) => database.name === name);

describe('workspace database ownership', () => {
  it('never deletes a database an open document holds, and deletes it once released', async () => {
    const name = workspaceDbName('w1', 'session-key');
    const doc = new Y.Doc();
    const persistence = new Persistence(name, doc);
    await persistence.whenSynced();
    doc.getMap('m').set('k', 1);

    expect(await deleteWorkspaceDatabaseIfUnused(name)).toBe('in-use');
    expect(await exists(name)).toBe(true);

    await persistence.destroy();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(await deleteWorkspaceDatabaseIfUnused(name)).toBe('deleted');
    expect(await exists(name)).toBe(false);
  });

  it('reads back the workspace and cache key of an acquired database only', () => {
    expect(parseAcquisitionDbName(workspaceDbName('w1', 'abc'))).toEqual({
      workspaceId: 'w1',
      cacheKey: 'abc',
    });
    expect(parseAcquisitionDbName(workspaceDbName('w1'))).toBeNull();
    expect(parseAcquisitionDbName('designer-acquisition-not json')).toBeNull();
  });

  // A compact copy of an ended session's document is collected like a Yjs one;
  // unparsed, it was kept forever (two 100k-node copies in one profile).
  it('reads back the workspace and cache key of an acquired compact store', () => {
    const base = workspaceDbName('w1', 'abc');
    for (const name of [compactWorkspaceDbName(base), compactResourcesDbName(base)])
      expect(parseAcquisitionDbName(name)).toEqual({ workspaceId: 'w1', cacheKey: 'abc' });
    expect(parseAcquisitionDbName(compactWorkspaceDbName(workspaceDbName('w1')))).toBeNull();
    expect(parseAcquisitionDbName(`${base}:other`)).toBeNull();
  });
});
