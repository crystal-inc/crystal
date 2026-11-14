import { afterEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import {
  WorkspaceAuthoritativeStateEmptyError,
  WorkspaceDoc,
} from '@repo/workspace';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { WORKSPACE_SCHEMA_UPGRADE_ORIGIN } from '@repo/workspace/migrations';
import { CURRENT_WORKSPACE_SCHEMA_VERSION } from '../../src/design-document/workspaceSchema';

const docs: WorkspaceDoc[] = [];
afterEach(async () => {
  await Promise.all(docs.splice(0).map((doc) => doc.destroy()));
});

async function track(opening: Promise<WorkspaceDoc>): Promise<WorkspaceDoc> {
  const doc = await opening;
  docs.push(doc);
  return doc;
}

const awaitAuthority = async () => 'await-authority' as const;

function isEmptyDoc(ydoc: Y.Doc): boolean {
  return ydoc.share.size === 0 && Y.encodeStateVector(ydoc).length === 1;
}

describe('WorkspaceDoc fresh hydration awaiting authority', () => {
  it('writes nothing and keeps roots unavailable while awaiting authority', async () => {
    const onFreshDocument = vi.fn(awaitAuthority);
    const doc = await track(
      WorkspaceTesting.open({ workspaceId: 'awaiting', onFreshDocument }),
    );
    expect(onFreshDocument).toHaveBeenCalledOnce();
    expect(doc.isAwaitingAuthority()).toBe(true);
    expect(isEmptyDoc(doc.ydoc)).toBe(true);
    expect(() => doc.getPages()).toThrow();
    expect(doc.id).toBe('awaiting');
  });

  it('hydrates exactly the creator state from an authoritative update', async () => {
    const creator = await track(
      WorkspaceTesting.open({ workspaceId: 'shared' }),
    );
    const [creatorPage] = creator.getPages();
    const doc = await track(
      WorkspaceTesting.open({
        workspaceId: 'shared',
        onFreshDocument: awaitAuthority,
      }),
    );
    let hydrated = false;
    void doc.whenHydrated().then(() => {
      hydrated = true;
    });
    const localOrigins: unknown[] = [];
    doc.ydoc.on('update', (_update: Uint8Array, origin: unknown) => {
      if (origin !== 'authority') localOrigins.push(origin);
    });
    Y.applyUpdate(doc.ydoc, creator.captureSnapshot().update, 'authority');
    await Promise.resolve();
    expect(hydrated).toBe(false);

    await doc.completeFreshHydration('authoritative');
    await doc.whenHydrated();

    expect(doc.isAwaitingAuthority()).toBe(false);
    expect(doc.getPages().map((page) => page.id)).toEqual([creatorPage!.id]);
    expect(localOrigins).toEqual([]);
  });

  it('opens authoritative schema-5 state as the current schema, content unchanged', async () => {
    const creator = await track(
      WorkspaceTesting.open({ workspaceId: 'shared-v5' }),
    );
    const [creatorPage] = creator.getPages();
    // The server still holds the document at the shipped baseline, 5.
    const server = new Y.Doc();
    Y.applyUpdate(server, creator.captureSnapshot().update);
    server.getMap('meta').set('storeVersion', 5);
    const doc = await track(
      WorkspaceTesting.open({
        workspaceId: 'shared-v5',
        onFreshDocument: awaitAuthority,
      }),
    );
    const localOrigins: unknown[] = [];
    doc.ydoc.on('update', (_update: Uint8Array, origin: unknown) => {
      if (origin !== 'authority') localOrigins.push(origin);
    });
    Y.applyUpdate(doc.ydoc, Y.encodeStateAsUpdate(server), 'authority');

    await doc.completeFreshHydration('authoritative');
    await doc.whenHydrated();

    expect(doc.ydoc.getMap('meta').get('storeVersion')).toBe(
      CURRENT_WORKSPACE_SCHEMA_VERSION,
    );
    expect(doc.getPages().map((page) => [page.id, page.name])).toEqual([
      [creatorPage!.id, creatorPage!.name],
    ]);
    // The upgrade is the only local write, under the origin no outbox sends.
    expect(localOrigins).toEqual([WORKSPACE_SCHEMA_UPGRADE_ORIGIN]);
    expect(doc.undo.undoStackLength).toBe(0);
    server.destroy();
  });

  it('seeds exactly one page when the server says the document is missing', async () => {
    const doc = await track(
      WorkspaceTesting.open({
        workspaceId: 'creator',
        onFreshDocument: awaitAuthority,
      }),
    );
    await doc.completeFreshHydration('seed');
    await doc.whenHydrated();
    expect(doc.getPages()).toHaveLength(1);
    await doc.completeFreshHydration('seed');
    expect(doc.getPages()).toHaveLength(1);
  });

  it('serializes concurrent completions into one hydration', async () => {
    const doc = await track(
      WorkspaceTesting.open({
        workspaceId: 'concurrent',
        onFreshDocument: awaitAuthority,
      }),
    );
    await Promise.all([
      doc.completeFreshHydration('seed'),
      doc.completeFreshHydration('seed'),
    ]);
    expect(doc.getPages()).toHaveLength(1);
  });

  it('rejects an authoritative completion that carries no state', async () => {
    const doc = await track(
      WorkspaceTesting.open({
        workspaceId: 'empty-authority',
        onFreshDocument: awaitAuthority,
      }),
    );
    const completion = doc.completeFreshHydration('authoritative');
    await expect(completion).rejects.toBeInstanceOf(
      WorkspaceAuthoritativeStateEmptyError,
    );
    await expect(completion).rejects.toMatchObject({
      code: 'AUTHORITATIVE_STATE_EMPTY',
    });
    expect(doc.isAwaitingAuthority()).toBe(true);
    expect(isEmptyDoc(doc.ydoc)).toBe(true);
  });

  it('still seeds fresh documents by default', async () => {
    const doc = await track(WorkspaceTesting.open({ workspaceId: 'default' }));
    expect(doc.isAwaitingAuthority()).toBe(false);
    await doc.whenHydrated();
    expect(doc.getPages()).toHaveLength(1);
  });

  it('seeds when the fresh-document policy answers seed', async () => {
    const doc = await track(
      WorkspaceTesting.open({
        workspaceId: 'policy-seed',
        onFreshDocument: async () => 'seed',
      }),
    );
    expect(doc.isAwaitingAuthority()).toBe(false);
    expect(doc.getPages()).toHaveLength(1);
  });

  it('never consults the policy for a persisted IndexedDB document', async () => {
    const workspaceId = `persisted-${crypto.randomUUID()}`;
    const first = await WorkspaceDoc.open({ workspaceId });
    const [page] = first.getPages();
    await first.destroy();
    await new Promise((resolve) => setTimeout(resolve, 150));

    const onFreshDocument = vi.fn(awaitAuthority);
    const reopened = await track(
      WorkspaceDoc.open({ workspaceId, onFreshDocument }),
    );
    expect(onFreshDocument).not.toHaveBeenCalled();
    expect(reopened.isAwaitingAuthority()).toBe(false);
    expect(reopened.getPages().map((each) => each.id)).toEqual([page!.id]);
  });
});
