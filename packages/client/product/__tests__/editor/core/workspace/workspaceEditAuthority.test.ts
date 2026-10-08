import { afterEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { createTestNode } from '@repo/engine/testing';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
const loadAuthority = () =>
  import('@/features/editor/core/workspace/workspaceEditAuthority');

const docs: WorkspaceDoc[] = [];
afterEach(async () => {
  await Promise.all(docs.splice(0).map((doc) => doc.destroy()));
});
const access = (
  status: 'view' | 'edit' | 'revoked',
  authorizationVersion = 'verified-version',
) => ({
  capabilities: { canView: status !== 'revoked', canEdit: status === 'edit' },
  authorizationVersion,
});
async function fixture() {
  const doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
  docs.push(doc);
  const graph = doc.getPages()[0]!.sceneGraph;
  graph.addNode({ ...createTestNode('rect'), id: 'node', name: 'Original' });
  doc.undo.clear();
  const { createWorkspaceEditAuthority, bindWorkspaceEditAuthority } =
    await loadAuthority();
  const authority = createWorkspaceEditAuthority(access('edit'));
  bindWorkspaceEditAuthority(doc, authority);
  return { doc, graph, authority };
}
describe('workspace edit authority', () => {
  it('does not infer edit from absent access or an authorization version', async () => {
    const { createWorkspaceEditAuthority } = await loadAuthority();
    const authority = createWorkspaceEditAuthority();
    expect(authority.getSnapshot().status).toBe('view');
    expect(() => authority.assertCanEdit()).toThrow();
    authority.update(access('view', 'same-version'));
    expect(() => authority.assertCanEdit()).toThrow();
  });
  it('viewer mutations and direct Undo never change document revision', async () => {
    const { doc, graph, authority } = await fixture();
    await runWorkspaceAction(doc, 'Rename', (mutation) =>
      mutation
        .scene(doc.getPages()[0]!.id)
        .updateNode('node', { name: 'Edited' }),
    );
    authority.update(access('view'));
    const revisionBefore = doc.getRevision();
    const bytesBefore = doc.captureSnapshot().update;
    await expect(
      runWorkspaceAction(doc, 'Viewer mutation', (mutation) =>
        mutation
          .scene(doc.getPages()[0]!.id)
          .updateNode('node', { name: 'Denied' }),
      ),
    ).rejects.toThrow();
    expect(() => graph.updateNode('node', { name: 'Bypass' })).toThrow();
    await expect(doc.undo.undoAsync()).rejects.toThrow();
    expect(doc.getRevision()).toBe(revisionBefore);
    expect(doc.captureSnapshot().update).toEqual(bytesBefore);
    expect(graph.getNode('node')?.name).toBe('Edited');
  });
  it('dropping admin role updates open document authority without treating its version as permission', async () => {
    const { authority } = await fixture();
    authority.update(access('view', 'unchanged-cache-version'));
    expect(authority.getSnapshot().status).toBe('view');
    authority.update(access('revoked', 'unchanged-cache-version'));
    expect(authority.getSnapshot().status).toBe('revoked');
  });
  it('remote Yjs updates survive view permission', async () => {
    const { doc, graph, authority } = await fixture();
    const peer = await WorkspaceTesting.open({
      workspaceId: crypto.randomUUID(),
    });
    docs.push(peer);
    Y.applyUpdate(peer.ydoc, Y.encodeStateAsUpdate(doc.ydoc));
    authority.update(access('view'));
    const peerGraph = peer.getPage(doc.getPages()[0]!.id)!.sceneGraph;
    peerGraph.updateNode('node', { name: 'Remote edit' });
    Y.applyUpdate(doc.ydoc, Y.encodeStateAsUpdate(peer.ydoc), 'remote');
    expect(graph.getNode('node')?.name).toBe('Remote edit');
  });
  it('revocation during an asynchronous action rolls back its local work', async () => {
    const { doc, graph, authority } = await fixture();
    await expect(
      runWorkspaceAction(doc, 'Interrupted rename', async (mutation) => {
        mutation
          .scene(doc.getPages()[0]!.id)
          .updateNode('node', { name: 'Temporary' });
        authority.update(access('view'));
        await Promise.resolve();
      }),
    ).rejects.toThrow();
    expect(graph.getNode('node')?.name).toBe('Original');
  });
});

it('revoked teardown succeeds while a retained scene and document stay denied', async () => {
  const { doc, graph, authority } = await fixture();
  authority.update(access('revoked'));
  await expect(doc.destroy()).resolves.toBeUndefined();
  const snapshot = doc.getRevision();
  expect(() => graph.updateNode('node', { name: 'Stale mutation' })).toThrow();
  await expect(
    runWorkspaceAction(doc, 'Retired mutation', () => undefined),
  ).rejects.toThrow();
  expect(doc.getRevision()).toBe(snapshot);
});
