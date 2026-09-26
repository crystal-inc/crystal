import { afterEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { workspaceDbName } from '@repo/workspace';
import { createWorkspacePreviewSource } from '@/features/workspace-preview/generation/workspacePreviewSource';

const databases: string[] = [];

function request<T>(open: () => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const req = open();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/** Replays what y-indexeddb persisted, the way the next open would load it. */
async function persistedState(name: string): Promise<Y.Doc> {
  const doc = new Y.Doc();
  const db = await request(() => indexedDB.open(name));
  try {
    if (!db.objectStoreNames.contains('updates')) return doc;
    const updates = await request(
      () =>
        db.transaction('updates').objectStore('updates').getAll() as IDBRequest<
          Uint8Array[]
        >,
    );
    for (const update of updates) Y.applyUpdate(doc, update);
    return doc;
  } finally {
    db.close();
  }
}

afterEach(async () => {
  for (const name of databases.splice(0))
    await request(() => indexedDB.deleteDatabase(name));
});

describe('workspace preview source', () => {
  it('never seeds a workspace that has no local document', async () => {
    const workspaceId = `uncached-${crypto.randomUUID()}`;
    databases.push(workspaceDbName(workspaceId));

    const document = await createWorkspacePreviewSource().open(
      workspaceId as never,
    );

    const persisted = await persistedState(workspaceDbName(workspaceId));
    expect(persisted.share.size).toBe(0);
    expect(Y.encodeStateVector(persisted)).toEqual(new Uint8Array([0]));
    expect(document.isAwaitingAuthority()).toBe(true);
    await document.destroy();
  });
});
