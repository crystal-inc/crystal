import { describe, it, expect } from 'vitest';
import type { BaseNode } from '@repo/engine/nodes';
import { WorkspaceDoc } from '../../src/doc/WorkspaceDoc';
import { createImportedWorkspace } from '../../src/operations/createImportedWorkspace';
import { insertNodeForest } from '../../src/operations/insertNodeForest';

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
    const { workspaceId } = await createImportedWorkspace({ workspaceName: 'example.com' }, async () => {});
    expect(typeof workspaceId).toBe('string');
    expect(workspaceId.length).toBeGreaterThan(0);
  });

  it('runs populate against the new doc and persists the forest so a navigation re-open sees it', async () => {
    const { workspaceId } = await createImportedWorkspace({ workspaceName: 'example.com' }, async (doc) => {
      const page = doc.getPages()[0]!;
      await insertNodeForest(doc, page.id, [makeRect('r1')], { label: 'Import' });
    });

    // Re-open exactly as the editor does after navigation. The import released
    // its own handle (fire-and-forget destroy); the ref-counted pool coalesces
    // this re-acquire onto the still-warm instance.
    const reopened = await WorkspaceDoc.open({ workspaceId, workspaceName: 'example.com' });
    try {
      const page = reopened.getPages()[0]!;
      expect(page.sceneGraph.getNode('r1')).toBeDefined();
      expect(page.sceneGraph.getAllNodes().size).toBe(1);
    } finally {
      await reopened.destroy();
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
