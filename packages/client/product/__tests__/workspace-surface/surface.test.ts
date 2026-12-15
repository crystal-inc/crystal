// @vitest-environment jsdom

import { describe, expect, it } from 'vitest';
import { parseTokenId } from '@repo/engine/tokens';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { presenceProvider } from '@/features/editor/core/engine/presenceProvider';
import { createWorkspaceSurface } from '@/features/workspace-surface';

import {
  bindWorkspaceEditAuthority,
  createWorkspaceEditAuthority,
} from '@/features/editor/core/workspace/workspaceEditAuthority';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';

describe('createWorkspaceSurface', () => {
  it('routes a committed operation batch through the workspace action runner', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'surface-action-runner',
    });
    const page = doc.getPages()[0]!;
    setCurrentDoc(doc);
    useActivePageStore.setState({ activePageId: page.id });
    useSceneStore.setState({ graph: page.sceneGraph });
    const lifetime = new AbortController();
    const surface = createWorkspaceSurface(
      doc,
      presenceProvider,
      lifetime.signal,
    );

    await surface.transact('Plugin batch', async (actions, reads) => {
      expect(reads.getNode('plugin-node')).toBeNull();
      const inserted = await actions.insertNode({
        parentId: null,
        node: {
          id: 'plugin-node',
          type: 'rect',
          components: {
            transform: { x: 0, y: 0, width: 80, height: 60, rotation: 0 },
          },
        },
      });
      expect(inserted.ok).toBe(true);
      expect(reads.getNode('plugin-node')).toMatchObject({ type: 'rect' });
    });

    expect(doc.undo.undoStackLength).toBe(1);
    expect(doc.undo.peekUndoLabel()).toBe('Plugin batch');
    expect(doc.undo.undoEntries().at(-1)?.meta.get('origin')).toMatchObject({
      kind: 'local',
      ownerId: 'workspace-surface',
      sequence: 1,
      label: 'Plugin batch',
      actionId: expect.any(String),
    });

    lifetime.abort();
    setCurrentDoc(null);
    useSceneStore.setState({ graph: null });
    await doc.destroy();
  });

  it('emits only the token record that actually changed', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'surface-token-events',
    });
    const lifetime = new AbortController();
    const surface = createWorkspaceSurface(
      doc,
      presenceProvider,
      lifetime.signal,
    );
    doc.tokenStore.addSet({ id: 'set', name: 'Set', tokens: {} });
    const firstId = parseTokenId('first-id');
    const secondId = parseTokenId('second-id');
    const write = (tokenId: typeof firstId, path: string, source: string) =>
      doc.tokenStore.setToken('set', tokenId, {
        id: tokenId,
        setId: 'set',
        path,
        name: path,
        type: 'number',
        value: { type: 'number', source },
      });
    expect(write(firstId, 'first', '1')).toEqual({ ok: true });
    expect(write(secondId, 'second', '2')).toEqual({ ok: true });
    const events = surface.events
      .tokenChanged({ signal: lifetime.signal })
      [Symbol.asyncIterator]();

    expect(write(secondId, 'second', '3')).toEqual({ ok: true });

    await expect(events.next()).resolves.toEqual({
      done: false,
      value: {
        kind: 'tokenChanged',
        setId: 'set',
        path: 'second',
        changeType: 'changed',
      },
    });

    lifetime.abort();
    await doc.destroy();
  });
});

it('actual passed canonical actions commit scene and token work under one frozen surface origin', async () => {
  const doc = await WorkspaceTesting.open({
    workspaceId: 'real-surface-bound-actions',
  });
  const page = doc.getPages()[0]!;
  setCurrentDoc(doc);
  useActivePageStore.setState({ activePageId: page.id });
  useSceneStore.setState({ graph: page.sceneGraph });
  const lifetime = new AbortController();
  const surface = createWorkspaceSurface(
    doc,
    presenceProvider,
    lifetime.signal,
  );
  try {
    await surface.transact('Actual plugin batch', async (actions) => {
      const created = await actions.insertNode({
        parentId: null,
        node: {
          type: 'rect',
          name: 'Bound node',
          components: {
            transform: { x: 10, y: 20, width: 80, height: 60, rotation: 0 },
          },
        },
      });
      expect(created.ok).toBe(true);
      if (!created.ok || !created.data) throw Error('insert rejected');
      expect(
        (
          await actions.updateComponent({
            nodeId: created.data.nodeId,
            key: 'transform',
            patch: { x: 30 },
          })
        ).ok,
      ).toBe(true);
      expect(
        (
          await actions.createTokenSet({
            set: { id: 'bound-set', name: 'Bound set', tokens: {} },
          })
        ).ok,
      ).toBe(true);
    });
    expect(
      [...page.sceneGraph.getAllNodes().values()].find(
        (node) => node.name === 'Bound node',
      )?.components.transform.x,
    ).toBe(30);
    expect(doc.tokenStore.getSet('bound-set')).toBeDefined();
    expect(doc.undo.undoStackLength).toBe(1);
    expect(doc.undo.peekUndoLabel()).toBe('Actual plugin batch');
    expect(doc.undo.undoEntries().at(-1)?.meta.get('origin')).toMatchObject({
      kind: 'local',
      ownerId: 'workspace-surface',
      sequence: 1,
      label: 'Actual plugin batch',
    });
    doc.undo.undo();
    expect(
      [...page.sceneGraph.getAllNodes().values()].some(
        (node) => node.name === 'Bound node',
      ),
    ).toBe(false);
    expect(doc.tokenStore.getSet('bound-set')).toBeUndefined();
  } finally {
    lifetime.abort();
    setCurrentDoc(null);
    useSceneStore.setState({ graph: null });
    await doc.destroy();
  }
});

it('a swallowed failed inner operation cannot partially commit the actual surface batch', async () => {
  const doc = await WorkspaceTesting.open({
    workspaceId: 'real-surface-failed-actions',
  });
  const page = doc.getPages()[0]!;
  setCurrentDoc(doc);
  useActivePageStore.setState({ activePageId: page.id });
  useSceneStore.setState({ graph: page.sceneGraph });
  const lifetime = new AbortController();
  const surface = createWorkspaceSurface(
    doc,
    presenceProvider,
    lifetime.signal,
  );
  try {
    await expect(
      surface.transact('Must rollback', async (actions) => {
        await actions.insertNode({
          parentId: null,
          node: {
            type: 'rect',
            name: 'Partial node',
            components: {
              transform: { x: 0, y: 0, width: 80, height: 60, rotation: 0 },
            },
          },
        });
        try {
          await actions.updateComponent({
            nodeId: 'missing-target',
            key: 'transform',
            patch: { x: 30 },
          });
        } catch {
          /* Caller swallowing must not erase failed batch ownership. */
        }
      }),
    ).rejects.toThrow();
    expect(
      [...page.sceneGraph.getAllNodes().values()].some(
        (node) => node.name === 'Partial node',
      ),
    ).toBe(false);
    expect(doc.undo.undoStackLength).toBe(0);
  } finally {
    lifetime.abort();
    setCurrentDoc(null);
    useSceneStore.setState({ graph: null });
    await doc.destroy();
  }
});

it('captured transaction reads and actions expire with their transaction', async () => {
  const doc = await WorkspaceTesting.open({
    workspaceId: 'real-surface-expiring-actions',
  });
  const replacement = await WorkspaceTesting.open({
    workspaceId: 'real-surface-replacement',
  });
  const page = doc.getPages()[0]!;
  setCurrentDoc(doc);
  useActivePageStore.setState({ activePageId: page.id });
  useSceneStore.setState({ graph: page.sceneGraph });
  const lifetime = new AbortController();
  const surface = createWorkspaceSurface(
    doc,
    presenceProvider,
    lifetime.signal,
  );
  try {
    const captured = await surface.transact(
      'Capture only',
      async (actions, reads) => ({ actions, reads }),
    );
    expect(() => captured.reads.ownsDocument(doc)).toThrow('no longer active');
    expect(() => captured.reads.getNode('missing')).toThrow('no longer active');
    expect(() => captured.reads.resolveComponentSet('missing')).toThrow(
      'no longer active',
    );
    setCurrentDoc(replacement);
    useActivePageStore.setState({
      activePageId: replacement.getPages()[0]!.id,
    });
    useSceneStore.setState({ graph: replacement.getPages()[0]!.sceneGraph });
    await expect(
      captured.actions.insertNode({
        parentId: null,
        node: {
          type: 'rect',
          name: 'Stale write',
          components: {
            transform: { x: 0, y: 0, width: 80, height: 60, rotation: 0 },
          },
        },
      }),
    ).rejects.toThrow();
    expect(
      [...replacement.getPages()[0]!.sceneGraph.getAllNodes().values()].some(
        (node) => node.name === 'Stale write',
      ),
    ).toBe(false);
    expect(
      [...page.sceneGraph.getAllNodes().values()].some(
        (node) => node.name === 'Stale write',
      ),
    ).toBe(false);
  } finally {
    lifetime.abort();
    setCurrentDoc(null);
    useSceneStore.setState({ graph: null });
    await doc.destroy();
    await replacement.destroy();
  }
});

for (const retirement of [
  'revoked authority',
  'new current document',
  'aborted workspace',
] as const)
  it(`actual action rolls back scene and tokens after awaited ${retirement}`, async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `real-bound-retirement-${retirement}`,
    });
    const replacement = await WorkspaceTesting.open({
      workspaceId: `real-bound-replacement-${retirement}`,
    });
    const page = doc.getPages()[0]!;
    setCurrentDoc(doc);
    useActivePageStore.setState({ activePageId: page.id });
    useSceneStore.setState({ graph: page.sceneGraph });
    const authority = createWorkspaceEditAuthority({
      authorizationVersion: 'verified-test-v1',
      capabilities: { canView: true, canEdit: true },
    });
    bindWorkspaceEditAuthority(doc, authority);
    const lifetime = new AbortController();
    const surface = createWorkspaceSurface(
      doc,
      presenceProvider,
      lifetime.signal,
    );
    let entered!: () => void;
    const inserted = new Promise<void>((resolve) => {
      entered = resolve;
    });
    let release!: () => void;
    const suspended = new Promise<void>((resolve) => {
      release = resolve;
    });
    try {
      const pending = surface.transact(
        'Atomic acquired batch',
        async (actions) => {
          await actions.insertNode({
            parentId: null,
            node: {
              type: 'rect',
              name: 'Rollback acquired node',
              components: {
                transform: { x: 0, y: 0, width: 80, height: 60, rotation: 0 },
              },
            },
          });
          await actions.createTokenSet({
            set: { id: 'rollback-set', name: 'Rollback set', tokens: {} },
          });
          entered();
          await suspended;
        },
      );
      void pending.catch(() => {});
      await inserted;
      if (retirement === 'revoked authority')
        authority.update({
          authorizationVersion: 'verified-test-v2',
          capabilities: { canView: true, canEdit: false },
        });
      else if (retirement === 'new current document')
        setCurrentDoc(replacement);
      else lifetime.abort();
      release();
      await expect(pending).rejects.toThrow();
      expect(
        [...page.sceneGraph.getAllNodes().values()].some(
          (node) => node.name === 'Rollback acquired node',
        ),
      ).toBe(false);
      expect(doc.tokenStore.getSet('rollback-set')).toBeUndefined();
      expect(doc.undo.undoStackLength).toBe(0);
      expect([
        ...replacement.getPages()[0]!.sceneGraph.getAllNodes().values(),
      ]).toHaveLength(0);
    } finally {
      lifetime.abort();
      setCurrentDoc(null);
      useSceneStore.setState({ graph: null });
      await doc.destroy();
      await replacement.destroy();
    }
  });

it('direct surface actions keep standalone origin and cannot implicitly borrow an outer action', async () => {
  const doc = await WorkspaceTesting.open({
    workspaceId: 'real-surface-standalone',
  });
  const page = doc.getPages()[0]!;
  setCurrentDoc(doc);
  useActivePageStore.setState({ activePageId: page.id });
  useSceneStore.setState({ graph: page.sceneGraph });
  const lifetime = new AbortController();
  const surface = createWorkspaceSurface(
    doc,
    presenceProvider,
    lifetime.signal,
  );
  const node = {
    type: 'rect' as const,
    name: 'Standalone node',
    components: {
      transform: { x: 0, y: 0, width: 80, height: 60, rotation: 0 },
    },
  };
  try {
    expect(
      (await surface.actions.insertNode({ parentId: null, node })).ok,
    ).toBe(true);
    expect(doc.undo.undoEntries().at(-1)?.meta.get('origin')).toMatchObject({
      ownerId: 'client-product',
      label: 'Insert node',
    });
    doc.undo.undo();
    await surface.transact('No ambient borrowing', async () => {
      expect(
        (await surface.actions.insertNode({ parentId: null, node })).ok,
      ).toBe(false);
    });
    expect([...page.sceneGraph.getAllNodes().values()]).toHaveLength(0);
  } finally {
    lifetime.abort();
    setCurrentDoc(null);
    useSceneStore.setState({ graph: null });
    await doc.destroy();
  }
});
