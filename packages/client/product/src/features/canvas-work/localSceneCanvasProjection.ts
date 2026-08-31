import { getUnionWorldBounds, type Bounds } from '@repo/engine/geometry';
import { cloneNode, type BaseNode } from '@repo/engine/nodes';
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
  createWorkspaceFromPreparedCandidateSnapshot,
  type WorkspaceDoc,
  type WorkspacePage,
} from '@repo/workspace';
import {
  prepareCanvasCandidate,
  type PreparedCanvasCandidate,
} from './applyCanvasCandidate';
import type {
  CandidateResourcePreparerV1,
  PreparedCandidateResourcesV1,
} from './candidateResourcePreparer';
import type { CanvasCandidateRevision } from './canvasGenerationContract';
import type {
  CanvasCandidateProjectionLease,
  CanvasCandidateProjection,
} from './canvasCandidateProjection';
import type { CanvasGenerationPlacement } from './canvasGenerationPlacement';

interface ProjectedGhost {
  readonly node: BaseNode;
  readonly parentId: string | null;
  readonly index: string | undefined;
}

interface MaterializedRevision {
  readonly bounds: Bounds;
  readonly rootIds: readonly string[];
  readonly ghosts: readonly ProjectedGhost[];
  readonly preparedResources: PreparedCandidateResourcesV1;
  readonly preparedCandidate: PreparedCanvasCandidate;
}

export interface LocalSceneCanvasProjectionDependencies {
  readonly getTarget: () => Readonly<{
    doc: WorkspaceDoc;
    localScene: LocalSceneView;
    sourcePage: WorkspacePage;
  }> | null;
  readonly subscribeTarget: (listener: () => void) => () => void;
  readonly resourcePreparer: CandidateResourcePreparerV1;
}

interface LeaseController {
  readonly lease: CanvasCandidateProjectionLease;
  retire(notify: boolean): void;
}

interface InstalledProjection {
  readonly capability: OwnedLocalScene;
  readonly scene: LocalSceneView;
  readonly doc: WorkspaceDoc;
  readonly page: WorkspacePage;
  readonly projectedIds: readonly string[];
  readonly lease: LeaseController;
  readonly documentRevision: string;
  unsubscribeScene: () => void;
  unsubscribeTarget: () => void;
  unsubscribeResources: () => void;
  unsubscribeDocument: () => void;
}

function safeProjectionCleanup(cleanup: () => void): void {
  try {
    cleanup();
  } catch {
    console.warn('Canvas candidate projection cleanup failed');
  }
}

async function safeProjectionCleanupAsync(
  cleanup: () => Promise<void>,
): Promise<void> {
  try {
    await cleanup();
  } catch {
    console.warn('Canvas candidate projection cleanup failed');
  }
}

function createLease(): LeaseController {
  let valid = true;
  const listeners = new Set<() => void>();
  return {
    lease: Object.freeze({
      isValid: () => valid,
      subscribeInvalidated: (listener: () => void) => {
        if (!valid) {
          listener();
          return () => {};
        }
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    }),
    retire: (notify) => {
      if (!valid) return;
      valid = false;
      const pending = notify ? [...listeners] : [];
      listeners.clear();
      if (notify) {
        for (const listener of pending) safeProjectionCleanup(listener);
      }
    },
  };
}

function copyProjection(
  graph: ReturnType<typeof decodeNativeSceneSnapshot>,
  rootIds: readonly string[],
): readonly ProjectedGhost[] {
  const ghosts: ProjectedGhost[] = [];
  const walk = (nodeId: string, parentId: string | null): void => {
    const node = graph.getNode(nodeId);
    if (node === undefined) {
      throw new Error(
        `Materialized canvas candidate is missing node "${nodeId}"`,
      );
    }
    const entry = graph
      .getChildEntries(parentId)
      .find((candidate) => candidate.id === nodeId);
    const projected = cloneNode(node, 'variant');
    ghosts.push(
      Object.freeze({
        node:
          parentId === node.parentId ? projected : { ...projected, parentId },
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
  readonly revision: CanvasCandidateRevision;
  readonly placement: CanvasGenerationPlacement;
  readonly sourcePage: Pick<WorkspacePage, 'sceneGraph'>;
  readonly resourcePreparer: CandidateResourcePreparerV1;
  readonly signal: AbortSignal;
}): Promise<MaterializedRevision> {
  const preparedResources = await input.resourcePreparer.prepare(
    input.revision.resources,
    { page: input.sourcePage, signal: input.signal },
  );
  let handedOff = false;
  try {
    const prepared = prepareCanvasCandidate({
      candidate: input.revision,
      placement: input.placement,
      preparedResources,
    });
    const hydrated = await createWorkspaceFromPreparedCandidateSnapshot(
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
            'The canvas candidate revision could not be materialized',
        );
      }
      const measured = getUnionWorldBounds(
        hydrated.page.sceneGraph,
        applied.rootIds,
      );
      if (measured === null) {
        throw new Error(
          'The canvas candidate revision has no measurable root bounds',
        );
      }
      rootIds = Object.freeze([...applied.rootIds]);
      bounds = Object.freeze({ ...measured });
      encoded = encodeNativeSceneSnapshot(hydrated.page.sceneGraph, rootIds);
    } finally {
      await safeProjectionCleanupAsync(() => hydrated.dispose());
    }

    const detached = decodeNativeSceneSnapshot(encoded);
    try {
      const ghosts = copyProjection(detached, rootIds);
      handedOff = true;
      return Object.freeze({
        bounds,
        rootIds,
        ghosts,
        preparedResources,
        preparedCandidate: prepared,
      });
    } finally {
      safeProjectionCleanup(() => detached.destroy());
    }
  } finally {
    if (!handedOff) safeProjectionCleanup(() => preparedResources.dispose());
  }
}

/**
 * Project full candidate revisions through one owner-scoped LocalScene batch.
 *
 * Materialization happens in a disposable workspace first. The live overlay is touched only after
 * the complete candidate has applied, encoded, decoded, and measured successfully, so a refusal
 * leaves the previous owner batch intact.
 */
export function createLocalSceneCanvasProjection(
  dependencies: LocalSceneCanvasProjectionDependencies,
): CanvasCandidateProjection {
  const owner: OverlayOwner = Symbol('frontier-canvas-candidate-revision');
  let request = 0;
  let installed: InstalledProjection | null = null;

  const matchesCurrentTarget = (candidate: InstalledProjection): boolean => {
    const current = dependencies.getTarget();
    return (
      current !== null &&
      current.doc === candidate.doc &&
      current.localScene === candidate.scene &&
      current.sourcePage === candidate.page &&
      current.sourcePage.sceneGraph === candidate.page.sceneGraph
    );
  };

  const retire = (
    candidate: InstalledProjection,
    options: Readonly<{ notify: boolean; clear: boolean }>,
  ): void => {
    if (installed === candidate) installed = null;
    const unsubscribeScene = candidate.unsubscribeScene;
    const unsubscribeTarget = candidate.unsubscribeTarget;
    const unsubscribeResources = candidate.unsubscribeResources;
    const unsubscribeDocument = candidate.unsubscribeDocument;
    candidate.unsubscribeScene = () => {};
    candidate.unsubscribeTarget = () => {};
    candidate.unsubscribeResources = () => {};
    candidate.unsubscribeDocument = () => {};
    candidate.lease.retire(options.notify);
    safeProjectionCleanup(unsubscribeScene);
    safeProjectionCleanup(unsubscribeTarget);
    safeProjectionCleanup(unsubscribeResources);
    safeProjectionCleanup(unsubscribeDocument);
    if (options.clear) {
      safeProjectionCleanup(() => candidate.capability.clear());
    }
  };

  const invalidateIfTargetChanged = (candidate: InstalledProjection): void => {
    if (installed !== candidate || matchesCurrentTarget(candidate)) return;
    retire(candidate, { notify: true, clear: true });
  };

  return {
    show: async ({ revision, placement, signal }) => {
      const currentRequest = ++request;
      const target = dependencies.getTarget();
      if (target === null) {
        throw new Error(
          'The canvas candidate projection target is not available',
        );
      }
      const { doc, localScene: scene, sourcePage } = target;
      const documentRevision = doc.getRevision();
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
          resourcePreparer: dependencies.resourcePreparer,
          signal,
        });
      } finally {
        safeProjectionCleanup(unsubscribe);
      }
      let handedOff = false;
      try {
        if (currentRequest !== request) {
          throw new Error(
            'The canvas candidate projection request was superseded',
          );
        }
        if (doc.getRevision() !== documentRevision) {
          throw new Error('The canvas candidate projection document changed');
        }
        const currentTarget = dependencies.getTarget();
        if (
          sceneRebound ||
          currentTarget?.doc !== doc ||
          currentTarget?.localScene !== scene ||
          currentTarget.sourcePage !== sourcePage ||
          currentTarget.sourcePage.sceneGraph !== sourcePage.sceneGraph
        ) {
          throw new Error('The canvas candidate projection target changed');
        }

        const capability = scene.forOwner(owner);
        const previous = installed;
        const stale = previous?.scene === scene ? previous.projectedIds : [];
        capability.batch(() => {
          for (const id of stale) capability.remove(id);
          for (const ghost of materialized.ghosts) {
            capability.addGhost(ghost.node, ghost.parentId, ghost.index);
          }
        });
        if (previous !== null) {
          retire(previous, {
            notify: false,
            clear: previous.scene !== scene,
          });
        }

        const lease = createLease();
        const next: InstalledProjection = {
          capability,
          scene,
          doc,
          page: sourcePage,
          projectedIds: materialized.ghosts.map(({ node }) => node.id),
          lease,
          documentRevision,
          unsubscribeScene: () => {},
          unsubscribeTarget: () => {},
          unsubscribeResources: () => {},
          unsubscribeDocument: () => {},
        };
        installed = next;
        try {
          next.unsubscribeScene = scene.subscribe((change) => {
            const resetsOverlayGeneration =
              change.kind === 'rebind' ||
              (change.kind === 'release' && change.owner === null);
            if (!resetsOverlayGeneration || installed !== next) return;
            retire(next, { notify: true, clear: true });
          });
          next.unsubscribeTarget = dependencies.subscribeTarget(() =>
            invalidateIfTargetChanged(next),
          );
          next.unsubscribeResources =
            materialized.preparedResources.subscribeInvalidated(() => {
              if (installed === next) {
                retire(next, { notify: true, clear: true });
              }
            });
          next.unsubscribeDocument = doc.subscribeRevision((revision) => {
            if (revision !== documentRevision && installed === next) {
              retire(next, { notify: true, clear: true });
            }
          });
        } catch {
          retire(next, { notify: true, clear: true });
          throw new Error(
            'The canvas candidate projection could not be observed',
          );
        }

        if (doc.getRevision() !== documentRevision) {
          retire(next, { notify: true, clear: true });
          throw new Error('The canvas candidate projection document changed');
        }
        if (installed !== next || !matchesCurrentTarget(next)) {
          retire(next, { notify: true, clear: true });
          throw new Error('The canvas candidate projection target changed');
        }

        const result = Object.freeze({
          bounds: materialized.bounds,
          rootIds: materialized.rootIds,
          target: Object.freeze({ doc, page: sourcePage }),
          lease: lease.lease,
          preparedResources: materialized.preparedResources,
          preparedCandidate: materialized.preparedCandidate,
          documentRevision,
        });
        handedOff = true;
        return result;
      } finally {
        if (!handedOff) {
          safeProjectionCleanup(() => materialized.preparedResources.dispose());
        }
      }
    },
    clear: () => {
      request += 1;
      if (installed !== null) {
        retire(installed, { notify: false, clear: true });
      }
    },
  };
}
