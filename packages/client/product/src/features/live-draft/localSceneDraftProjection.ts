import { getUnionWorldBounds, type Bounds } from '@repo/engine/geometry';
import type { BaseNode } from '@repo/engine/nodes';
import {
  decodeNativeSceneSnapshot,
  encodeNativeSceneSnapshot,
} from '@repo/engine/serialization';
import type {
  LocalSceneView,
  OwnedLocalScene,
  OverlayOwner,
} from '@repo/engine/scene';
import {
  applyCandidateOperations,
  createWorkspaceFromNativeSnapshot,
  type WorkspacePage,
} from '@repo/workspace';
import {
  prepareDraftCandidate,
  type DraftFontSourceV1,
} from './applyDraftCandidate';
import type { CandidateRevisionV1 } from './contract';
import type { DraftProjectionV1 } from './draftProjection';
import type { DraftSlotPlacementV1 } from './draftSlots';

interface ProjectedGhost {
  readonly node: BaseNode;
  readonly parentId: string | null;
  readonly index: string | undefined;
}

interface MaterializedRevision {
  readonly bounds: Bounds;
  readonly rootIds: readonly string[];
  readonly ghosts: readonly ProjectedGhost[];
}

export interface LocalSceneDraftProjectionDependenciesV1 {
  readonly getTarget: () => Readonly<{
    localScene: LocalSceneView;
    sourcePage: Pick<WorkspacePage, 'sceneGraph'>;
  }> | null;
  readonly fonts: DraftFontSourceV1;
}

function copyProjection(
  graph: ReturnType<typeof decodeNativeSceneSnapshot>,
  rootIds: readonly string[],
): readonly ProjectedGhost[] {
  const ghosts: ProjectedGhost[] = [];
  const walk = (nodeId: string, parentId: string | null): void => {
    const node = graph.getNode(nodeId);
    if (node === undefined) {
      throw new Error(`Materialized draft is missing node "${nodeId}"`);
    }
    const entry = graph
      .getChildEntries(parentId)
      .find((candidate) => candidate.id === nodeId);
    ghosts.push(
      Object.freeze({
        node: parentId === node.parentId ? node : { ...node, parentId },
        parentId,
        index: entry?.index,
      }),
    );
    for (const child of graph.getChildEntries(nodeId)) {
      walk(child.id, nodeId);
    }
  };
  for (const rootId of rootIds) walk(rootId, null);
  return Object.freeze(ghosts);
}

async function materializeRevision(input: {
  readonly revision: CandidateRevisionV1;
  readonly placement: DraftSlotPlacementV1;
  readonly sourcePage: Pick<WorkspacePage, 'sceneGraph'>;
  readonly fonts: DraftFontSourceV1;
}): Promise<MaterializedRevision> {
  const prepared = await prepareDraftCandidate({
    page: input.sourcePage,
    candidate: input.revision,
    placement: input.placement,
    fonts: input.fonts,
  });
  const hydrated = await createWorkspaceFromNativeSnapshot(
    prepared.resources.snapshot,
    prepared.resources.resources,
  );
  let encoded: ReturnType<typeof encodeNativeSceneSnapshot>;
  let rootIds: readonly string[];
  let bounds: Bounds;
  try {
    const applied = await applyCandidateOperations({
      workspace: hydrated.workspace,
      page: hydrated.page,
      operations: prepared.operations,
      resources: prepared.resources,
      authority: { mode: 'candidate-create' },
    });
    if (!applied.ok) {
      throw new Error(
        applied.diagnostics[0]?.message ??
          'The draft revision could not be materialized',
      );
    }
    const measured = getUnionWorldBounds(
      hydrated.page.sceneGraph,
      applied.rootIds,
    );
    if (measured === null) {
      throw new Error('The draft revision has no measurable root bounds');
    }
    rootIds = Object.freeze([...applied.rootIds]);
    bounds = Object.freeze({ ...measured });
    encoded = encodeNativeSceneSnapshot(hydrated.page.sceneGraph, rootIds);
  } finally {
    await hydrated.dispose();
  }

  const detached = decodeNativeSceneSnapshot(encoded);
  try {
    return Object.freeze({
      bounds,
      rootIds,
      ghosts: copyProjection(detached, rootIds),
    });
  } finally {
    detached.destroy();
  }
}

/**
 * Project full candidate revisions through one owner-scoped LocalScene batch.
 *
 * Materialization happens in a disposable workspace first. The live overlay is touched only after
 * the complete candidate has applied, encoded, decoded, and measured successfully, so a refusal
 * leaves the previous owner batch intact.
 */
export function createLocalSceneDraftProjection(
  dependencies: LocalSceneDraftProjectionDependenciesV1,
): DraftProjectionV1 {
  const owner: OverlayOwner = Symbol('frontier-draft-revision');
  let request = 0;
  let owned: OwnedLocalScene | null = null;
  let ownedScene: LocalSceneView | null = null;
  let projectedIds: readonly string[] = [];

  return {
    show: async ({ revision, placement }) => {
      const currentRequest = ++request;
      const target = dependencies.getTarget();
      if (target === null) {
        throw new Error('The draft projection target is not available');
      }
      const { localScene: scene, sourcePage } = target;
      let sceneRebound = false;
      const unsubscribe = scene.subscribe((change) => {
        if (change.kind === 'rebind') sceneRebound = true;
      });
      let materialized: MaterializedRevision;
      try {
        materialized = await materializeRevision({
          revision,
          placement,
          sourcePage,
          fonts: dependencies.fonts,
        });
      } finally {
        unsubscribe();
      }
      if (currentRequest !== request) {
        throw new Error('The draft projection request was superseded');
      }
      const currentTarget = dependencies.getTarget();
      if (
        sceneRebound ||
        currentTarget?.localScene !== scene ||
        currentTarget.sourcePage.sceneGraph !== sourcePage.sceneGraph
      ) {
        throw new Error('The draft projection target changed');
      }

      const capability = scene.forOwner(owner);
      const stale = ownedScene === scene ? projectedIds : [];
      capability.batch(() => {
        for (const id of stale) capability.remove(id);
        for (const ghost of materialized.ghosts) {
          capability.addGhost(ghost.node, ghost.parentId, ghost.index);
        }
      });
      if (ownedScene !== null && ownedScene !== scene) owned?.clear();
      owned = capability;
      ownedScene = scene;
      projectedIds = materialized.ghosts.map(({ node }) => node.id);

      return Object.freeze({
        bounds: materialized.bounds,
        rootIds: materialized.rootIds,
      });
    },
    clear: () => {
      request += 1;
      owned?.clear();
      owned = null;
      ownedScene = null;
      projectedIds = [];
    },
  };
}
