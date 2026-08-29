import { describe, expect, it, vi } from 'vitest';
import { getWorldTransform } from '@repo/engine/geometry';
import { LocalScene } from '@repo/engine/scene';
import {
  createCandidateResourceManifest,
  prepareCandidateRevisionPayload,
  type CandidateResourceDigestV1,
} from '@repo/engine/serialization';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { sha256Bytes } from '@repo/shared';
import {
  createLocalSceneDraftProjection,
  createCandidateResourcePreparer,
  buildSlotNodes,
  type CandidateRevisionV1,
} from '@/features/live-draft';
import type { DraftSlotPlacementV1 } from '@/features/live-draft/draftSlots';

const placement: DraftSlotPlacementV1 = { x: 700, y: 0, width: 960 };

const appearance = {
  opacity: 1,
  visible: true,
  locked: false,
  blendMode: 'normal' as const,
};

const EMPTY_BUNDLE = createCandidateResourceManifest({
  schemaVersion: 1,
  blobs: [],
  fonts: [],
  images: [],
  tokenSets: [],
  tokenSetOrder: [],
  tokenSetStatuses: {},
  themes: [],
  themeGroups: [],
  activeThemes: [],
});

const resourcePreparer = createCandidateResourcePreparer({
  ensureResident: async () => {},
  findByDigest: () => null,
  findCanonicalDigest: () => null,
  subscribeCanonicalRegistrations: () => () => {},
});

const subscribeTarget = (_listener: () => void) => () => {};

const REAL_FONT_BYTES = new Uint8Array([0x00, 0x01, 0x00, 0x00, 0x11]);

const FONT_DIGEST =
  `sha256:${sha256Bytes(REAL_FONT_BYTES)}` as CandidateResourceDigestV1;
const AUTHORITY_FONT_BUNDLE = createCandidateResourceManifest({
  schemaVersion: 1,
  blobs: [
    {
      digest: FONT_DIGEST,
      byteLength: REAL_FONT_BYTES.byteLength,
      mediaType: 'font/ttf',
    },
  ],
  fonts: [
    {
      id: 'frontier-dev-inter-400-normal',
      family: 'Inter',
      weight: 400,
      style: 'normal',
      axes: {},
      blobDigest: FONT_DIGEST,
    },
  ],
  images: [],
  tokenSets: [],
  tokenSetOrder: [],
  tokenSetStatuses: {},
  themes: [],
  themeGroups: [],
  activeThemes: [],
});
const fontResourcePreparer = createCandidateResourcePreparer({
  ensureResident: async () => {},
  findByDigest: (digest) =>
    digest === FONT_DIGEST ? { digest, buffer: REAL_FONT_BYTES.buffer } : null,
  findCanonicalDigest: () => FONT_DIGEST,
  subscribeCanonicalRegistrations: () => () => {},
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
  const canonicalListeners = new Set<
    (entry: {
      family: string;
      weight: number;
      italic: boolean;
      digest: CandidateResourceDigestV1;
    }) => void
  >();
  const source = {
    ensureResident: async () => {
      entered.resolve(undefined);
      await release.promise;
    },
    findByDigest: (digest: CandidateResourceDigestV1) =>
      digest === FONT_DIGEST
        ? { digest, buffer: REAL_FONT_BYTES.buffer }
        : null,
    findCanonicalDigest: () => FONT_DIGEST,
    subscribeCanonicalRegistrations: (
      listener: (entry: {
        family: string;
        weight: number;
        italic: boolean;
        digest: CandidateResourceDigestV1;
      }) => void,
    ) => {
      canonicalListeners.add(listener);
      return () => canonicalListeners.delete(listener);
    },
  };
  return {
    entered,
    release,
    source: createCandidateResourcePreparer(source),
    listenerCount: () => canonicalListeners.size,
  };
}

function rotatingFontPreparer() {
  let canonical = FONT_DIGEST;
  const listeners = new Set<
    (entry: {
      family: string;
      weight: number;
      italic: boolean;
      digest: CandidateResourceDigestV1;
    }) => void
  >();
  return {
    preparer: createCandidateResourcePreparer({
      ensureResident: async () => {},
      findByDigest: (digest) =>
        digest === FONT_DIGEST
          ? { digest, buffer: REAL_FONT_BYTES.buffer }
          : null,
      findCanonicalDigest: () => canonical,
      subscribeCanonicalRegistrations: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    }),
    register(
      family: string,
      weight: number,
      italic: boolean,
      digest: CandidateResourceDigestV1,
    ) {
      if (family === 'Inter' && weight === 400 && !italic) canonical = digest;
      for (const listener of [...listeners]) {
        listener({ family, weight, italic, digest });
      }
    },
    listenerCount: () => listeners.size,
  };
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
  const { revisionDigest: overrideDigest, ...eventOverrides } = overrides;
  const draft = {
    kind: 'candidate-revision',
    runId: 'run-1',
    seq: 1,
    itemId: 'run-1:artifact:candidate-1',
    provenance: 'model',
    candidateId: 'candidate-1',
    revision: revisionNumber,
    baseRevision: revisionNumber === 1 ? null : revisionNumber - 1,
    sourceHash: `sha256:${String(revisionNumber).repeat(64)}`,
    plannedSectionCount: 1,
    sectionPreviews: [
      {
        sectionId: 'section-1',
        ordinal: 0,
        attemptId: 'attempt-section-1',
        fragmentHash: `sha256:${String(revisionNumber).repeat(64)}`,
        rootNodeId: 'draft:root',
        sectionComplete: true,
      },
    ],
    rootIds: ['draft:root'],
    operations,
    snapshot: { schemaVersion: 4, nodes: [], rootIds: [] },
    resources: EMPTY_BUNDLE,
    diagnostics: [],
    ...eventOverrides,
  } satisfies Omit<CandidateRevisionV1, 'revisionDigest'>;
  const prepared = prepareCandidateRevisionPayload(draft);
  return {
    ...draft,
    ...prepared.payload,
    revisionDigest: overrideDigest ?? prepared.revisionDigest,
  };
}

describe('LocalScene draft projection', () => {
  it('anchors an out-of-order section preview to its real planned slot', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `draft-ordinal-placement-${crypto.randomUUID()}`,
    });
    try {
      const page = doc.getPages()[0]!;
      const localScene = new LocalScene(page.sceneGraph);
      const projection = createLocalSceneDraftProjection({
        getTarget: () => ({ doc, localScene, sourcePage: page }),
        subscribeTarget,
        resourcePreparer,
      });
      const sectionAwareRevision = {
        ...revision(1, [
          insertNode('draft:root', null, 10),
          insertNode('draft:section-three', 'draft:root', 12),
        ]),
        plannedSectionCount: 3,
        sectionPreviews: [
          {
            sectionId: 'section-three',
            ordinal: 2,
            attemptId: 'attempt-3',
            fragmentHash: `sha256:${'3'.repeat(64)}`,
            rootNodeId: 'draft:section-three',
            sectionComplete: false,
          },
        ],
      } as CandidateRevisionV1;
      const plannedSlots = buildSlotNodes(
        [
          { sectionId: 'section-one', intent: 'Hero', complete: false },
          { sectionId: 'section-two', intent: 'Features', complete: false },
          { sectionId: 'section-three', intent: 'Footer', complete: false },
        ],
        placement,
      );
      const thirdSlot = plannedSlots.find(
        (node) => node.id === 'draft-slot:section-three',
      );
      if (thirdSlot === undefined)
        throw new Error('missing third planned slot');

      await projection.show({
        revision: sectionAwareRevision,
        placement,
        sectionPreviewAnchors: [
          {
            rootNodeId: 'draft:section-three',
            x: thirdSlot.components.transform.x,
            y: thirdSlot.components.transform.y,
          },
        ],
        signal: new AbortController().signal,
      });

      const effective = createStandaloneSceneGraph();
      const projectedRoot = localScene.getEffectiveNode('draft:root');
      const projectedSection = localScene.getEffectiveNode(
        'draft:section-three',
      );
      if (projectedRoot === undefined || projectedSection === undefined) {
        throw new Error('missing projected section hierarchy');
      }
      effective.addNode(projectedRoot, null);
      effective.addNode(projectedSection, projectedRoot.id);
      expect(getWorldTransform(effective, projectedSection.id).y).toBe(
        thirdSlot.components.transform.y,
      );
      expect(page.sceneGraph.getNode('draft:section-three')).toBeUndefined();
    } finally {
      await doc.destroy();
    }
  });

  it('rejects a section preview anchor outside the materialized candidate', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `draft-missing-anchor-${crypto.randomUUID()}`,
    });
    try {
      const page = doc.getPages()[0]!;
      const localScene = new LocalScene(page.sceneGraph);
      const projection = createLocalSceneDraftProjection({
        getTarget: () => ({ doc, localScene, sourcePage: page }),
        subscribeTarget,
        resourcePreparer,
      });

      await expect(
        projection.show({
          revision: revision(1, [insertNode('draft:root', null, 10)]),
          placement,
          sectionPreviewAnchors: [
            { rootNodeId: 'draft:missing', x: 120, y: 240 },
          ],
          signal: new AbortController().signal,
        }),
      ).rejects.toThrow('section preview anchor');
      expect(localScene.size().ghosts).toBe(0);
    } finally {
      await doc.destroy();
    }
  });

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
        resourcePreparer,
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
        signal: new AbortController().signal,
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
        signal: new AbortController().signal,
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
        resourcePreparer,
      });
      const firstRevision = revision(1, [
        insertNode('draft:root', null, 10),
        insertNode('draft:first-child', 'draft:root', 12),
      ]);

      await projection.show({
        revision: firstRevision,
        placement,
        signal: new AbortController().signal,
      });
      const firstIds = [...localScene.ghostIds()];

      await expect(
        projection.show({
          revision: revision(2, [
            insertNode('draft:root', null, 10),
            insertNode('draft:root', null, 20),
          ]),
          placement,
          signal: new AbortController().signal,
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
        resourcePreparer: fontResourcePreparer,
      });

      await projection.show({
        revision: revision(1, [insertNode('draft:root', null, 10)], {
          resources: AUTHORITY_FONT_BUNDLE,
        }),
        placement,
        signal: new AbortController().signal,
      });

      expect(doc.getFont('frontier-dev-inter-400-normal')).toBeNull();
      expect(doc.undo.undoStackLength).toBe(0);
    } finally {
      await doc.destroy();
    }
  });

  it('publishes no preview or workspace mutation when resource validation fails', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `draft-resource-failure-${crypto.randomUUID()}`,
    });
    try {
      const page = doc.getPages()[0]!;
      const graph = page.sceneGraph;
      const localScene = new LocalScene(graph);
      const projection = createLocalSceneDraftProjection({
        getTarget: () => ({ doc, localScene, sourcePage: page }),
        subscribeTarget,
        resourcePreparer,
      });
      const versionBefore = graph.getVersion();
      const invalidManifestRevision: CandidateRevisionV1 = {
        ...revision(1, [insertNode('draft:root', null, 10)]),
        resources: { ...EMPTY_BUNDLE, bytes: [0, 1, 2, 3] },
      };

      await expect(
        projection.show({
          revision: invalidManifestRevision,
          placement,
          signal: new AbortController().signal,
        }),
      ).rejects.toMatchObject({ code: 'invalid-manifest' });

      expect(localScene.size().ghosts).toBe(0);
      expect(graph.getVersion()).toBe(versionBefore);
      expect(graph.getAllNodes().size).toBe(0);
      expect(doc.undo.undoStackLength).toBe(0);
      expect(doc.getFont('frontier-dev-inter-400-normal')).toBeNull();
    } finally {
      await doc.destroy();
    }
  });

  it('publishes no preview or workspace mutation when font resolution is cancelled', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `draft-resource-cancel-${crypto.randomUUID()}`,
    });
    try {
      const page = doc.getPages()[0]!;
      const graph = page.sceneGraph;
      const localScene = new LocalScene(graph);
      const blocked = deferredFontSource();
      const projection = createLocalSceneDraftProjection({
        getTarget: () => ({ doc, localScene, sourcePage: page }),
        subscribeTarget,
        resourcePreparer: blocked.source,
      });
      const versionBefore = graph.getVersion();
      const controller = new AbortController();
      const pending = projection.show({
        revision: revision(1, [insertNode('draft:root', null, 10)], {
          resources: AUTHORITY_FONT_BUNDLE,
        }),
        placement,
        signal: controller.signal,
      });
      await blocked.entered.promise;

      controller.abort();
      await expect(pending).rejects.toMatchObject({ code: 'cancelled' });
      blocked.release.resolve(undefined);

      expect(localScene.size().ghosts).toBe(0);
      expect(graph.getVersion()).toBe(versionBefore);
      expect(graph.getAllNodes().size).toBe(0);
      expect(doc.undo.undoStackLength).toBe(0);
      expect(doc.getFont('frontier-dev-inter-400-normal')).toBeNull();
    } finally {
      await doc.destroy();
    }
  });

  it('synchronously clears the visible revision when its canonical face identity rotates', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `draft-font-identity-${crypto.randomUUID()}`,
    });
    try {
      const page = doc.getPages()[0]!;
      const localScene = new LocalScene(page.sceneGraph);
      const source = rotatingFontPreparer();
      const projection = createLocalSceneDraftProjection({
        getTarget: () => ({ doc, localScene, sourcePage: page }),
        subscribeTarget,
        resourcePreparer: source.preparer,
      });
      const shown = await projection.show({
        revision: revision(1, [insertNode('draft:root', null, 10)], {
          resources: AUTHORITY_FONT_BUNDLE,
        }),
        placement,
        signal: new AbortController().signal,
      });
      const invalidated = vi.fn();
      shown.lease.subscribeInvalidated(invalidated);

      source.register('Other', 400, false, FONT_DIGEST);
      source.register('Inter', 400, false, FONT_DIGEST);
      expect(localScene.size().ghosts).toBe(1);
      expect(shown.lease.isValid()).toBe(true);

      source.register('Inter', 400, false, `sha256:${'e'.repeat(64)}`);
      expect(localScene.size().ghosts).toBe(0);
      expect(shown.lease.isValid()).toBe(false);
      expect(invalidated).toHaveBeenCalledOnce();
      expect(source.listenerCount()).toBe(0);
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
        resourcePreparer: blocked.source,
      });
      const pending = projection.show({
        revision: revision(1, [insertNode('draft:root', null, 10)], {
          resources: AUTHORITY_FONT_BUNDLE,
        }),
        placement,
        signal: new AbortController().signal,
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
      expect(blocked.listenerCount()).toBe(0);
    } finally {
      await firstDoc.destroy();
      await secondDoc.destroy();
    }
  });

  it('does not install after the same document changes while materializing', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `draft-projection-doc-race-${crypto.randomUUID()}`,
    });
    try {
      const page = doc.getPages()[0]!;
      const localScene = new LocalScene(page.sceneGraph);
      const blocked = deferredFontSource();
      const projection = createLocalSceneDraftProjection({
        getTarget: () => ({ doc, localScene, sourcePage: page }),
        subscribeTarget,
        resourcePreparer: blocked.source,
      });
      const pending = projection.show({
        revision: revision(1, [insertNode('draft:root', null, 10)], {
          resources: AUTHORITY_FONT_BUNDLE,
        }),
        placement,
        signal: new AbortController().signal,
      });
      await blocked.entered.promise;

      await doc.atomic('User edit during draft materialization', () => {
        page.sceneGraph.addNode(insertNode('user:node', null, 0).node);
      });
      blocked.release.resolve(undefined);

      await expect(pending).rejects.toThrow(/document changed/);
      expect(localScene.size().ghosts).toBe(0);
      expect(page.sceneGraph.getNode('user:node')).not.toBeNull();
      expect(blocked.listenerCount()).toBe(0);
    } finally {
      await doc.destroy();
    }
  });

  it('invalidates an installed lease when the same document changes', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `draft-projection-doc-lease-${crypto.randomUUID()}`,
    });
    try {
      const page = doc.getPages()[0]!;
      const localScene = new LocalScene(page.sceneGraph);
      const projection = createLocalSceneDraftProjection({
        getTarget: () => ({ doc, localScene, sourcePage: page }),
        subscribeTarget,
        resourcePreparer,
      });
      const shown = await projection.show({
        revision: revision(1, [insertNode('draft:root', null, 10)]),
        placement,
        signal: new AbortController().signal,
      });
      const invalidated = vi.fn();
      shown.lease.subscribeInvalidated(invalidated);

      await doc.atomic('User edit after draft projection', () => {
        page.sceneGraph.addNode(insertNode('user:node', null, 0).node);
      });

      expect(shown.lease.isValid()).toBe(false);
      expect(invalidated).toHaveBeenCalledOnce();
      expect(localScene.size().ghosts).toBe(0);
      expect(page.sceneGraph.getNode('user:node')).not.toBeNull();
    } finally {
      await doc.destroy();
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
        resourcePreparer: blocked.source,
      });
      const pending = projection.show({
        revision: revision(1, [insertNode('draft:root', null, 10)], {
          resources: AUTHORITY_FONT_BUNDLE,
        }),
        placement,
        signal: new AbortController().signal,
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
        resourcePreparer: blocked.source,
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
        signal: new AbortController().signal,
      });
      await blocked.entered.promise;

      await projection.show({
        revision: revision(2, [
          insertNode('draft:root', null, 10),
          insertNode('draft:latest-child', 'draft:root', 12),
        ]),
        placement,
        signal: new AbortController().signal,
      });
      blocked.release.resolve(undefined);

      await expect(first).rejects.toThrow(/superseded/);
      expect([...localScene.ghostIds()]).toEqual(
        expect.arrayContaining(['draft:root', 'draft:latest-child']),
      );
      expect(localScene.getNode('draft:first-child')).toBeUndefined();
      expect(blocked.listenerCount()).toBe(1);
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
        resourcePreparer: blocked.source,
      });
      const pending = projection.show({
        revision: revision(1, [insertNode('draft:root', null, 10)], {
          resources: AUTHORITY_FONT_BUNDLE,
        }),
        placement,
        signal: new AbortController().signal,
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
        resourcePreparer,
      });

      const shown = await projection.show({
        revision: revision(1, [insertNode('draft:root', null, 10)]),
        placement,
        signal: new AbortController().signal,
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
        resourcePreparer,
      });
      const shown = await projection.show({
        revision: revision(1, [insertNode('draft:root', null, 10)]),
        placement,
        signal: new AbortController().signal,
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
        resourcePreparer,
      });

      const first = await projection.show({
        revision: revision(1, [insertNode('draft:root', null, 10)]),
        placement,
        signal: new AbortController().signal,
      });
      const firstInvalidated = vi.fn();
      first.lease.subscribeInvalidated(firstInvalidated);

      const second = await projection.show({
        revision: revision(2, [insertNode('draft:root', null, 20)]),
        placement,
        signal: new AbortController().signal,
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

  it('attempts every projection cleanup when unsubscription and invalidation listeners throw', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `draft-projection-hostile-${crypto.randomUUID()}`,
    });
    try {
      const page = doc.getPages()[0]!;
      const localScene = new LocalScene(page.sceneGraph);
      let current: Readonly<{
        doc: typeof doc;
        localScene: typeof localScene;
        sourcePage: typeof page;
      }> | null = { doc, localScene, sourcePage: page };
      let targetChanged = () => {};
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const projection = createLocalSceneDraftProjection({
        getTarget: () => current,
        subscribeTarget: (listener) => {
          targetChanged = listener;
          return () => {
            throw new Error('secret target subscription path');
          };
        },
        resourcePreparer,
      });
      const shown = await projection.show({
        revision: revision(1, [insertNode('draft:root', null, 10)]),
        placement,
        signal: new AbortController().signal,
      });
      shown.lease.subscribeInvalidated(() => {
        throw new Error('secret invalidation listener');
      });

      current = null;
      expect(() => targetChanged()).not.toThrow();

      expect(shown.lease.isValid()).toBe(false);
      expect(localScene.size().ghosts).toBe(0);
      expect(warn).toHaveBeenCalledTimes(2);
      expect(warn.mock.calls.flat().join('\n')).not.toContain('secret');
      expect(() => projection.clear()).not.toThrow();
      shown.preparedResources.dispose();
    } finally {
      vi.restoreAllMocks();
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
        resourcePreparer,
      });
      const shown = await projection.show({
        revision: revision(1, [insertNode('draft:root', null, 10)]),
        placement,
        signal: new AbortController().signal,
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
