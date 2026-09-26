import type {
  CheckpointPresentationPortV1,
  CheckpointPresentationIdentityV1,
} from './presentedCheckpoint';
import { runObservationAttempt } from '../transport/runObservationAttempt';
import { liveDesignNodeId } from '@repo/workspace';
import {
  getNodeRotatedVisualBounds,
  unionBounds,
  type Bounds,
} from '@repo/engine/geometry';
import {
  advanceCheckpointActivityTargets,
  type CheckpointActivityTargets,
} from './checkpointActivityTargets';
import {
  getCurrentDoc,
  subscribeCurrentDoc,
} from '@/features/editor/core/engine/currentDoc';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import type {
  ReplayableRunEventV1,
  RunEventFencesV1,
  RunSnapshotV1,
} from '@repo/api-contracts';
import type {
  LocalSceneView,
  OwnedLocalScene,
  OverlayOwner,
} from '@repo/engine/scene';
import {
  getCurrentLocalScene,
  subscribeCurrentLocalScene,
} from '@/features/editor/core/engine/currentLocalScene';
import type {
  CheckpointArtifactExpectationsV2,
  CheckpointArtifactPreparerV2,
  PreparedCheckpointArtifactV2,
} from './checkpointArtifact';
import type { DesignRunGatewayV2 } from '../transport/designRunGateway';
import type { DesignRunProjectionLifecycleV2 } from '../runtime/designRunDependencies';
import type { AppliedCheckpointCursorV2 } from '../transport/eventStream';
import type { DesignRunViewStateV2 } from '../runtime/designRunReducer';

/** The overlay a checkpoint is projected onto, or nothing when no canvas is live. */
export type DesignRunProjectionTargetV2 = Readonly<{
  localScene: LocalSceneView;
  documentId?: string;
  logicalPageId?: string;
  getCanonicalBounds?(rootIds: readonly string[]): Bounds | null;
}>;

export interface DesignRunProjectionTargetSourceV2 {
  getTarget(): DesignRunProjectionTargetV2 | null;
  subscribeTarget(listener: (change?: 'canonical') => void): () => void;
}

/**
 * The live canvas overlay this application is drawing.
 *
 * There is exactly one, published by engine bootstrap, and a checkpoint must be
 * projected onto that one rather than onto a second scene the runtime made for
 * itself — otherwise the preview a user approves is not the preview they saw.
 */
export function createCurrentLocalSceneProjectionTarget(): DesignRunProjectionTargetSourceV2 {
  return Object.freeze({
    getTarget: () => {
      const localScene = getCurrentLocalScene();
      const doc = getCurrentDoc(),
        logicalPageId = useActivePageStore.getState().activePageId,
        graph = useSceneStore.getState().graph;
      if (
        !localScene ||
        !doc ||
        !logicalPageId ||
        !graph ||
        doc.getPage(logicalPageId)?.sceneGraph !== graph ||
        !localScene.isBasedOn(graph)
      )
        return null;
      return Object.freeze({
        localScene,
        documentId: doc.id,
        logicalPageId,
        getCanonicalBounds: (rootIds: readonly string[]) => {
          if (!rootIds.every((id) => graph.getNode(id))) return null;
          return unionBounds(
            rootIds
              .map((id) => getNodeRotatedVisualBounds(graph, id))
              .filter((value): value is Bounds => value !== null),
          );
        },
      });
    },
    subscribeTarget: (listener: (change?: 'canonical') => void) => {
      let offScene: (() => void) | undefined;
      let offGraph: (() => void) | undefined;
      const observeScene = (): void => {
        offScene?.();
        offGraph?.();
        offGraph = useSceneStore
          .getState()
          .graph?.subscribeAll(() => listener('canonical'));
        offScene = getCurrentLocalScene()?.subscribe((change) => {
          // The renderer binds the new graph on a later frame than the page
          // stores. That rebind is when a previously unavailable target is ready.
          // Ghost changes must not trigger projection again recursively.
          if (change.kind === 'rebind') listener();
        });
      };
      observeScene();
      const off = [
        subscribeCurrentLocalScene(() => {
          observeScene();
          listener();
        }),
        subscribeCurrentDoc(listener),
        useActivePageStore.subscribe(() => listener()),
        useSceneStore.subscribe(() => {
          observeScene();
          listener();
        }),
      ];
      return () => {
        offScene?.();
        offGraph?.();
        off.forEach((fn) => fn());
      };
    },
  });
}

/** Scope retained delivery to its document even while another canvas is live. */
export function createDocumentCheckpointProjectionTarget(
  source: DesignRunProjectionTargetSourceV2,
  documentId: string,
): DesignRunProjectionTargetSourceV2 {
  return Object.freeze({
    getTarget: () => {
      const target = source.getTarget();
      return target?.documentId === documentId ? target : null;
    },
    subscribeTarget: (listener: (change?: 'canonical') => void) =>
      source.subscribeTarget(listener),
  });
}

export type CheckpointPublicationV2 = Readonly<{
  liveApplication?: import('@repo/api-contracts').LiveCheckpointApplicationV1;
  runId: string;
  sequence: number;
  checkpointId: string;
  checkpointHash: string;
  candidateId: string;
  candidateHash: string;
  artifactId: string;
  branchId: string;
  fences: RunEventFencesV1;
  /**
   * Published by the recovery snapshot's active checkpoint and absent from the
   * durable event, which is why both are optional here. The manifest carries
   * them on every path; where the snapshot states them too, the artifact
   * preparer holds the two to each other.
   */
  placementHash?: string;
  rendererCapabilityId?: string;
}>;

export type LastGoodCheckpointV2 = CheckpointPublicationV2 &
  Readonly<{
    artifactHash: string;
    stale: boolean;
  }>;

export type BlockedCheckpointV2 = CheckpointPublicationV2 &
  Readonly<{
    attempt: number;
    errorCode: string;
  }>;

export type CheckpointProjectionSnapshotV2 = Readonly<{
  lastGoodCheckpoint: LastGoodCheckpointV2 | null;
  blockedCheckpoint: BlockedCheckpointV2 | null;
  viewProjected: boolean;
  presentationProof?: CheckpointPresentationIdentityV1 | null;
  presentationError?: string | null;
  bounds: Bounds | null;
  regionBounds?: Readonly<Record<string, Bounds>>;
  activityTargets?: CheckpointActivityTargets;
  observationTargets?: Readonly<
    Record<string, Readonly<{ nodeId: string; bounds: Bounds }>>
  >;
}>;

export type CheckpointProjectionErrorCode =
  | 'ABORTED'
  | 'TARGET_UNAVAILABLE'
  | 'PROJECTION_FAILED'
  | 'UNVERIFIABLE_CHECKPOINT_IDENTITY'
  | 'CHECKPOINT_CURSOR_MISMATCH';

export class CheckpointProjectionError extends Error {
  readonly code: CheckpointProjectionErrorCode;
  readonly cause: unknown;

  constructor(code: CheckpointProjectionErrorCode, cause?: unknown) {
    super(code);
    this.name = 'CheckpointProjectionError';
    this.code = code;
    this.cause = cause;
  }
}

export type CheckpointProjectionResultV2 =
  | Readonly<{
      kind: 'APPLIED';
      checkpointId: string;
      checkpointHash: string;
      sequence: number;
    }>
  | Readonly<{
      kind: 'SUPERSEDED';
      checkpointId: string;
      checkpointHash: string;
      sequence: number;
    }>;

export interface DesignRunCheckpointProjectionV2 extends DesignRunProjectionLifecycleV2 {
  publishCheckpoint(
    checkpoint: CheckpointPublicationV2,
    signal: AbortSignal,
  ): Promise<CheckpointProjectionResultV2>;
  getSnapshot(): CheckpointProjectionSnapshotV2;
  subscribe(listener: () => void): () => void;
  currentCheckpointId(): string | null;
  markLastGoodStale(): void;
  clearAfterCanonicalHandoff(
    input: Readonly<{
      runId: string;
      checkpointId: string;
      checkpointHash: string;
    }>,
  ): boolean;
  dispose(): void;
}

export type CheckpointProjectionRetryV2 = Readonly<{
  maxAttempts: number;
  delayMs(attempt: number): number;
  sleep(delayMs: number, signal: AbortSignal): Promise<void>;
}>;

const defaultRetry: CheckpointProjectionRetryV2 = Object.freeze({
  maxAttempts: 3,
  delayMs: (attempt) => Math.min(2_000, 100 * 2 ** (attempt - 1)),
  sleep: (delayMs, signal) =>
    new Promise<void>((resolve, reject) => {
      if (signal.aborted) {
        reject(new DOMException('Checkpoint retry aborted', 'AbortError'));
        return;
      }
      const timeout = setTimeout(done, delayMs);
      function done(): void {
        signal.removeEventListener('abort', aborted);
        resolve();
      }
      function aborted(): void {
        clearTimeout(timeout);
        signal.removeEventListener('abort', aborted);
        reject(new DOMException('Checkpoint retry aborted', 'AbortError'));
      }
      signal.addEventListener('abort', aborted, { once: true });
    }),
});

function clonePublication(
  checkpoint: CheckpointPublicationV2,
): CheckpointPublicationV2 {
  return Object.freeze({
    ...checkpoint,
    fences: Object.freeze({ ...checkpoint.fences }),
  });
}

function safeCleanup(cleanup: () => void): void {
  try {
    cleanup();
  } catch {
    // Cleanup is best-effort and cannot invalidate a newer installed owner.
  }
}

function errorCode(error: unknown): string {
  if (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    typeof error.code === 'string'
  ) {
    return error.code;
  }
  return 'PROJECTION_FAILED';
}

function isAbort(error: unknown, signal: AbortSignal): boolean {
  return (
    signal.aborted ||
    (error instanceof DOMException && error.name === 'AbortError')
  );
}

function validateRetry(retry: CheckpointProjectionRetryV2): void {
  if (!Number.isSafeInteger(retry.maxAttempts) || retry.maxAttempts < 1) {
    throw new Error('CHECKPOINT_RETRY_POLICY_INVALID');
  }
}

type InstalledOwner = Readonly<{
  scene: LocalSceneView;
  owner: OverlayOwner;
  capability: OwnedLocalScene;
}>;

type RetainedCheckpoint = Readonly<{
  cursor: LastGoodCheckpointV2;
  prepared: PreparedCheckpointArtifactV2;
  activityTargets: CheckpointActivityTargets;
}>;

export function createCheckpointProjection(
  input: Readonly<{
    gateway: Pick<DesignRunGatewayV2, 'readCheckpoint'>;
    artifactPreparer: CheckpointArtifactPreparerV2;
    getTarget: () => DesignRunProjectionTargetV2 | null;
    subscribeTarget: (listener: (change?: 'canonical') => void) => () => void;
    retry?: CheckpointProjectionRetryV2;
    presentation?: CheckpointPresentationPortV1;
    /** Tests/adapters with an already-acquired canvas may opt in explicitly. */
    initialViewActive?: boolean;
    /** Native requires the server checkpoint to identify the actual target page. */
    requirePageIdentity?: boolean;
  }>,
): DesignRunCheckpointProjectionV2 {
  const retry = input.retry ?? defaultRetry;
  validateRetry(retry);
  const listeners = new Set<() => void>();
  let generation = 0;
  let completedGeneration = 0;
  let invalidatedThroughGeneration = -1;
  let installed: InstalledOwner | null = null;
  let lastGood: RetainedCheckpoint | null = null;
  let blocked: BlockedCheckpointV2 | null = null;
  let blockedGeneration = 0;
  let disposed = false;
  let viewActive = input.initialViewActive ?? false;
  let presentationProof: CheckpointPresentationIdentityV1 | null = null;
  let presentationAttempt: AbortController | null = null;
  let presentationQueued = false;
  let presentationError: string | null = null;
  let overlayGeneration = 0;
  const invalidatePresentation = () => {
    presentationAttempt?.abort();
    presentationAttempt = null;
    presentationProof = null;
    presentationError = null;
    overlayGeneration += 1;
  };
  const observePresentation = () => {
    invalidatePresentation();
    if (presentationQueued || disposed) return;
    presentationQueued = true;
    queueMicrotask(() => {
      presentationQueued = false;
      const target = input.getTarget(),
        retained = lastGood,
        owner = installed;
      if (
        !input.presentation ||
        !viewActive ||
        !target?.documentId ||
        !target.logicalPageId ||
        !retained ||
        (!owner && !retained.cursor.liveApplication) ||
        retained.cursor.stale
      )
        return;
      const expected = {
        runId: retained.cursor.runId,
        checkpointHash: retained.cursor.checkpointHash,
        documentId: target.documentId,
        logicalPageId: target.logicalPageId,
        overlayGeneration,
      };
      const attempt = new AbortController();
      presentationAttempt = attempt;
      const current = () =>
        !disposed &&
        viewActive &&
        !attempt.signal.aborted &&
        presentationAttempt === attempt &&
        retained === lastGood &&
        owner === installed &&
        input.getTarget()?.localScene === target.localScene;
      const capture = async () => {
        for (let index = 0; index < 3 && current(); index += 1) {
          try {
            const proof = await runObservationAttempt({
              parent: attempt.signal,
              timeoutMs: 10000,
              phase: 'PRESENTATION',
              operation: (signal) =>
                input.presentation!.awaitPresented(expected, signal),
            });
            if (!current()) return;
            if (
              proof?.runId === expected.runId &&
              proof.checkpointHash === expected.checkpointHash &&
              proof.documentId === expected.documentId &&
              proof.logicalPageId === expected.logicalPageId &&
              proof.overlayGeneration === expected.overlayGeneration
            ) {
              presentationProof = proof;
              notify();
              return;
            }
          } catch {
            if (!current()) return;
          }
          if (index < 2) await defaultRetry.sleep(250, attempt.signal);
        }
        if (current()) {
          presentationError = 'PRESENTATION_UNCONFIRMED';
          notify();
        }
      };
      void capture().catch(() => undefined);
    });
  };

  const snapshot = (): CheckpointProjectionSnapshotV2 => {
    const live = lastGood?.cursor.liveApplication;
    const target = input.getTarget();
    const liveBounds =
      live &&
      viewActive &&
      target?.documentId === live.documentId &&
      target.logicalPageId === live.logicalPageId
        ? (target.getCanonicalBounds?.(live.rootIds) ?? null)
        : null;
    const liveRegions: Record<string, Bounds> = {};
    const liveTargets: Record<string, CheckpointActivityTargets[string]> = {};
    if (liveBounds && live && target?.getCanonicalBounds && lastGood) {
      for (const sourceId of Object.keys(
        lastGood.prepared.regionBounds ?? {},
      )) {
        const bounds = target.getCanonicalBounds([
          liveDesignNodeId(live.runId, live.branchId, sourceId),
        ]);
        if (bounds) liveRegions[sourceId] = bounds;
      }
      for (const [sourceId, activity] of Object.entries(
        lastGood.activityTargets,
      )) {
        const nodeId = liveDesignNodeId(
          live.runId,
          live.branchId,
          activity.nodeId,
        );
        const bounds = target.getCanonicalBounds([nodeId]);
        if (bounds) liveTargets[sourceId] = { ...activity, nodeId, bounds };
      }
    }
    const observationTargets: Record<
      string,
      { nodeId: string; bounds: Bounds }
    > = {};
    if (lastGood && viewActive && (live ? liveBounds : installed)) {
      for (const [sourceId, bounds] of Object.entries(
        lastGood.prepared.regionBounds ?? {},
      )) {
        const nodeId = live
          ? liveDesignNodeId(live.runId, live.branchId, sourceId)
          : sourceId;
        const actual = live ? target?.getCanonicalBounds?.([nodeId]) : bounds;
        if (actual) observationTargets[sourceId] = { nodeId, bounds: actual };
      }
    }
    return Object.freeze({
      observationTargets,
      lastGoodCheckpoint: lastGood?.cursor ?? null,
      presentationProof,
      presentationError,
      blockedCheckpoint: blocked,
      viewProjected: live ? liveBounds !== null : installed !== null,
      bounds: live
        ? liveBounds
        : installed !== null
          ? (lastGood?.prepared.bounds ?? null)
          : null,
      regionBounds: liveBounds
        ? liveRegions
        : !live && installed !== null
          ? lastGood?.prepared.regionBounds
          : undefined,
      activityTargets: liveBounds
        ? liveTargets
        : !live && installed !== null
          ? lastGood?.activityTargets
          : undefined,
    });
  };

  const notify = (): void => {
    for (const listener of [...listeners]) listener();
  };

  const clearInstalled = (): void => {
    invalidatePresentation();
    const current = installed;
    installed = null;
    if (current !== null) safeCleanup(() => current.capability.clear());
  };

  const isSuperseded = (requestGeneration: number): boolean =>
    requestGeneration <= invalidatedThroughGeneration ||
    requestGeneration < completedGeneration;

  const installPrepared = (
    prepared: PreparedCheckpointArtifactV2,
    requestGeneration: number,
    liveApplication?: CheckpointPublicationV2['liveApplication'],
  ): void => {
    if (liveApplication) {
      clearInstalled();
      return;
    }
    const target = input.getTarget();
    // Preparing/retaining delivery is independent of whether its canvas is open.
    if (target === null) return;
    if (
      input.requirePageIdentity &&
      (!prepared.manifest.logicalPageId ||
        target.logicalPageId !== prepared.manifest.logicalPageId)
    )
      return;
    const owner: OverlayOwner = Symbol(
      `design-agent-checkpoint:${prepared.manifest.checkpointId}`,
    );
    const capability = target.localScene.forOwner(owner);
    try {
      capability.batch(() => {
        for (const ghost of prepared.ghosts) {
          capability.addGhost(ghost.node, ghost.parentId, ghost.index);
        }
      });
      if (
        isSuperseded(requestGeneration) ||
        input.getTarget()?.localScene !== target.localScene
      ) {
        throw new CheckpointProjectionError('PROJECTION_FAILED');
      }
    } catch (error) {
      safeCleanup(() => capability.clear());
      throw error;
    }

    const previousInstalled = installed;
    installed = Object.freeze({
      scene: target.localScene,
      owner,
      capability,
    });
    if (previousInstalled !== null) {
      safeCleanup(() => previousInstalled.capability.clear());
    }
  };

  const unsubscribePresentation = input.presentation?.subscribeInvalidation(
    () => {
      observePresentation();
      notify();
    },
  );
  const unsubscribeTarget = input.subscribeTarget((change) => {
    if (change === 'canonical' && !lastGood?.cursor.liveApplication) return;
    clearInstalled();
    if (viewActive && lastGood !== null)
      installPrepared(
        lastGood.prepared,
        generation,
        lastGood.cursor.liveApplication,
      );
    observePresentation();
    notify();
  });

  const publishCheckpoint = async (
    checkpoint: CheckpointPublicationV2,
    signal: AbortSignal,
    source: 'event' | 'snapshot' = 'event',
  ): Promise<CheckpointProjectionResultV2> => {
    if (disposed) throw new CheckpointProjectionError('PROJECTION_FAILED');
    if (signal.aborted) throw new CheckpointProjectionError('ABORTED');
    const live = checkpoint.liveApplication;
    if (
      live &&
      (live.runId !== checkpoint.runId ||
        live.branchId !== checkpoint.branchId ||
        live.checkpointId !== checkpoint.checkpointId ||
        live.checkpointHash !== checkpoint.checkpointHash)
    )
      throw new CheckpointProjectionError('UNVERIFIABLE_CHECKPOINT_IDENTITY');
    const immutable = clonePublication(checkpoint);
    const requestGeneration = ++generation;
    const expectations: CheckpointArtifactExpectationsV2 = Object.freeze({
      runId: immutable.runId,
      checkpointId: immutable.checkpointId,
      checkpointHash: immutable.checkpointHash,
      candidateId: immutable.candidateId,
      candidateHash: immutable.candidateHash,
      artifactId: immutable.artifactId,
      branchId: immutable.branchId,
      fences: source === 'event' ? immutable.fences : null,
      ...(immutable.placementHash === undefined
        ? {}
        : { placementHash: immutable.placementHash }),
      ...(immutable.rendererCapabilityId === undefined
        ? {}
        : { rendererCapabilityId: immutable.rendererCapabilityId }),
    });

    blocked = Object.freeze({
      ...immutable,
      attempt: 0,
      errorCode: 'PENDING',
    });
    blockedGeneration = requestGeneration;
    notify();

    for (let attempt = 1; attempt <= retry.maxAttempts; attempt += 1) {
      let prepared: PreparedCheckpointArtifactV2 | null = null;
      try {
        const artifact = await runObservationAttempt({
          parent: signal,
          timeoutMs: 15000,
          phase: 'RESOURCE_FETCH',
          operation: (attemptSignal) =>
            input.gateway.readCheckpoint(
              {
                schemaVersion: 1,
                runId: immutable.runId,
                checkpointId: immutable.checkpointId,
                checkpointHash: immutable.checkpointHash,
              },
              attemptSignal,
            ),
        });
        signal.throwIfAborted();
        prepared = await runObservationAttempt({
          parent: signal,
          timeoutMs: 10000,
          operation: async (attemptSignal) => {
            const result = await input.artifactPreparer.prepare(
              artifact,
              expectations,
              attemptSignal,
            );
            if (attemptSignal.aborted || disposed) {
              safeCleanup(() => result.dispose());
              attemptSignal.throwIfAborted();
              throw new CheckpointProjectionError('ABORTED');
            }
            return result;
          },
        });
        signal.throwIfAborted();
        if (disposed) throw new CheckpointProjectionError('ABORTED');
        if (isSuperseded(requestGeneration)) {
          prepared.dispose();
          return Object.freeze({
            kind: 'SUPERSEDED',
            checkpointId: immutable.checkpointId,
            checkpointHash: immutable.checkpointHash,
            sequence: immutable.sequence,
          });
        }

        if (viewActive)
          installPrepared(
            prepared,
            requestGeneration,
            immutable.liveApplication,
          );
        const previousRetained = lastGood;
        const cursor: LastGoodCheckpointV2 = Object.freeze({
          ...immutable,
          artifactHash: prepared.manifest.artifactHash,
          stale: false,
        });
        const activityTargets = advanceCheckpointActivityTargets(
          previousRetained === null
            ? null
            : {
                runId: previousRetained.cursor.runId,
                sequence: previousRetained.cursor.sequence,
                nodes: previousRetained.prepared.activityNodes,
                targets: previousRetained.activityTargets,
              },
          {
            runId: cursor.runId,
            sequence: cursor.sequence,
            nodes: prepared.activityNodes,
          },
        );
        lastGood = Object.freeze({ cursor, prepared, activityTargets });
        completedGeneration = Math.max(completedGeneration, requestGeneration);
        prepared = null;
        if (blockedGeneration <= requestGeneration) {
          blocked = null;
          blockedGeneration = 0;
        }
        if (
          previousRetained !== null &&
          previousRetained.prepared !== lastGood.prepared
        ) {
          safeCleanup(() => previousRetained.prepared.dispose());
        }
        observePresentation();
        notify();
        return Object.freeze({
          kind: 'APPLIED',
          checkpointId: immutable.checkpointId,
          checkpointHash: immutable.checkpointHash,
          sequence: immutable.sequence,
        });
      } catch (error) {
        if (prepared !== null) safeCleanup(() => prepared?.dispose());
        if (isSuperseded(requestGeneration)) {
          return Object.freeze({
            kind: 'SUPERSEDED',
            checkpointId: immutable.checkpointId,
            checkpointHash: immutable.checkpointHash,
            sequence: immutable.sequence,
          });
        }
        if (isAbort(error, signal)) {
          if (requestGeneration >= blockedGeneration) {
            blocked = Object.freeze({
              ...immutable,
              attempt,
              errorCode: 'ABORTED',
            });
            blockedGeneration = requestGeneration;
            notify();
          }
          throw new CheckpointProjectionError('ABORTED', error);
        }
        if (requestGeneration >= blockedGeneration) {
          blocked = Object.freeze({
            ...immutable,
            attempt,
            errorCode: errorCode(error),
          });
          blockedGeneration = requestGeneration;
          notify();
        }
        if (attempt < retry.maxAttempts) {
          try {
            await retry.sleep(retry.delayMs(attempt), signal);
            continue;
          } catch (sleepError) {
            throw new CheckpointProjectionError('ABORTED', sleepError);
          }
        }
        throw new CheckpointProjectionError('PROJECTION_FAILED', error);
      }
    }
    throw new CheckpointProjectionError('PROJECTION_FAILED');
  };

  const reprojectLastGood = async (
    checkpoint: AppliedCheckpointCursorV2 | null,
    signal: AbortSignal,
  ): Promise<void> => {
    if (signal.aborted) throw new CheckpointProjectionError('ABORTED');
    viewActive = true;
    const retained = lastGood;
    if (retained === null) return;
    if (
      checkpoint !== null &&
      (checkpoint.checkpointId !== retained.cursor.checkpointId ||
        checkpoint.checkpointHash !== retained.cursor.checkpointHash ||
        checkpoint.sequence !== retained.cursor.sequence)
    ) {
      throw new CheckpointProjectionError('CHECKPOINT_CURSOR_MISMATCH');
    }
    const requestGeneration = generation;
    installPrepared(
      retained.prepared,
      requestGeneration,
      retained.cursor.liveApplication,
    );
    observePresentation();
    notify();
  };

  const discardRejectedReview = (
    state: RunSnapshotV1 | DesignRunViewStateV2,
  ): boolean => {
    if (
      state.outcome?.code !== 'REJECTED' ||
      state.activeCheckpoint?.liveApplication ||
      state.authoritativeCommit
    )
      return false;
    // Rejection only withdraws this run's temporary review resources.
    // Canonical LIVE layers belong to document persistence.
    if (lastGood && lastGood.cursor.runId !== state.runId) return true;
    invalidatedThroughGeneration = generation;
    clearInstalled();
    const retained = lastGood;
    lastGood = null;
    blocked = null;
    blockedGeneration = 0;
    if (retained) safeCleanup(() => retained.prepared.dispose());
    notify();
    return true;
  };

  const reconcileSnapshot = async (
    runSnapshot: RunSnapshotV1,
    signal: AbortSignal,
  ): Promise<void> => {
    if (signal.aborted || discardRejectedReview(runSnapshot)) return;
    // A crystal run writes the document itself; there is no ghost to install.
    if (runSnapshot.authoring === 'crystal') return;
    const checkpoint = runSnapshot.activeCheckpoint;
    if (checkpoint === null) return;
    const sequence =
      runSnapshot.lastCheckpointSequence ?? runSnapshot.snapshotSequence;
    if (
      lastGood?.cursor.runId === runSnapshot.runId &&
      lastGood.cursor.checkpointId === checkpoint.checkpointId &&
      lastGood.cursor.checkpointHash === checkpoint.checkpointHash &&
      lastGood.cursor.sequence === sequence &&
      lastGood.cursor.candidateId === checkpoint.candidateId &&
      lastGood.cursor.candidateHash === checkpoint.candidateHash &&
      lastGood.cursor.branchId === checkpoint.branchId &&
      lastGood.cursor.artifactId === checkpoint.artifactId
    ) {
      if ((installed === null || presentationError !== null) && viewActive) {
        await reprojectLastGood(
          {
            checkpointId: checkpoint.checkpointId,
            checkpointHash: checkpoint.checkpointHash,
            sequence,
          },
          signal,
        );
      }
      return;
    }
    await publishCheckpoint(
      {
        runId: runSnapshot.runId,
        liveApplication: checkpoint.liveApplication,
        sequence,
        checkpointId: checkpoint.checkpointId,
        checkpointHash: checkpoint.checkpointHash,
        candidateId: checkpoint.candidateId,
        candidateHash: checkpoint.candidateHash,
        artifactId: checkpoint.artifactId,
        branchId: checkpoint.branchId,
        fences: runSnapshot.fences,
        placementHash: checkpoint.placementHash,
        rendererCapabilityId: checkpoint.rendererCapabilityId,
      },
      signal,
      'snapshot',
    );
  };

  return Object.freeze({
    publishCheckpoint,
    getSnapshot: snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    currentCheckpointId: () => lastGood?.cursor.checkpointId ?? null,
    applyReplayableEvent: async (
      event: ReplayableRunEventV1,
      nextState: DesignRunViewStateV2,
      signal: AbortSignal,
    ) => {
      if (signal.aborted || discardRejectedReview(nextState)) return;
      if (nextState.authoring === 'crystal') return;
      if (event.payload.kind !== 'SEMANTIC_CHECKPOINT_READY') return;
      // Snapshot reconciliation has already projected the current REVIEW view.
      // Historical delivery still earns its ACK, but cannot replace that view.
      // LIVE events retain their durable side-effect path.
      if (
        !event.payload.liveApplication &&
        nextState.activeCheckpoint !== null &&
        event.sequence < nextState.activeCheckpoint.sequence
      )
        return;
      if (event.branchId === null) {
        throw new CheckpointProjectionError('UNVERIFIABLE_CHECKPOINT_IDENTITY');
      }
      await publishCheckpoint(
        {
          runId: event.runId,
          liveApplication: event.payload.liveApplication,
          sequence: event.sequence,
          checkpointId: event.payload.checkpointId,
          checkpointHash: event.payload.checkpointHash,
          candidateId: event.payload.candidateId,
          candidateHash: event.payload.candidateHash,
          artifactId: event.payload.artifactId,
          branchId: event.branchId,
          fences: event.fences,
        },
        signal,
      );
    },
    reconcileSnapshot,
    reprojectLastGood,
    releaseViews() {
      viewActive = false;
      clearInstalled();
      notify();
    },
    markLastGoodStale() {
      if (lastGood === null || lastGood.cursor.stale) return;
      lastGood = Object.freeze({
        ...lastGood,
        cursor: Object.freeze({ ...lastGood.cursor, stale: true }),
      });
      notify();
    },
    clearAfterCanonicalHandoff(
      expected: Readonly<{
        runId: string;
        checkpointId: string;
        checkpointHash: string;
      }>,
    ) {
      const retained = lastGood;
      if (
        retained === null ||
        retained.cursor.runId !== expected.runId ||
        retained.cursor.checkpointId !== expected.checkpointId ||
        retained.cursor.checkpointHash !== expected.checkpointHash
      ) {
        return false;
      }
      invalidatedThroughGeneration = generation;
      clearInstalled();
      lastGood = null;
      blocked = null;
      blockedGeneration = 0;
      safeCleanup(() => retained.prepared.dispose());
      notify();
      return true;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      invalidatedThroughGeneration = generation;
      viewActive = false;
      unsubscribeTarget();
      unsubscribePresentation?.();
      clearInstalled();
      const retained = lastGood;
      lastGood = null;
      blocked = null;
      blockedGeneration = 0;
      if (retained !== null) safeCleanup(() => retained.prepared.dispose());
      listeners.clear();
    },
  });
}
