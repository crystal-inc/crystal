// @vitest-environment jsdom

import { describe, expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { presenceProvider } from '@/features/editor/core/engine/presenceProvider';
import { createWorkspaceSurface } from '@/features/workspace-surface';

describe('createWorkspaceSurface', () => {
  it('routes a committed operation batch through the workspace action runner', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'surface-action-runner' });
    const page = doc.getPages()[0]!;
    const lifetime = new AbortController();
    const surface = createWorkspaceSurface(doc, presenceProvider, lifetime.signal);

    await surface.transact('Plugin batch', async () => {
      page.sceneGraph.addNode({ ...createNode('rect'), id: 'plugin-node' });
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
});
