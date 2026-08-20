import { describe, expect, it, vi } from 'vitest';
import { LocalScene } from '@repo/engine/scene';
import { createNativeSceneResourceBundle } from '@repo/engine/serialization';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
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

const subscribeTarget = (_listener: () => void) => () => {};

const REAL_FONT_BYTES = new Uint8Array([0x00, 0x01, 0x00, 0x00, 0x11]);

const AUTHORITY_FONT_BUNDLE = createNativeSceneResourceBundle({
  schemaVersion: 1,
  fonts: [
    {
      id: 'frontier-dev-inter-400-normal',
      family: 'Inter',
      weight: 400,
      style: 'normal',
      bytes: [70, 48, 4, 0],
    },
  ],
  images: [],
  variableSets: [],
  variableModes: [],
  variableCollections: [],
  activeVariableModes: [],
});

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

function deferredFontSource() {
  const entered = deferred<void>();
  const release = deferred<void>();
  const source: DraftFontSourceV1 = {
    ensureResident: async () => {
      entered.resolve(undefined);
      await release.promise;
    },
    findAll: () => [{ bytes: REAL_FONT_BYTES }],
  };
  return { entered, release, source };
}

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
        getTarget: () => ({ doc, localScene, sourcePage: page }),
        subscribeTarget,
        fonts,
      });
      const versionBefore = graph.getVersion();
      const changes: { readonly kind: string; readonly owner: unknown }[] = [];
      const unsubscribe = localScene.subscribe(({ kind, owner }) => {
        changes.push({ kind, owner });
      });

      const first = await projection.show({
        revision: revision(1, [
          insertNode('draft:root', null, 10),
          insertNode('draft:removed', 'draft:root', 12),
        ]),
        placement,
      });

      expect(first).toEqual(
        expect.objectContaining({
          bounds: { x: 700, y: 20, width: 240, height: 160 },
          rootIds: ['draft:root'],
        }),
      );
      expect(localScene.size().ghosts).toBeGreaterThan(0);
      expect([...localScene.ghostIds()]).toEqual(
        expect.arrayContaining(['draft:root', 'draft:removed']),
      );
      expect(changes.map(({ kind }) => kind)).toEqual(['batch']);
      expect(changes[0]?.owner).not.toBeNull();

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
      expect(changes.map(({ kind }) => kind)).toEqual(['batch', 'batch']);

      projection.clear();
      unsubscribe();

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
        getTarget: () => ({ doc, localScene, sourcePage: page }),
        subscribeTarget,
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
        getTarget: () => ({ doc, localScene, sourcePage: page }),
        subscribeTarget,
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

  it('does not install a revision after the current document target changes', async () => {
    const firstDoc = await WorkspaceTesting.open({
      workspaceId: `draft-projection-a-${crypto.randomUUID()}`,
    });
    const secondDoc = await WorkspaceTesting.open({
      workspaceId: `draft-projection-b-${crypto.randomUUID()}`,
    });
    try {
      const firstPage = firstDoc.getPages()[0]!;
      const secondPage = secondDoc.getPages()[0]!;
      const firstScene = new LocalScene(firstPage.sceneGraph);
      const secondScene = new LocalScene(secondPage.sceneGraph);
      let currentPage = firstPage;
      let currentScene = firstScene;
      const blocked = deferredFontSource();
      const projection = createLocalSceneDraftProjection({
        getTarget: () => ({
          doc: currentPage === firstPage ? firstDoc : secondDoc,
          localScene: currentScene,
          sourcePage: currentPage,
        }),
        subscribeTarget,
        fonts: blocked.source,
      });
      const pending = projection.show({
        revision: revision(1, [insertNode('draft:root', null, 10)], {
          resources: AUTHORITY_FONT_BUNDLE,
        }),
        placement,
      });
      await blocked.entered.promise;

      currentPage = secondPage;
      currentScene = secondScene;
      blocked.release.resolve(undefined);

      await expect(pending).rejects.toThrow(/projection target changed/);
      expect(firstScene.size().ghosts).toBe(0);
      expect(secondScene.size().ghosts).toBe(0);
      expect(firstPage.sceneGraph.getAllNodes().size).toBe(0);
      expect(secondPage.sceneGraph.getAllNodes().size).toBe(0);
    } finally {
      await firstDoc.destroy();
      await secondDoc.destroy();
    }
  });

  it('does not install after the same LocalScene is rebound while materializing', async () => {
    const firstDoc = await WorkspaceTesting.open({
      workspaceId: `draft-projection-a-${crypto.randomUUID()}`,
    });
    const secondDoc = await WorkspaceTesting.open({
      workspaceId: `draft-projection-b-${crypto.randomUUID()}`,
    });
    try {
      const firstPage = firstDoc.getPages()[0]!;
      const secondPage = secondDoc.getPages()[0]!;
      const localScene = new LocalScene(firstPage.sceneGraph);
      const blocked = deferredFontSource();
      const projection = createLocalSceneDraftProjection({
        getTarget: () => ({ doc: firstDoc, localScene, sourcePage: firstPage }),
        subscribeTarget,
        fonts: blocked.source,
      });
      const pending = projection.show({
        revision: revision(1, [insertNode('draft:root', null, 10)], {
          resources: AUTHORITY_FONT_BUNDLE,
        }),
        placement,
      });
      await blocked.entered.promise;

      localScene.rebind(secondPage.sceneGraph);
      blocked.release.resolve(undefined);

      await expect(pending).rejects.toThrow(/projection target changed/);
      expect(localScene.size().ghosts).toBe(0);
      expect(firstPage.sceneGraph.getAllNodes().size).toBe(0);
      expect(secondPage.sceneGraph.getAllNodes().size).toBe(0);
    } finally {
      await firstDoc.destroy();
      await secondDoc.destroy();
    }
  });

  it('does not let a superseded materialization replace a newer revision', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `draft-projection-${crypto.randomUUID()}`,
    });
    try {
      const page = doc.getPages()[0]!;
      const localScene = new LocalScene(page.sceneGraph);
      const blocked = deferredFontSource();
      const projection = createLocalSceneDraftProjection({
        getTarget: () => ({ doc, localScene, sourcePage: page }),
        subscribeTarget,
        fonts: blocked.source,
      });
      const first = projection.show({
        revision: revision(
          1,
          [
            insertNode('draft:root', null, 10),
            insertNode('draft:first-child', 'draft:root', 12),
          ],
          { resources: AUTHORITY_FONT_BUNDLE },
        ),
        placement,
      });
      await blocked.entered.promise;

      await projection.show({
        revision: revision(2, [
          insertNode('draft:root', null, 10),
          insertNode('draft:latest-child', 'draft:root', 12),
        ]),
        placement,
      });
      blocked.release.resolve(undefined);

      await expect(first).rejects.toThrow(/superseded/);
      expect([...localScene.ghostIds()]).toEqual(
        expect.arrayContaining(['draft:root', 'draft:latest-child']),
      );
      expect(localScene.getNode('draft:first-child')).toBeUndefined();
    } finally {
      await doc.destroy();
    }
  });

  it('does not let a cleared in-flight materialization resurrect ghosts', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `draft-projection-${crypto.randomUUID()}`,
    });
    try {
      const page = doc.getPages()[0]!;
      const localScene = new LocalScene(page.sceneGraph);
      const blocked = deferredFontSource();
      const projection = createLocalSceneDraftProjection({
        getTarget: () => ({ doc, localScene, sourcePage: page }),
        subscribeTarget,
        fonts: blocked.source,
      });
      const pending = projection.show({
        revision: revision(1, [insertNode('draft:root', null, 10)], {
          resources: AUTHORITY_FONT_BUNDLE,
        }),
        placement,
      });
      await blocked.entered.promise;

      projection.clear();
      blocked.release.resolve(undefined);

      await expect(pending).rejects.toThrow(/superseded/);
      expect(localScene.size().ghosts).toBe(0);
      expect(page.sceneGraph.getAllNodes().size).toBe(0);
    } finally {
      await doc.destroy();
    }
  });

  it('keeps the installed revision lease bound to the exact LocalScene generation', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `draft-projection-${crypto.randomUUID()}`,
    });
    try {
      const firstPage = doc.getPages()[0]!;
      const secondPageId = doc.addPage('Second');
      const secondPage = doc.getPage(secondPageId)!;
      const localScene = new LocalScene(firstPage.sceneGraph);
      const targetListeners = new Set<() => void>();
      let currentPage = firstPage;
      const projection = createLocalSceneDraftProjection({
        getTarget: () => ({
          doc,
          localScene,
          sourcePage: currentPage,
        }),
        subscribeTarget: (listener) => {
          targetListeners.add(listener);
          return () => targetListeners.delete(listener);
        },
        fonts,
      });

      const shown = await projection.show({
        revision: revision(1, [insertNode('draft:root', null, 10)]),
        placement,
      });
      const invalidated = vi.fn();
      shown.lease.subscribeInvalidated(invalidated);

      expect(shown.lease.isValid()).toBe(true);
      expect(shown.target).toEqual({ doc, page: firstPage });
      expect(localScene.size().ghosts).toBe(1);
      expect(targetListeners.size).toBe(1);

      currentPage = secondPage;
      localScene.rebind(secondPage.sceneGraph);

      expect(shown.lease.isValid()).toBe(false);
      expect(invalidated).toHaveBeenCalledOnce();
      expect(localScene.size().ghosts).toBe(0);
      expect(targetListeners.size).toBe(0);
      expect(firstPage.sceneGraph.getAllNodes().size).toBe(0);
      expect(secondPage.sceneGraph.getAllNodes().size).toBe(0);
    } finally {
      await doc.destroy();
    }
  });

  it('invalidates the installed lease when the overlay generation is globally reset', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `draft-projection-${crypto.randomUUID()}`,
    });
    try {
      const page = doc.getPages()[0]!;
      const localScene = new LocalScene(page.sceneGraph);
      const targetListeners = new Set<() => void>();
      const projection = createLocalSceneDraftProjection({
        getTarget: () => ({ doc, localScene, sourcePage: page }),
        subscribeTarget: (listener) => {
          targetListeners.add(listener);
          return () => targetListeners.delete(listener);
        },
        fonts,
      });
      const shown = await projection.show({
        revision: revision(1, [insertNode('draft:root', null, 10)]),
        placement,
      });
      const invalidated = vi.fn();
      shown.lease.subscribeInvalidated(invalidated);

      localScene.clearAll();

      expect(shown.lease.isValid()).toBe(false);
      expect(invalidated).toHaveBeenCalledOnce();
      expect(localScene.size().ghosts).toBe(0);
      expect(targetListeners.size).toBe(0);

      // Cleanup after the root release must neither re-acquire an owner nor re-enter invalidation.
      projection.clear();
      localScene.clearAll();
      expect(invalidated).toHaveBeenCalledOnce();
      expect(localScene.size().ghosts).toBe(0);
      expect(targetListeners.size).toBe(0);
    } finally {
      await doc.destroy();
    }
  });

  it('retires replacement and cleared leases without spurious invalidation', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `draft-projection-${crypto.randomUUID()}`,
    });
    try {
      const page = doc.getPages()[0]!;
      const localScene = new LocalScene(page.sceneGraph);
      const targetListeners = new Set<() => void>();
      const projection = createLocalSceneDraftProjection({
        getTarget: () => ({ doc, localScene, sourcePage: page }),
        subscribeTarget: (listener) => {
          targetListeners.add(listener);
          return () => targetListeners.delete(listener);
        },
        fonts,
      });

      const first = await projection.show({
        revision: revision(1, [insertNode('draft:root', null, 10)]),
        placement,
      });
      const firstInvalidated = vi.fn();
      first.lease.subscribeInvalidated(firstInvalidated);

      const second = await projection.show({
        revision: revision(2, [insertNode('draft:root', null, 20)]),
        placement,
      });
      const secondInvalidated = vi.fn();
      second.lease.subscribeInvalidated(secondInvalidated);

      expect(first.lease.isValid()).toBe(false);
      expect(firstInvalidated).not.toHaveBeenCalled();
      expect(second.lease.isValid()).toBe(true);
      expect(targetListeners.size).toBe(1);

      projection.clear();

      expect(second.lease.isValid()).toBe(false);
      expect(secondInvalidated).not.toHaveBeenCalled();
      expect(targetListeners.size).toBe(0);
      expect(localScene.size().ghosts).toBe(0);

      localScene.rebind(createStandaloneSceneGraph());
      expect(firstInvalidated).not.toHaveBeenCalled();
      expect(secondInvalidated).not.toHaveBeenCalled();
    } finally {
      await doc.destroy();
    }
  });

  it('invalidates an installed lease when the current document and overlay are replaced', async () => {
    const firstDoc = await WorkspaceTesting.open({
      workspaceId: `draft-projection-a-${crypto.randomUUID()}`,
    });
    const secondDoc = await WorkspaceTesting.open({
      workspaceId: `draft-projection-b-${crypto.randomUUID()}`,
    });
    try {
      const firstPage = firstDoc.getPages()[0]!;
      const secondPage = secondDoc.getPages()[0]!;
      const firstScene = new LocalScene(firstPage.sceneGraph);
      const secondScene = new LocalScene(secondPage.sceneGraph);
      const targetListeners = new Set<() => void>();
      let current = {
        doc: firstDoc,
        localScene: firstScene,
        sourcePage: firstPage,
      };
      const projection = createLocalSceneDraftProjection({
        getTarget: () => current,
        subscribeTarget: (listener) => {
          targetListeners.add(listener);
          return () => targetListeners.delete(listener);
        },
        fonts,
      });
      const shown = await projection.show({
        revision: revision(1, [insertNode('draft:root', null, 10)]),
        placement,
      });
      const invalidated = vi.fn();
      shown.lease.subscribeInvalidated(invalidated);

      current = {
        doc: secondDoc,
        localScene: secondScene,
        sourcePage: secondPage,
      };
      for (const listener of [...targetListeners]) listener();

      expect(shown.lease.isValid()).toBe(false);
      expect(invalidated).toHaveBeenCalledOnce();
      expect(firstScene.size().ghosts).toBe(0);
      expect(secondScene.size().ghosts).toBe(0);
      expect(targetListeners.size).toBe(0);
    } finally {
      await firstDoc.destroy();
      await secondDoc.destroy();
    }
  });
});
