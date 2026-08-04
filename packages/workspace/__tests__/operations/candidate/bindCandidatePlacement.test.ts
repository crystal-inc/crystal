import { createNode, type BaseNode } from '@repo/engine/nodes';
import {
  createNativeSceneResourceBundle,
  encodeNativeSceneSnapshot,
  hashNativeSceneSnapshot,
} from '@repo/engine/serialization';
import { canonicalJsonStringify, hashCanonicalJsonValue } from '@repo/shared';
import { describe, expect, it } from 'vitest';
import {
  applyCandidateOperations,
  bindCandidatePlacement,
  createCandidateImmutableResourceContext,
  createCandidatePlacementAuthorization,
  guardFromCandidatePlacementBinding,
  hashCandidatePlacementAuthorizationPayload,
  hashCandidatePlacementBinding,
  hashCandidatePlacementOperations,
  hashCandidateRootSubtree,
  type BindCandidatePlacementResult,
  type CandidateOperation,
  type CandidatePlacementRootBindingV1,
  type PlaceCandidateRootOperation,
} from '../../../src/operations/candidate';
import { createWorkspaceFromNativeSnapshot } from '../../../src/snapshots/createWorkspaceFromNativeSnapshot';
import { WorkspaceTesting } from '../../../src/testing';
import { candidateNode } from './_fixtures';

type InsertNodeOperation = Extract<CandidateOperation, { kind: 'insertNode' }>;

const EMPTY_RESOURCES = createNativeSceneResourceBundle({
  schemaVersion: 1,
  fonts: [],
  images: [],
  variableSets: [],
  variableModes: [],
  variableCollections: [],
  activeVariableModes: [],
});

const EFFECTIVE_SOURCE_HASH = hashCanonicalJsonValue({
  schemaVersion: 1,
  source: 'task-5-binder-fixture',
});

function candidateInsert(
  id: string,
  type: BaseNode['type'],
  parentId: string | null,
  transform: { x: number; y: number; width: number; height: number },
): InsertNodeOperation {
  const node = candidateNode(id, type, parentId);
  return {
    kind: 'insertNode',
    node: {
      ...node,
      components: {
        ...node.components,
        transform: { ...transform, rotation: 0 },
      },
    },
  };
}

function creationOperations(): readonly InsertNodeOperation[] {
  return [
    candidateInsert('candidate-1', 'frame', null, {
      x: 5,
      y: 7,
      width: 50,
      height: 20,
    }),
    candidateInsert('candidate-child', 'rect', 'candidate-1', {
      x: 3,
      y: 4,
      width: 8,
      height: 9,
    }),
    candidateInsert('candidate-2', 'frame', null, {
      x: 11,
      y: 13,
      width: 30,
      height: 40,
    }),
  ];
}

function sourceMap() {
  return {
    effectiveSourceHash: EFFECTIVE_SOURCE_HASH,
    entries: [
      {
        sourceNodeId: 'source-root-1',
        nativeNodeIds: ['candidate-1', 'candidate-child'],
        origin: 'generated' as const,
      },
      {
        sourceNodeId: 'source-root-2',
        nativeNodeIds: ['candidate-2'],
        origin: 'generated' as const,
      },
    ],
  };
}

function expectSuccess(
  result: BindCandidatePlacementResult,
): asserts result is Extract<BindCandidatePlacementResult, { ok: true }> {
  if (!result.ok) throw new Error(result.diagnostics[0]?.message);
}

function expectFailure(
  result: BindCandidatePlacementResult,
  code: string,
): asserts result is Extract<BindCandidatePlacementResult, { ok: false }> {
  expect(result.ok).toBe(false);
  if (result.ok) throw new Error('Expected binder failure');
  expect(result.diagnostics).toHaveLength(1);
  expect(result.diagnostics[0]?.code).toBe(code);
  expect(
    result.diagnostics[0]?.operationIndex === null ||
      typeof result.diagnostics[0]?.operationIndex === 'number',
  ).toBe(true);
  expect(typeof result.diagnostics[0]?.message).toBe('string');
  expect(Object.keys(result).sort()).toEqual(['diagnostics', 'ok']);
}

async function independentlyReplayCreation(input: {
  readonly snapshot: unknown;
  readonly operations: readonly CandidateOperation[];
}) {
  const hydrated = await createWorkspaceFromNativeSnapshot(
    input.snapshot,
    EMPTY_RESOURCES,
  );
  try {
    const resources = createCandidateImmutableResourceContext({
      snapshot: input.snapshot,
      resources: EMPTY_RESOURCES,
    });
    const result = await applyCandidateOperations({
      workspace: hydrated.workspace,
      page: hydrated.page,
      resources,
      operations: input.operations,
      authority: { mode: 'candidate-create' },
    });
    if (!result.ok) throw new Error(result.diagnostics[0]?.message);
    const rootBindings: readonly CandidatePlacementRootBindingV1[] =
      result.rootIds.map((candidateRootNodeId, ordinal) => ({
        candidateRootNodeId,
        ordinal,
        expectedRootHash: hashCandidateRootSubtree(
          hydrated.page.sceneGraph,
          candidateRootNodeId,
        ),
      }));
    const snapshot = encodeNativeSceneSnapshot(
      hydrated.page.sceneGraph,
      hydrated.page.sceneGraph.getRootIds(),
    );
    return {
      rootBindings,
      snapshotHash: hashNativeSceneSnapshot(snapshot),
    };
  } finally {
    await hydrated.dispose();
  }
}

describe('bindCandidatePlacement', () => {
  it('derives top-level roots from creation replay and closes exact deterministic hashes', async () => {
    const fixture = await WorkspaceTesting.open({
      workspaceId: `binder-top-level-${crypto.randomUUID()}`,
    });
    try {
      const page = fixture.getPages()[0]!;
      const anchor = createNode('frame');
      anchor.id = 'anchor';
      anchor.components.transform = {
        x: 30,
        y: 40,
        width: 120,
        height: 90,
        rotation: 0,
      };
      const existing = createNode('rect');
      existing.id = 'existing';
      page.sceneGraph.addNode(anchor);
      page.sceneGraph.addNode(existing);

      const frozenSnapshot = encodeNativeSceneSnapshot(
        page.sceneGraph,
        page.sceneGraph.getRootIds(),
      );
      const frozenSnapshotHash = hashNativeSceneSnapshot(frozenSnapshot);
      const liveBeforeHash = frozenSnapshotHash;
      const authorization = createCandidatePlacementAuthorization({
        authorizationId: 'authorization-top-level',
        sourceSnapshotHash: frozenSnapshotHash,
        scope: 'extend-screen',
        maxCreatedRoots: 2,
        page,
        target: {
          kind: 'top-level-canvas',
          anchorRootId: anchor.id,
          relation: 'right-of',
          hostOrigin: { x: 0, y: 0 },
          gap: 24,
        },
      });
      const operations = creationOperations();
      const input = {
        candidateId: 'candidate-top-level',
        logicalPageId: page.id,
        authorization,
        creationArtifact: {
          schemaVersion: 1,
          effectiveSourceHash: EFFECTIVE_SOURCE_HASH,
          frozenTargetSnapshotHash: frozenSnapshotHash,
          operations,
        },
        sourceMap: sourceMap(),
        frozenSnapshot,
        frozenResources: EMPTY_RESOURCES,
      };

      const expectedCreation = await independentlyReplayCreation({
        snapshot: frozenSnapshot,
        operations,
      });
      const first = await bindCandidatePlacement(input);
      const second = await bindCandidatePlacement(input);

      expectSuccess(first);
      expectSuccess(second);
      expect(second).toEqual(first);
      expect(canonicalJsonStringify(second)).toBe(
        canonicalJsonStringify(first),
      );
      expect(first.placementBinding.rootBindings).toEqual(
        expectedCreation.rootBindings,
      );
      expect(first.placementBinding.prePlacementSnapshotHash).toBe(
        expectedCreation.snapshotHash,
      );
      expect(first.cumulativeOperationsArtifact).toMatchObject({
        schemaVersion: 1,
        effectiveSourceHash: EFFECTIVE_SOURCE_HASH,
        frozenTargetSnapshotHash: frozenSnapshotHash,
      });
      expect(
        first.cumulativeOperationsArtifact.operations.slice(0, -2),
      ).toEqual(operations);
      const placements = first.cumulativeOperationsArtifact.operations.slice(
        -2,
      ) as readonly PlaceCandidateRootOperation[];
      expect(placements).toEqual([
        {
          kind: 'placeCandidateRoot',
          nodeId: 'candidate-1',
          parentId: null,
          index: 2,
          position: { x: 174, y: 40 },
        },
        {
          kind: 'placeCandidateRoot',
          nodeId: 'candidate-2',
          parentId: null,
          index: 3,
          position: { x: 248, y: 40 },
        },
      ]);
      expect(first.placementBinding.placementOperationHash).toBe(
        hashCandidatePlacementOperations(placements),
      );
      expect(first.placementBinding.postPlacementSnapshotHash).toBe(
        first.snapshotHash,
      );
      expect(hashNativeSceneSnapshot(first.snapshot)).toBe(first.snapshotHash);
      expect(first.placementBindingHash).toBe(
        hashCandidatePlacementBinding(first.placementBinding),
      );
      expect(
        guardFromCandidatePlacementBinding(first.placementBinding),
      ).toEqual({
        authorizationHash: authorization.authorizationHash,
        rootBindings: expectedCreation.rootBindings,
        placementOperationHash: first.placementBinding.placementOperationHash,
      });
      expect(first.snapshot.rootIds).toEqual([
        'anchor',
        'existing',
        'candidate-1',
        'candidate-2',
      ]);
      expect(
        hashNativeSceneSnapshot(
          encodeNativeSceneSnapshot(
            page.sceneGraph,
            page.sceneGraph.getRootIds(),
          ),
        ),
      ).toBe(liveBeforeHash);
    } finally {
      await fixture.destroy();
    }
  });

  it('binds independently replayed roots into a child slot without mutating the fixture', async () => {
    const fixture = await WorkspaceTesting.open({
      workspaceId: `binder-child-slot-${crypto.randomUUID()}`,
    });
    try {
      const page = fixture.getPages()[0]!;
      const parent = createNode('frame');
      parent.id = 'parent';
      const existing = createNode('rect');
      existing.id = 'existing';
      page.sceneGraph.addNode(parent);
      page.sceneGraph.addNode(existing, parent.id);
      const frozenSnapshot = encodeNativeSceneSnapshot(
        page.sceneGraph,
        page.sceneGraph.getRootIds(),
      );
      const frozenSnapshotHash = hashNativeSceneSnapshot(frozenSnapshot);
      const authorization = createCandidatePlacementAuthorization({
        authorizationId: 'authorization-child-slot',
        sourceSnapshotHash: frozenSnapshotHash,
        scope: 'extend-section',
        maxCreatedRoots: 2,
        page,
        target: {
          kind: 'child-slot',
          parentId: parent.id,
          anchorChildId: null,
          relation: 'append',
        },
      });

      const result = await bindCandidatePlacement({
        candidateId: 'candidate-child-slot',
        logicalPageId: page.id,
        authorization,
        creationArtifact: {
          schemaVersion: 1,
          effectiveSourceHash: EFFECTIVE_SOURCE_HASH,
          frozenTargetSnapshotHash: frozenSnapshotHash,
          operations: creationOperations(),
        },
        sourceMap: sourceMap(),
        frozenSnapshot,
        frozenResources: EMPTY_RESOURCES,
      });

      expectSuccess(result);
      expect(result.cumulativeOperationsArtifact.operations.slice(-2)).toEqual([
        {
          kind: 'placeCandidateRoot',
          nodeId: 'candidate-1',
          parentId: 'parent',
          index: 1,
          position: null,
        },
        {
          kind: 'placeCandidateRoot',
          nodeId: 'candidate-2',
          parentId: 'parent',
          index: 2,
          position: null,
        },
      ]);
      expect(result.snapshot.rootIds).toEqual(['parent']);
      expect(
        result.snapshot.nodes
          .filter(({ parentId }) => parentId === 'parent')
          .map(({ id }) => id),
      ).toEqual(['existing', 'candidate-1', 'candidate-2']);
      expect(page.sceneGraph.getChildIds(parent.id)).toEqual(['existing']);
      expect(
        hashNativeSceneSnapshot(
          encodeNativeSceneSnapshot(
            page.sceneGraph,
            page.sceneGraph.getRootIds(),
          ),
        ),
      ).toBe(frozenSnapshotHash);
    } finally {
      await fixture.destroy();
    }
  });

  it('rejects malformed and mismatched frozen inputs before hydrating a workspace', async () => {
    const fixture = await WorkspaceTesting.open({
      workspaceId: `binder-invalid-input-${crypto.randomUUID()}`,
    });
    try {
      const page = fixture.getPages()[0]!;
      const anchor = createNode('frame');
      anchor.id = 'anchor';
      page.sceneGraph.addNode(anchor);
      const frozenSnapshot = encodeNativeSceneSnapshot(
        page.sceneGraph,
        page.sceneGraph.getRootIds(),
      );
      const frozenSnapshotHash = hashNativeSceneSnapshot(frozenSnapshot);
      const authorization = createCandidatePlacementAuthorization({
        authorizationId: 'authorization-invalid-input',
        sourceSnapshotHash: frozenSnapshotHash,
        scope: 'extend-screen',
        maxCreatedRoots: 2,
        page,
        target: {
          kind: 'top-level-canvas',
          anchorRootId: anchor.id,
          relation: 'right-of',
          hostOrigin: { x: 0, y: 0 },
          gap: 10,
        },
      });
      const base = {
        candidateId: 'candidate-invalid-input',
        logicalPageId: page.id,
        authorization,
        creationArtifact: {
          schemaVersion: 1,
          effectiveSourceHash: EFFECTIVE_SOURCE_HASH,
          frozenTargetSnapshotHash: frozenSnapshotHash,
          operations: creationOperations(),
        },
        sourceMap: sourceMap(),
        frozenSnapshot,
        frozenResources: EMPTY_RESOURCES,
      };
      const created: string[] = [];
      const disposed: string[] = [];
      const seam = {
        onWorkspaceCreated: (phase: string) => created.push(phase),
        onWorkspaceDisposed: (phase: string) => disposed.push(phase),
      };
      const otherSnapshotHash = hashNativeSceneSnapshot({
        schemaVersion: 1,
        nodes: [],
        rootIds: [],
      });
      const wrongSourcePayload = {
        schemaVersion: authorization.schemaVersion,
        authorizationId: authorization.authorizationId,
        sourceSnapshotHash: otherSnapshotHash,
        scope: authorization.scope,
        maxCreatedRoots: authorization.maxCreatedRoots,
        target: authorization.target,
      };

      const sourceMismatch = await bindCandidatePlacement(
        {
          ...base,
          authorization: {
            ...wrongSourcePayload,
            authorizationHash:
              hashCandidatePlacementAuthorizationPayload(wrongSourcePayload),
          },
        },
        seam,
      );
      expectFailure(sourceMismatch, 'invalid-placement-contract');

      const frozenMismatch = await bindCandidatePlacement(
        {
          ...base,
          creationArtifact: {
            ...base.creationArtifact,
            frozenTargetSnapshotHash: otherSnapshotHash,
          },
        },
        seam,
      );
      expectFailure(frozenMismatch, 'invalid-placement-contract');

      const effectiveMismatch = await bindCandidatePlacement(
        {
          ...base,
          sourceMap: {
            ...base.sourceMap,
            effectiveSourceHash: otherSnapshotHash,
          },
        },
        seam,
      );
      expectFailure(effectiveMismatch, 'invalid-placement-contract');

      const malformedMap = await bindCandidatePlacement(
        {
          ...base,
          sourceMap: { ...base.sourceMap, future: true },
        },
        seam,
      );
      expectFailure(malformedMap, 'invalid-placement-contract');

      const tamperedSuffix = await bindCandidatePlacement(
        {
          ...base,
          creationArtifact: {
            ...base.creationArtifact,
            operations: [
              ...base.creationArtifact.operations,
              {
                kind: 'placeCandidateRoot' as const,
                nodeId: 'candidate-1',
                parentId: null,
                index: 99,
                position: null,
              },
            ],
          },
        },
        seam,
      );
      expectFailure(tamperedSuffix, 'placement-authority-violation');
      expect(created).toEqual([]);
      expect(disposed).toEqual([]);
    } finally {
      await fixture.destroy();
    }
  });

  it('rejects missing, duplicate, foreign, authorized-only, and excessive root evidence', async () => {
    const fixture = await WorkspaceTesting.open({
      workspaceId: `binder-root-evidence-${crypto.randomUUID()}`,
    });
    try {
      const page = fixture.getPages()[0]!;
      const anchor = createNode('frame');
      anchor.id = 'anchor';
      page.sceneGraph.addNode(anchor);
      const frozenSnapshot = encodeNativeSceneSnapshot(
        page.sceneGraph,
        page.sceneGraph.getRootIds(),
      );
      const frozenSnapshotHash = hashNativeSceneSnapshot(frozenSnapshot);
      const authorization = createCandidatePlacementAuthorization({
        authorizationId: 'authorization-root-evidence',
        sourceSnapshotHash: frozenSnapshotHash,
        scope: 'extend-screen',
        maxCreatedRoots: 2,
        page,
        target: {
          kind: 'top-level-canvas',
          anchorRootId: anchor.id,
          relation: 'right-of',
          hostOrigin: { x: 0, y: 0 },
          gap: 10,
        },
      });
      const base = {
        candidateId: 'candidate-root-evidence',
        logicalPageId: page.id,
        authorization,
        creationArtifact: {
          schemaVersion: 1,
          effectiveSourceHash: EFFECTIVE_SOURCE_HASH,
          frozenTargetSnapshotHash: frozenSnapshotHash,
          operations: creationOperations(),
        },
        sourceMap: sourceMap(),
        frozenSnapshot,
        frozenResources: EMPTY_RESOURCES,
      };
      const lifecycle: string[] = [];
      const seam = {
        onWorkspaceCreated: (phase: string) =>
          lifecycle.push(`created:${phase}`),
        onWorkspaceDisposed: (phase: string) =>
          lifecycle.push(`disposed:${phase}`),
      };

      const missing = await bindCandidatePlacement(
        {
          ...base,
          sourceMap: {
            ...base.sourceMap,
            entries: base.sourceMap.entries.slice(0, 1),
          },
        },
        seam,
      );
      expectFailure(missing, 'invalid-root-binding');

      const authorizedOnly = await bindCandidatePlacement(
        {
          ...base,
          sourceMap: {
            ...base.sourceMap,
            entries: base.sourceMap.entries.map((entry) => ({
              ...entry,
              origin: 'authorized-fragment' as const,
            })),
          },
        },
        seam,
      );
      expectFailure(authorizedOnly, 'invalid-root-binding');

      const foreign = await bindCandidatePlacement(
        {
          ...base,
          sourceMap: {
            ...base.sourceMap,
            entries: [
              ...base.sourceMap.entries,
              {
                sourceNodeId: 'foreign-source',
                nativeNodeIds: ['foreign-native-root'],
                origin: 'generated' as const,
              },
            ],
          },
        },
        seam,
      );
      expectFailure(foreign, 'invalid-root-binding');

      const duplicate = await bindCandidatePlacement(
        {
          ...base,
          sourceMap: {
            ...base.sourceMap,
            entries: [
              ...base.sourceMap.entries,
              {
                sourceNodeId: 'duplicate-native-source',
                nativeNodeIds: ['candidate-1'],
                origin: 'generated' as const,
              },
            ],
          },
        },
        seam,
      );
      expectFailure(duplicate, 'invalid-placement-contract');

      const oneRootAuthorization = createCandidatePlacementAuthorization({
        authorizationId: 'authorization-one-root',
        sourceSnapshotHash: frozenSnapshotHash,
        scope: 'extend-screen',
        maxCreatedRoots: 1,
        page,
        target: {
          kind: 'top-level-canvas',
          anchorRootId: anchor.id,
          relation: 'right-of',
          hostOrigin: { x: 0, y: 0 },
          gap: 10,
        },
      });
      const excessive = await bindCandidatePlacement(
        { ...base, authorization: oneRootAuthorization },
        seam,
      );
      expectFailure(excessive, 'invalid-root-binding');

      expect(lifecycle).toEqual([
        'created:creation-replay',
        'disposed:creation-replay',
        'created:creation-replay',
        'disposed:creation-replay',
        'created:creation-replay',
        'disposed:creation-replay',
        'created:creation-replay',
        'disposed:creation-replay',
      ]);
    } finally {
      await fixture.destroy();
    }
  });

  it('fails stale target and illegal child-root placement with no partial artifact', async () => {
    const fixture = await WorkspaceTesting.open({
      workspaceId: `binder-stale-and-illegal-${crypto.randomUUID()}`,
    });
    try {
      const page = fixture.getPages()[0]!;
      const parent = createNode('frame');
      parent.id = 'parent';
      page.sceneGraph.addNode(parent);
      const frozenSnapshot = encodeNativeSceneSnapshot(
        page.sceneGraph,
        page.sceneGraph.getRootIds(),
      );
      const frozenSnapshotHash = hashNativeSceneSnapshot(frozenSnapshot);
      const topAuthorization = createCandidatePlacementAuthorization({
        authorizationId: 'authorization-stale-binder',
        sourceSnapshotHash: frozenSnapshotHash,
        scope: 'extend-screen',
        maxCreatedRoots: 2,
        page,
        target: {
          kind: 'top-level-canvas',
          anchorRootId: parent.id,
          relation: 'right-of',
          hostOrigin: { x: 0, y: 0 },
          gap: 10,
        },
      });
      if (topAuthorization.target.kind !== 'top-level-canvas') {
        throw new Error('Expected top-level authorization');
      }
      const stalePayload = {
        schemaVersion: topAuthorization.schemaVersion,
        authorizationId: topAuthorization.authorizationId,
        sourceSnapshotHash: topAuthorization.sourceSnapshotHash,
        scope: topAuthorization.scope,
        maxCreatedRoots: topAuthorization.maxCreatedRoots,
        target: {
          ...topAuthorization.target,
          expectedPageRootsHash: hashCanonicalJsonValue({ stale: true }),
        },
      };
      const common = {
        candidateId: 'candidate-stale-or-illegal',
        logicalPageId: page.id,
        creationArtifact: {
          schemaVersion: 1,
          effectiveSourceHash: EFFECTIVE_SOURCE_HASH,
          frozenTargetSnapshotHash: frozenSnapshotHash,
          operations: creationOperations(),
        },
        sourceMap: sourceMap(),
        frozenSnapshot,
        frozenResources: EMPTY_RESOURCES,
      };
      const stale = await bindCandidatePlacement({
        ...common,
        authorization: {
          ...stalePayload,
          authorizationHash:
            hashCandidatePlacementAuthorizationPayload(stalePayload),
        },
      });
      expectFailure(stale, 'stale-placement-target');

      const childAuthorization = createCandidatePlacementAuthorization({
        authorizationId: 'authorization-illegal-child-root',
        sourceSnapshotHash: frozenSnapshotHash,
        scope: 'extend-section',
        maxCreatedRoots: 1,
        page,
        target: {
          kind: 'child-slot',
          parentId: parent.id,
          anchorChildId: null,
          relation: 'append',
        },
      });
      const illegal = await bindCandidatePlacement({
        ...common,
        authorization: childAuthorization,
        creationArtifact: {
          ...common.creationArtifact,
          operations: [
            candidateInsert('root-only-section', 'section', null, {
              x: 0,
              y: 0,
              width: 100,
              height: 100,
            }),
          ],
        },
        sourceMap: {
          effectiveSourceHash: EFFECTIVE_SOURCE_HASH,
          entries: [
            {
              sourceNodeId: 'section-source',
              nativeNodeIds: ['root-only-section'],
              origin: 'generated',
            },
          ],
        },
      });
      expectFailure(illegal, 'placement-authority-violation');
    } finally {
      await fixture.destroy();
    }
  });

  it('disposes all three independent workspaces when the second replay is forced to mismatch', async () => {
    const fixture = await WorkspaceTesting.open({
      workspaceId: `binder-replay-mismatch-${crypto.randomUUID()}`,
    });
    try {
      const page = fixture.getPages()[0]!;
      const anchor = createNode('frame');
      anchor.id = 'anchor';
      page.sceneGraph.addNode(anchor);
      const frozenSnapshot = encodeNativeSceneSnapshot(
        page.sceneGraph,
        page.sceneGraph.getRootIds(),
      );
      const frozenSnapshotHash = hashNativeSceneSnapshot(frozenSnapshot);
      const authorization = createCandidatePlacementAuthorization({
        authorizationId: 'authorization-replay-mismatch',
        sourceSnapshotHash: frozenSnapshotHash,
        scope: 'extend-screen',
        maxCreatedRoots: 2,
        page,
        target: {
          kind: 'top-level-canvas',
          anchorRootId: anchor.id,
          relation: 'right-of',
          hostOrigin: { x: 0, y: 0 },
          gap: 10,
        },
      });
      const lifecycle: string[] = [];

      const result = await bindCandidatePlacement(
        {
          candidateId: 'candidate-replay-mismatch',
          logicalPageId: page.id,
          authorization,
          creationArtifact: {
            schemaVersion: 1,
            effectiveSourceHash: EFFECTIVE_SOURCE_HASH,
            frozenTargetSnapshotHash: frozenSnapshotHash,
            operations: creationOperations(),
          },
          sourceMap: sourceMap(),
          frozenSnapshot,
          frozenResources: EMPTY_RESOURCES,
        },
        {
          onWorkspaceCreated: (phase) => lifecycle.push(`created:${phase}`),
          onWorkspaceDisposed: (phase) => lifecycle.push(`disposed:${phase}`),
          secondReplaySnapshotHash: () =>
            hashCanonicalJsonValue({ forced: 'second-replay-mismatch' }),
        },
      );

      expectFailure(result, 'placement-replay-mismatch');
      expect(lifecycle).toEqual([
        'created:creation-replay',
        'disposed:creation-replay',
        'created:first-cumulative-replay',
        'disposed:first-cumulative-replay',
        'created:second-cumulative-replay',
        'disposed:second-cumulative-replay',
      ]);
    } finally {
      await fixture.destroy();
    }
  });

  it('snapshots scalar binder fields once before replay', async () => {
    const fixture = await WorkspaceTesting.open({
      workspaceId: `binder-scalar-snapshot-${crypto.randomUUID()}`,
    });
    try {
      const page = fixture.getPages()[0]!;
      const anchor = createNode('frame');
      anchor.id = 'anchor';
      page.sceneGraph.addNode(anchor);
      const frozenSnapshot = encodeNativeSceneSnapshot(
        page.sceneGraph,
        page.sceneGraph.getRootIds(),
      );
      const frozenSnapshotHash = hashNativeSceneSnapshot(frozenSnapshot);
      const authorization = createCandidatePlacementAuthorization({
        authorizationId: 'authorization-scalar-snapshot',
        sourceSnapshotHash: frozenSnapshotHash,
        scope: 'extend-screen',
        maxCreatedRoots: 2,
        page,
        target: {
          kind: 'top-level-canvas',
          anchorRootId: anchor.id,
          relation: 'right-of',
          hostOrigin: { x: 0, y: 0 },
          gap: 10,
        },
      });
      let candidateIdReads = 0;
      let logicalPageIdReads = 0;
      const input = {
        get candidateId() {
          candidateIdReads += 1;
          return candidateIdReads === 1
            ? 'candidate-scalar-snapshot'
            : '__proto__';
        },
        get logicalPageId() {
          logicalPageIdReads += 1;
          return logicalPageIdReads === 1 ? page.id : 'wrong-page';
        },
        authorization,
        creationArtifact: {
          schemaVersion: 1,
          effectiveSourceHash: EFFECTIVE_SOURCE_HASH,
          frozenTargetSnapshotHash: frozenSnapshotHash,
          operations: creationOperations(),
        },
        sourceMap: sourceMap(),
        frozenSnapshot,
        frozenResources: EMPTY_RESOURCES,
      };

      const result = await bindCandidatePlacement(input);

      expectSuccess(result);
      expect(result.placementBinding.candidateId).toBe(
        'candidate-scalar-snapshot',
      );
      expect(candidateIdReads).toBe(1);
      expect(logicalPageIdReads).toBe(1);
    } finally {
      await fixture.destroy();
    }
  });
});
