// @vitest-environment jsdom

import { describe, expect, it } from 'vitest';
import { parseTokenId } from '@repo/engine/variables';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { presenceProvider } from '@/features/editor/core/engine/presenceProvider';
import { createWorkspaceSurface } from '@/features/workspace-surface';

import { createTestNode } from '@repo/engine/testing';

describe('createWorkspaceSurface', () => {
  it('routes a committed operation batch through the workspace action runner', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'surface-action-runner' });
    const page = doc.getPages()[0]!;
    const lifetime = new AbortController();
    const surface = createWorkspaceSurface(doc, presenceProvider, lifetime.signal);

    await surface.transact('Plugin batch', async () => {
      page.sceneGraph.addNode({ ...createTestNode('rect'), id: 'plugin-node' });
    });

    expect(doc.undo.undoStackLength).toBe(1);
    expect(doc.undo.peekUndoLabel()).toBe('Plugin batch');
    expect(doc.undo.manager.undoStack.at(-1)?.meta.get('origin')).toMatchObject({
      kind: 'local',
      ownerId: 'workspace-surface',
      sequence: 1,
      label: 'Plugin batch',
      actionId: expect.any(String),
    });

    lifetime.abort();
    await doc.destroy();
  });

  it('emits only the token record that actually changed', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'surface-token-events' });
    const lifetime = new AbortController();
    const surface = createWorkspaceSurface(doc, presenceProvider, lifetime.signal);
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
    const events = surface.events.tokenChanged({ signal: lifetime.signal })[
      Symbol.asyncIterator
    ]();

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
