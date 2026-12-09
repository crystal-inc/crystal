import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { createTestWebLocks } from '@repo/workspace/testing';
beforeEach(() => vi.stubGlobal('navigator', { locks: createTestWebLocks() }));
import { Persistence, workspaceDbName } from '@repo/workspace';
import { collectStaleDocumentCaches } from '@/features/workspace-catalog/documentCaches/collectStaleDocumentCaches';
import { createDocumentCacheRegistry } from '@/features/workspace-catalog/documentCaches/documentCacheRegistry';

const current = {
  endpoint: 'http://api.test/',
  accountId: 'u1',
  sessionId: 's2',
};
const ended = { ...current, sessionId: 's1' };
const keyFor = (owner: typeof current, workspaceId: string) =>
  `${owner.sessionId}:${workspaceId}`;

async function createDatabase(name: string) {
  const doc = new Y.Doc();
  const persistence = new Persistence(name, doc);
  await persistence.whenSynced();
  doc.getMap('m').set('k', 1);
  return persistence;
}

const names = async () =>
  (await indexedDB.databases()).flatMap(({ name }) => (name ? [name] : []));

async function run(pending: ReadonlySet<string> = new Set()) {
  return collectStaleDocumentCaches({
    current,
    registry: createDocumentCacheRegistry(),
    databaseNames: names,
    currentCacheKey: (workspaceId) => keyFor(current, workspaceId),
    hasPendingForWorkspace: async (workspaceId) => pending.has(workspaceId),
  });
}

afterEach(async () => {
  for (const name of await names()) indexedDB.deleteDatabase(name);
  vi.unstubAllGlobals();
});

describe('collecting ended sessions’ document caches', () => {
  it('deletes a copy owned by an ended session and keeps the current session’s', async () => {
    const registry = createDocumentCacheRegistry();
    const old = workspaceDbName('w1', keyFor(ended, 'w1'));
    const live = workspaceDbName('w1', keyFor(current, 'w1'));
    for (const [name, owner] of [
      [old, ended],
      [live, current],
    ] as const) {
      await (await createDatabase(name)).destroy();
      await registry.record({ dbName: name, workspaceId: 'w1', owner });
    }
    await new Promise((resolve) => setTimeout(resolve, 0));

    const report = await run();

    expect(report.deleted).toEqual([old]);
    expect(await names()).toContain(live);
    expect(await names()).not.toContain(old);
    expect(await registry.get(old)).toBeNull();
  });

  it('keeps an ended session’s copy while the outbox holds anything for its workspace', async () => {
    const registry = createDocumentCacheRegistry();
    const old = workspaceDbName('w2', keyFor(ended, 'w2'));
    await (await createDatabase(old)).destroy();
    await registry.record({ dbName: old, workspaceId: 'w2', owner: ended });
    await new Promise((resolve) => setTimeout(resolve, 0));

    const report = await run(new Set(['w2']));

    expect(report.deleted).toEqual([]);
    expect(report.kept).toContainEqual({
      dbName: old,
      reason: 'pending-outbox',
    });
    expect(await names()).toContain(old);
  });

  it('never deletes a copy a tab still has open', async () => {
    const registry = createDocumentCacheRegistry();
    const old = workspaceDbName('w3', keyFor(ended, 'w3'));
    const open = await createDatabase(old);
    await registry.record({ dbName: old, workspaceId: 'w3', owner: ended });

    const report = await run();

    expect(report.kept).toContainEqual({ dbName: old, reason: 'in-use' });
    expect(await names()).toContain(old);
    await open.destroy();
  });

  it('keeps an unrecorded copy for the current session, collecting it only after that session', async () => {
    const own = workspaceDbName('w4', keyFor(current, 'w4'));
    const unknown = workspaceDbName('w5', 'a-key-this-session-never-made');
    for (const name of [own, unknown])
      await (await createDatabase(name)).destroy();
    await new Promise((resolve) => setTimeout(resolve, 0));

    const first = await run();
    expect(first.deleted).toEqual([]);
    const registry = createDocumentCacheRegistry();
    expect(await registry.get(own)).toMatchObject({ owner: current });
    expect(await registry.get(unknown)).toMatchObject({
      owner: current,
      adopted: true,
    });

    // The next session collects what this one could not prove was its own.
    const later = await collectStaleDocumentCaches({
      current: { ...current, sessionId: 's3' },
      registry,
      databaseNames: names,
      currentCacheKey: (workspaceId) => `s3:${workspaceId}`,
      hasPendingForWorkspace: async () => false,
    });
    expect([...later.deleted].sort()).toEqual([own, unknown].sort());
  });

  it('forgets records whose database is gone', async () => {
    const registry = createDocumentCacheRegistry();
    const name = workspaceDbName('w6', 'gone');
    await registry.record({ dbName: name, workspaceId: 'w6', owner: ended });
    await run();
    expect(await registry.get(name)).toBeNull();
  });
});
