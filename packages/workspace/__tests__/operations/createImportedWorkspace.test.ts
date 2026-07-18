import { describe, it, expect } from 'vitest';
import type { BaseNode } from '@repo/engine/nodes';
import { WorkspaceDoc } from '../../src/doc/WorkspaceDoc';
import { createWorkspaceIndex } from '../../src/doc/WorkspaceIndex';
import { createImportedWorkspace, claimImportHandoff } from '../../src/operations/createImportedWorkspace';
import { insertNodeForest } from '../../src/operations/insertNodeForest';
import { WorkspaceActionRunner } from '../../src/mutations/WorkspaceActionRunner';

function makeRect(id: string, parentId: string | null = null): BaseNode {
  return {
    id,
    type: 'rect',
    name: 'Rect',
    parentId,
    components: {
      transform: { x: 10, y: 10, width: 100, height: 50, rotation: 0 },
      appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
    },
  };
}

describe('createImportedWorkspace', () => {
  it('returns a fresh non-empty workspace id', async () => {
    const { workspaceId, dispose } = await createImportedWorkspace({ workspaceName: 'example.com' }, async () => {});
    expect(typeof workspaceId).toBe('string');
    expect(workspaceId.length).toBeGreaterThan(0);
    dispose(); // no editor opens it in this test — release the held handle
  });

  it('holds the doc warm so the editor re-open sees the forest (no teardown gap)', async () => {
    const { workspaceId } = await createImportedWorkspace({ workspaceName: 'example.com' }, async (doc) => {
      const page = doc.getPages()[0]!;
      await new WorkspaceActionRunner(doc).run('Import', (mutation) => {
        insertNodeForest(mutation.scene(page.id), [makeRect('r1')]);
      });
    });

    // Re-open exactly as the editor does after navigation: the pool coalesces
    // onto the still-warm imported instance, then the editor CLAIMS the handoff
    // (dropping the import's ref only now that the editor's ref is in).
    const reopened = await WorkspaceDoc.open({ workspaceId, workspaceName: 'example.com' });
    claimImportHandoff(workspaceId);
    try {
      const page = reopened.getPages()[0]!;
      expect(page.sceneGraph.getNode('r1')).toBeDefined();
      expect(page.sceneGraph.getAllNodes().size).toBe(1);
    } finally {
      await reopened.destroy();
    }
  });

  it('registers the new workspace in the index immediately, under its name', async () => {
    const { workspaceId, dispose } = await createImportedWorkspace({ workspaceName: 'stripe.com' }, async () => {});
    const index = await createWorkspaceIndex();
    try {
      const entry = index.listWorkspaces().find((w) => w.id === workspaceId);
      expect(entry).toBeDefined();
      expect(entry?.name).toBe('stripe.com');
    } finally {
      await index.destroy();
      dispose();
    }
  });

  it('propagates a populate error (releasing the half-built doc on the way out)', async () => {
    await expect(
      createImportedWorkspace({ workspaceName: 'broken' }, async () => {
        throw new Error('populate boom');
      }),
    ).rejects.toThrow('populate boom');
  });
});
