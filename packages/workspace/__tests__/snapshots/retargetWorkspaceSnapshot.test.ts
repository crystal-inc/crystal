import { describe, expect, it } from 'vitest';
import { WorkspaceDoc, retargetWorkspaceSnapshot } from '../../src';

describe('retargetWorkspaceSnapshot', () => {
  it('re-addresses the document while keeping its content', async () => {
    const source = await WorkspaceDoc.createEphemeral({
      workspaceId: 'template',
      workspaceName: 'Template',
    });
    const pageId = source.getPages()[0]!.id;
    source.renamePage(pageId, 'Content');
    const update = source.captureSnapshot().update;
    source.destroy();

    const retargeted = retargetWorkspaceSnapshot(update, {
      workspaceId: 'copy-1',
      workspaceName: 'Copy',
    });
    const copy = await WorkspaceDoc.createEphemeralFromSnapshot({
      workspaceId: 'copy-1',
      update: retargeted,
      revision: '',
    });
    try {
      expect(copy.ydoc.getMap('meta').get('workspaceId')).toBe('copy-1');
      expect(copy.ydoc.getMap('meta').get('workspaceName')).toBe('Copy');
      expect(copy.getPages().map((page) => page.name)).toEqual(['Content']);
    } finally {
      copy.destroy();
    }
  });
});
