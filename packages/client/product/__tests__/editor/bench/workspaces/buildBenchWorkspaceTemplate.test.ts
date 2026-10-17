import { describe, expect, it } from 'vitest';
import { WorkspaceDoc, retargetWorkspaceSnapshot } from '@repo/workspace';
import { buildBenchWorkspaceTemplate } from '@/features/editor/bench/workspaces/buildBenchWorkspaceTemplate';
import { benchWorkspaceManifest } from '@/features/editor/bench/workspaces/benchWorkspaceManifest';
import {
  BENCH_WORKSPACE_SCENES,
  benchWorkspaceId,
} from '@/features/editor/bench/workspaces/benchWorkspaces';

describe('bench workspace templates', () => {
  it('names each workspace the way the server will, from the manifest prefix', () => {
    const manifest = benchWorkspaceManifest();
    expect(manifest.workspaces.map((w) => w.sceneId)).toEqual(
      BENCH_WORKSPACE_SCENES.map((scene) => scene.sceneId),
    );
    for (const workspace of manifest.workspaces)
      expect(workspace.idPrefix + 'user1').toBe(
        benchWorkspaceId('user1', workspace.sceneId as never),
      );
  });

  it('becomes an openable workspace holding the scene once re-addressed', async () => {
    const template = await buildBenchWorkspaceTemplate('effects-backdrop-500', {
      images: [],
      fonts: [],
    });
    const workspaceId = benchWorkspaceId('user1', 'effects-backdrop-500');
    const doc = await WorkspaceDoc.createEphemeralFromSnapshot({
      workspaceId,
      update: retargetWorkspaceSnapshot(template, {
        workspaceId,
        workspaceName: 'Backdrop blur · 500',
      }),
      revision: '',
    });
    try {
      expect(doc.ydoc.getMap('meta').get('workspaceId')).toBe(workspaceId);
      expect(doc.getPages()[0]!.sceneGraph.getAllNodes().size).toBe(1500);
    } finally {
      doc.destroy();
    }
  });
});
