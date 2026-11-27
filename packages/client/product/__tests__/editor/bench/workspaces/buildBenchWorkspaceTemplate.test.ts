import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { unpack, parse } from '@repo/crystal-format';
import { createWorkspaceFromCrystalFile } from '@/features/crystal-file/importCrystalFile';
import {
  createFakeWorkspaceCatalog,
  fakeUserId,
} from '../../../features/workspace-catalog/_fakeCatalog';
import { WorkspaceDoc, retargetWorkspaceSnapshot } from '@repo/workspace';
import { buildBenchWorkspaceTemplate } from '@/features/editor/bench/workspaces/buildBenchWorkspaceTemplate';
import { benchWorkspaceManifest } from '@/features/editor/bench/workspaces/benchWorkspaceManifest';
import { BENCH_WORKSPACE_SCENES } from '@/features/editor/bench/workspaces/benchWorkspaces';

describe('bench workspace templates', () => {
  it('exports an importable Modern 1k file with all authored nodes and its image bytes', async () => {
    const photo = new Uint8Array(
      readFileSync(
        new URL(
          '../../../../src/assets/img/sample-profile.jpg',
          import.meta.url,
        ),
      ),
    );
    const { modernBenchResourceBundle } =
      await import('@/features/editor/bench/modern/modernBenchResources');
    const { file } = await buildBenchWorkspaceTemplate(
      'modern-1k',
      modernBenchResourceBundle({
        photo,
        background: photo,
        font: new Uint8Array(
          readFileSync(
            new URL(
              '../../../../src/assets/fonts/InterVariable.ttf',
              import.meta.url,
            ),
          ),
        ),
      }),
    );
    const archive = unpack(file);
    expect(archive.ok).toBe(true);
    if (!archive.ok) throw new Error(archive.error);
    const parsed = parse(archive.bundle.text, { mode: 'strict' });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) throw new Error('Invalid prepared scene');
    expect(archive.bundle.images.size).toBeGreaterThan(0);
    expect(archive.bundle.text).toContain('modern-board-0-card-0');
    const fake = createFakeWorkspaceCatalog();
    const imported = await createWorkspaceFromCrystalFile(
      new File([new Uint8Array(file)], 'Modern · 1k.crystal'),
      {
        catalog: fake.catalog,
        location: { kind: 'draft', userId: fakeUserId },
        generateId: () => 'prepared-modern-round-trip',
      },
    );
    const doc = await WorkspaceDoc.open({ workspaceId: imported.workspaceId });
    try {
      expect(imported.warnings).toEqual([]);
      const nodes = [...doc.getPages()[0]!.sceneGraph.getAllNodes().values()];
      expect(nodes).toHaveLength(1000);
      expect(nodes.filter((node) => node.components.instance)).toHaveLength(
        144,
      );
      expect(nodes.filter((node) => node.type === 'image')).toHaveLength(126);
      expect(
        doc.getPages()[0]!.sceneGraph.getNode('modern-board-0-card-0')
          ?.components.valueSources?.sources['transform:width'],
      ).toEqual({ source: '{card.width}' });
    } finally {
      await doc.destroy();
      imported.dispose();
    }
  });

  it('names each workspace the way the server will, from the manifest prefix', () => {
    const manifest = benchWorkspaceManifest();
    expect(manifest.workspaces.map((w) => w.sceneId)).toEqual(
      BENCH_WORKSPACE_SCENES.map((scene) => scene.sceneId),
    );
    for (const workspace of manifest.workspaces)
      expect(workspace.idPrefix + 'user1').toBe(
        `bench-${workspace.sceneId}-user1`,
      );
  });

  it('becomes an openable workspace holding the scene once re-addressed', async () => {
    const { snapshot: template } = await buildBenchWorkspaceTemplate(
      'effects-backdrop-500',
      {
        images: [],
        fonts: [],
      },
    );
    const workspaceId = 'bench-effects-backdrop-500-user1';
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
