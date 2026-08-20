import { describe, expect, it } from 'vitest';
import { LocalScene } from '@repo/engine/scene';
import { createNativeSceneResourceBundle } from '@repo/engine/serialization';
import { WorkspaceTesting } from '@repo/workspace/testing';
import {
  createLocalSceneDraftProjection,
  type CandidateRevisionV1,
  type DraftFontSourceV1,
} from '@/features/live-draft';
import type { DraftSlotPlacementV1 } from '@/features/live-draft/draftSlots';

const placement: DraftSlotPlacementV1 = { x: 700, y: 0, width: 960 };

const appearance = {
  opacity: 1,
  visible: true,
  locked: false,
  blendMode: 'normal' as const,
};

const EMPTY_BUNDLE = createNativeSceneResourceBundle({
  schemaVersion: 1,
  fonts: [],
  images: [],
  variableSets: [],
  variableModes: [],
  variableCollections: [],
  activeVariableModes: [],
});

const fonts: DraftFontSourceV1 = {
  ensureResident: async () => {},
  findAll: () => [],
};

function insertNode(
  id: string,
  parentId: string | null,
  x: number,
  width = 240,
) {
  return {
    kind: 'insertNode' as const,
    node: {
      id,
      type: parentId === null ? ('frame' as const) : ('rect' as const),
      name: id,
      parentId,
      components: {
        transform: { x, y: 20, width, height: 160, rotation: 0 },
        appearance: { ...appearance },
      },
    },
  };
}

function revision(
  revisionNumber: number,
  operations: readonly ReturnType<typeof insertNode>[],
  overrides: Partial<CandidateRevisionV1> = {},
): CandidateRevisionV1 {
  return {
    kind: 'candidate-revision',
    runId: 'run-1',
    candidateId: 'candidate-1',
    revision: revisionNumber,
    baseRevision: revisionNumber === 1 ? null : revisionNumber - 1,
    sourceHash: `sha256:${String(revisionNumber).repeat(64)}`,
    rootIds: ['draft:root'],
    operations,
    snapshot: { schemaVersion: 3, nodes: [], rootIds: [] },
    resources: EMPTY_BUNDLE,
    diagnostics: [],
    ...overrides,
  };
}

describe('LocalScene draft projection', () => {
  it('atomically replaces complete revisions without mutating the persisted scene', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `draft-projection-${crypto.randomUUID()}`,
    });
    try {
      const page = doc.getPages()[0]!;
      const graph = page.sceneGraph;
      const localScene = new LocalScene(graph);
      const projection = createLocalSceneDraftProjection({
        getLocalScene: () => localScene,
        getSourcePage: () => page,
        fonts,
      });
      const versionBefore = graph.getVersion();

      const first = await projection.show({
        revision: revision(1, [
          insertNode('draft:root', null, 10),
          insertNode('draft:removed', 'draft:root', 12),
        ]),
        placement,
      });

      expect(first).toEqual({
        bounds: { x: 700, y: 20, width: 240, height: 160 },
        rootIds: ['draft:root'],
      });
      expect(localScene.size().ghosts).toBeGreaterThan(0);
      expect([...localScene.ghostIds()]).toEqual(
        expect.arrayContaining(['draft:root', 'draft:removed']),
      );

      await projection.show({
        revision: revision(2, [
          insertNode('draft:root', null, 10),
          insertNode('draft:added', 'draft:root', 18),
        ]),
        placement,
      });

      expect([...localScene.ghostIds()]).toEqual(
        expect.arrayContaining(['draft:root', 'draft:added']),
      );
      expect([...localScene.ghostIds()]).not.toEqual(
        expect.arrayContaining(['draft:removed']),
      );

      projection.clear();

      expect(localScene.size().ghosts).toBe(0);
      expect(graph.getVersion()).toBe(versionBefore);
      expect(graph.getAllNodes().size).toBe(0);
    } finally {
      await doc.destroy();
    }
  });

  it('keeps the last good revision visible when materialization fails', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `draft-projection-${crypto.randomUUID()}`,
    });
    try {
      const page = doc.getPages()[0]!;
      const localScene = new LocalScene(page.sceneGraph);
      const projection = createLocalSceneDraftProjection({
        getLocalScene: () => localScene,
        getSourcePage: () => page,
        fonts,
      });
      const firstRevision = revision(1, [
        insertNode('draft:root', null, 10),
        insertNode('draft:first-child', 'draft:root', 12),
      ]);

      await projection.show({ revision: firstRevision, placement });
      const firstIds = [...localScene.ghostIds()];

      await expect(
        projection.show({
          revision: revision(2, [
            insertNode('draft:root', null, 10),
            insertNode('draft:root', null, 20),
          ]),
          placement,
        }),
      ).rejects.toThrow(/Duplicate node id/);

      expect([...localScene.ghostIds()]).toEqual(firstIds);
      expect(localScene.getNode('draft:first-child')).toBeDefined();
      expect(page.sceneGraph.getAllNodes().size).toBe(0);
    } finally {
      await doc.destroy();
    }
  });

  it('materializes resources only in the disposable workspace', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `draft-projection-${crypto.randomUUID()}`,
    });
    try {
      const page = doc.getPages()[0]!;
      const localScene = new LocalScene(page.sceneGraph);
      const projection = createLocalSceneDraftProjection({
        getLocalScene: () => localScene,
        getSourcePage: () => page,
        fonts,
      });
      const imageId = 'a'.repeat(40);
      const bundle = createNativeSceneResourceBundle({
        schemaVersion: 1,
        fonts: [
          {
            id: 'draft-font',
            family: 'Draft Sans',
            weight: 400,
            style: 'normal',
            bytes: [0x00, 0x01, 0x00, 0x00, 0x11],
          },
        ],
        images: [
          {
            id: imageId,
            mimeType: 'image/png',
            width: 1,
            height: 1,
            bytes: [137, 80, 78, 71],
          },
        ],
        variableSets: [],
        variableModes: [],
        variableCollections: [],
        activeVariableModes: [],
      });

      await projection.show({
        revision: revision(1, [insertNode('draft:root', null, 10)], {
          resources: bundle,
        }),
        placement,
      });

      expect(doc.getFont('draft-font')).toBeNull();
      expect(doc.getImage(imageId)).toBeNull();
      expect(doc.undo.undoStackLength).toBe(0);
    } finally {
      await doc.destroy();
    }
  });
});
