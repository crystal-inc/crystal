import type { BaseNode } from '@repo/engine/nodes';
import {
  CandidateResourceManifestError,
  prepareCandidateRevisionPayload,
} from '@repo/engine/serialization';
import type { Bounds } from '@repo/engine/geometry';
import type {
  LocalSceneView,
  OverlayOwner,
  OwnedLocalScene,
} from '@repo/engine/scene';
import type { WorkspaceDoc, WorkspacePage } from '@repo/workspace';
import type {
  CandidateRevisionV1,
  CandidateReadyV1,
  DraftGatewayV1,
} from './contract';
import type {
  DraftCommitTargetV1,
  DraftProjectionLeaseV1,
  DraftSectionPreviewAnchorV1,
  DraftProjectionV1,
} from './draftProjection';
import {
  CandidateResourcePreparationError,
  type CandidateResourceDeadlineSchedulerV1,
  type PreparedCandidateResourcesV1,
} from './candidateResourcePreparer';
import type { PreparedDraftCandidateV1 } from './applyDraftCandidate';
import {
  buildSlotNodes,
  draftSlotNodeIds,
  type DraftSlotPlacementV1,
  type DraftSlotSpecV1,
} from './draftSlots';
import {
  createDraftRunIngress,
  DraftRunIngressError,
  reduceDraftTimeline,
  type DraftRunIngressV1,
  type DraftRunEventV1,
  type DraftTimelineItemV1,
} from './draftRunTimeline';
import {
  createDraftWorkLane,
  type DraftWorkLaneStateV1,
  type DraftWorkLaneV1,
  type DraftWorkOutcome,
} from './draftWorkLane';
import {
  createLiveDraftMetrics,
  type LiveDraftMetricsSnapshotV1,
} from './liveDraftMetrics';

/**
 * ONE draft run: project while the model works, commit only after explicit acceptance.
 *
 * The load-bearing promise is that the committed `SceneGraph` is not written until `finish()`. Slots
 * and complete candidate revisions are projections; the engine-facing port keeps them outside the
 * persisted document, so "nothing was committed" is a property of where the drawing goes, not of a
 * rule this file remembers to follow.
 *
 * This module holds no React. The hook in `useLiveDraft.ts` is a binding over it, which is what
 * lets the run's whole state machine — including the ordering around the commit — be driven in a
 * plain unit test with no renderer and no server.
 */

export type LiveDraftCandidateV1 = Readonly<{
  kind: 'candidate';
  candidateId: string;
  rootIds: readonly string[];
  operations: unknown;
  snapshot: unknown;
  resources: unknown;
}>;

export type LiveDraftProjectedRevisionV1 = Readonly<{
  runId: string;
  candidateId: string;
  revision: number;
  revisionDigest: string;
}>;

/**
 * What the surface may say about a run.
 *
 * There is no `percent`, no stage, and no estimate: a slot states a planned goal and whether that
 * section completed, and those are the only two facts the stream actually carries.
 *
 * `committing` belongs only to `ready`, where it changes whether the Keep/Cancel controls are
 * available. Drafting can always be cancelled, so carrying `committing: false` there would describe
 * no reachable distinction.
 */
export type LiveDraftStateV1 =
  | Readonly<{ kind: 'idle' }>
  | Readonly<{
      kind: 'drafting';
      slots: readonly DraftSlotSpecV1[];
      timeline: readonly DraftTimelineItemV1[];
    }>
  | Readonly<{
      kind: 'ready';
      /** A candidate-shaped view of the exact projected revision `finish()` will persist. */
      candidate: LiveDraftCandidateV1;
      projection: LiveDraftProjectedRevisionV1;
      committing: boolean;
      timeline: readonly DraftTimelineItemV1[];
    }>
  | Readonly<{ kind: 'kept'; rootIds: readonly string[] }>
  | Readonly<{ kind: 'failed' }>;

export interface LiveDraftDependenciesV1 {
  readonly gateway: DraftGatewayV1;
  readonly projection: DraftProjectionV1;
  /**
   * The live overlay, or `null` before the engine mounts. Injected rather than read from
   * `currentLocalScene` so this run is testable without an engine; the composer wires the module
   * accessor at the mount point.
   */
  readonly getLocalScene: () => LocalSceneView | null;
  readonly getCommitTarget: () => DraftCommitTargetV1 | null;
  /**
   * Where the slot column goes. Read exactly ONCE per run and frozen on the session, because the
   * same value has to reach both the projection and the committed candidate — computed twice, the
   * design would land where the placeholders were not, and the preview would have been a lie about
   * location. `slotPlacement.ts` holds the rule the composer wires in.
   */
  readonly getSlotPlacement: () => DraftSlotPlacementV1;
  readonly applyCandidate: (input: {
    readonly doc: WorkspaceDoc;
    readonly page: WorkspacePage;
    readonly preparedCandidate: PreparedDraftCandidateV1;
    readonly expectedRevision: string;
  }) => Promise<readonly string[]>;
  readonly select: (rootIds: readonly string[]) => void;
  readonly focus: (rootIds: readonly string[]) => void;
  /**
   * Bring a world-space rectangle into view. Separate from `focus` because slots are GHOSTS: they
   * exist only on the overlay, and the product's `focusNodes` resolves its bounds through the
   * committed graph, where a ghost id finds nothing and the call silently does nothing.
   */
  readonly focusBounds: (bounds: Bounds) => void;
  readonly terminalDeadline?: Readonly<{
    timeoutMs: number;
    scheduler: CandidateResourceDeadlineSchedulerV1;
  }>;
  /** Monotonic clock and privacy-safe diagnostic sink. Both are observational only. */
  readonly now?: () => number;
  readonly observeMetrics?: (snapshot: LiveDraftMetricsSnapshotV1) => void;
}

export type LiveDraftSchedulingStateV1 = Readonly<{
  textActivity: DraftWorkLaneStateV1;
  canvas: DraftWorkLaneStateV1;
}>;

export interface LiveDraftRunV1 {
  getState(): LiveDraftStateV1;
  getSchedulingState(): LiveDraftSchedulingStateV1 | null;
  getMetrics(): LiveDraftMetricsSnapshotV1 | null;
  subscribe(listener: () => void): () => void;
  start(prompt: string, model: string): boolean;
  finish(): void;
  cancel(): void;
  /** Cancel reversible work, or wait until an in-flight commit can no longer mutate the document. */
  reset(): Promise<void>;
  dispose(): void;
}

/**
 * The overlay owner for draft slots. A symbol rather than a string because `LocalScene` keys owners
 * by identity, and a symbol cannot be collided with by another feature choosing the same name.
 */
const LIVE_DRAFT_OVERLAY_OWNER: OverlayOwner = Symbol('live-draft-slots');

export const LIVE_DRAFT_LIMITS = {
  terminalWaitMs: 30_000,
  textActivityCapacity: 64,
  canvasCapacity: 256,
} as const;

export class LiveDraftTerminalWaitError extends Error {
  readonly code = 'terminal-wait-timeout' as const;

  constructor() {
    super('Live draft terminal wait timed out');
    this.name = 'LiveDraftTerminalWaitError';
  }
}

export type LiveDraftRevisionProtocolErrorCode =
  | 'invalid-revision-lineage'
  | 'revision-identity-conflict'
  | 'revision-digest-mismatch'
  | 'terminal-revision-mismatch'
  | 'section-preview-identity-conflict';

export class LiveDraftRevisionProtocolError extends Error {
  readonly code: LiveDraftRevisionProtocolErrorCode;

  constructor(code: LiveDraftRevisionProtocolErrorCode) {
    super(`Live draft revision protocol failed: ${code}`);
    this.name = 'LiveDraftRevisionProtocolError';
    this.code = code;
  }
}

const defaultDeadlineScheduler: CandidateResourceDeadlineSchedulerV1 = {
  schedule(milliseconds, listener) {
    const timeout = setTimeout(listener, milliseconds);
    return () => clearTimeout(timeout);
  },
};

const IDLE: LiveDraftStateV1 = { kind: 'idle' };
const FAILED: LiveDraftStateV1 = { kind: 'failed' };

interface DraftInstalledProjection {
  readonly revision: CandidateRevisionV1;
  readonly placement: DraftSlotPlacementV1;
  /** True only while the installed ghost uses planned-slot presentation alignment. */
  readonly speculativeAlignment: boolean;
  readonly lease: DraftProjectionLeaseV1;
  readonly target: DraftCommitTargetV1;
  readonly preparedResources: PreparedCandidateResourcesV1;
  readonly preparedCandidate: PreparedDraftCandidateV1;
  readonly documentRevision: string;
  readonly unsubscribeInvalidation: () => void;
}

interface DraftReadyProof extends DraftInstalledProjection {
  readonly identity: Readonly<{
    runId: string;
    candidateId: string;
    revision: number;
    revisionDigest: string;
  }>;
}

type DraftProjectionFailureIdentity = Readonly<{
  runId: string;
  candidateId: string;
  revision: number;
  revisionDigest: string;
}>;

interface Session {
  readonly controller: AbortController;
  readonly ingress: DraftRunIngressV1;
  runId: string | null;
  candidateId: string | null;
  latestReceivedRevision: CandidateRevisionV1 | null;
  lastProjectionFailure: DraftProjectionFailureIdentity | null;
  installedProjection: DraftInstalledProjection | null;
  readyProof: DraftReadyProof | null;
  cancelTerminalDeadline: (() => void) | null;
  /**
   * Set once the candidate has started landing in the document. A cancel after that point is
   * refused rather than honoured: the write is already under way and cannot be un-asked for, so
   * accepting the cancel would leave the surface saying `idle` about a document that changed.
   */
  committing: boolean;
  placement: DraftSlotPlacementV1 | null;
  plannedSectionAnchors: ReadonlyMap<
    string,
    Readonly<{ ordinal: number; x: number; y: number }>
  >;
  materializedSectionIds: ReadonlySet<string>;
  timeline: readonly DraftTimelineItemV1[];
  readonly textActivityLane: DraftWorkLaneV1<PresentationWork>;
  readonly canvasLane: DraftWorkLaneV1<CanvasWork>;
  readonly metrics: ReturnType<typeof createLiveDraftMetrics>;
}

type PresentationWork = Readonly<{
  session: Session;
  event: DraftRunEventV1;
  slots: readonly DraftSlotSpecV1[];
}>;

type CanvasWork = Readonly<{
  session: Session;
  event: CandidateRevisionV1;
  slots: readonly DraftSlotSpecV1[];
  planReceived: boolean;
}>;

/** The union of the projected slot frames, which are the only top-level nodes `buildSlotNodes` emits. */
function slotColumnBounds(nodes: readonly BaseNode[]): Bounds | null {
  const boxes = nodes
    .filter((node) => node.parentId === null)
    .map((node) => node.components.transform);
  if (boxes.length === 0) return null;
  const left = Math.min(...boxes.map((box) => box.x));
  const top = Math.min(...boxes.map((box) => box.y));
  return {
    x: left,
    y: top,
    width: Math.max(...boxes.map((box) => box.x + box.width)) - left,
    height: Math.max(...boxes.map((box) => box.y + box.height)) - top,
  };
}

export function createLiveDraftRun(
  dependencies: LiveDraftDependenciesV1,
): LiveDraftRunV1 {
  const now = dependencies.now ?? (() => performance.now());
  const terminalDeadline = dependencies.terminalDeadline ?? {
    timeoutMs: LIVE_DRAFT_LIMITS.terminalWaitMs,
    scheduler: defaultDeadlineScheduler,
  };
  if (
    !Number.isSafeInteger(terminalDeadline.timeoutMs) ||
    terminalDeadline.timeoutMs <= 0
  ) {
    throw new Error('Live draft terminal timeout must be positive');
  }
  let state: LiveDraftStateV1 = IDLE;
  const listeners = new Set<() => void>();
  const settlementWaiters = new Map<Session, Set<() => void>>();
  let active: Session | null = null;
  let lastScheduling: LiveDraftSchedulingStateV1 | null = null;
  let lastMetrics: LiveDraftMetricsSnapshotV1 | null = null;

  let owned: OwnedLocalScene | null = null;
  let ownedScene: LocalSceneView | null = null;
  let projectedIds: readonly string[] = [];

  const setState = (next: LiveDraftStateV1): void => {
    state = next;
    for (const listener of [...listeners]) listener();
  };

  const settleSession = (session: Session): void => {
    const waiters = settlementWaiters.get(session);
    if (!waiters) return;
    settlementWaiters.delete(session);
    for (const resolve of waiters) resolve();
  };

  const waitForSessionSettlement = (session: Session): Promise<void> => {
    if (active !== session) return Promise.resolve();
    return new Promise((resolve) => {
      const waiters = settlementWaiters.get(session) ?? new Set<() => void>();
      waiters.add(resolve);
      settlementWaiters.set(session, waiters);
    });
  };

  const schedulingFor = (session: Session): LiveDraftSchedulingStateV1 =>
    Object.freeze({
      textActivity: session.textActivityLane.inspect(),
      canvas: session.canvasLane.inspect(),
    });

  const retainDiagnostics = (session: Session): void => {
    lastScheduling = schedulingFor(session);
    lastMetrics = session.metrics.snapshot();
  };

  const closeWork = (session: Session): void => {
    session.textActivityLane.close();
    session.canvasLane.close();
    retainDiagnostics(session);
  };

  const publishDrafting = (
    session: Session,
    slots: readonly DraftSlotSpecV1[],
  ): void => {
    setState(
      Object.freeze({
        kind: 'drafting' as const,
        slots,
        timeline: session.timeline,
      }),
    );
  };

  const projectedRevisionFor = (
    revision: CandidateRevisionV1,
  ): LiveDraftProjectedRevisionV1 =>
    Object.freeze({
      runId: revision.runId,
      candidateId: revision.candidateId,
      revision: revision.revision,
      revisionDigest: revision.revisionDigest,
    });

  const candidateFromRevision = (
    revision: CandidateRevisionV1,
  ): LiveDraftCandidateV1 =>
    Object.freeze({
      kind: 'candidate' as const,
      candidateId: revision.candidateId,
      rootIds: revision.rootIds,
      operations: revision.operations,
      snapshot: revision.snapshot,
      resources: revision.resources,
    });

  const currentTargetMatches = (target: DraftCommitTargetV1): boolean => {
    try {
      const current = dependencies.getCommitTarget();
      return (
        current !== null &&
        current.doc === target.doc &&
        current.page === target.page &&
        current.page.sceneGraph === target.page.sceneGraph
      );
    } catch {
      return false;
    }
  };

  const hasProjectionAuthority = (
    projection: DraftInstalledProjection,
  ): boolean => {
    return (
      projection.lease.isValid() &&
      currentTargetMatches(projection.target) &&
      projection.target.doc.getRevision() === projection.documentRevision
    );
  };

  const publishReady = (session: Session): void => {
    const proof = session.readyProof;
    if (proof === null || !hasProjectionAuthority(proof)) return;
    setState(
      Object.freeze({
        kind: 'ready' as const,
        candidate: candidateFromRevision(proof.revision),
        projection: projectedRevisionFor(proof.revision),
        committing: session.committing,
        timeline: session.timeline,
      }),
    );
  };

  const clearSlots = (): void => {
    const capability = owned;
    owned = null;
    ownedScene = null;
    projectedIds = [];
    capability?.clear();
  };

  const safeCleanup = (cleanup: () => void): void => {
    try {
      cleanup();
    } catch {
      console.warn('Live draft cleanup failed');
    }
  };

  const clearTerminalDeadline = (session: Session): void => {
    const cancel = session.cancelTerminalDeadline;
    session.cancelTerminalDeadline = null;
    if (cancel !== null) safeCleanup(cancel);
  };

  const clearProjection = (
    session: Session,
    options: Readonly<{ disposeResources: boolean }> = {
      disposeResources: true,
    },
  ): void => {
    clearTerminalDeadline(session);
    const projection = session.installedProjection;
    session.installedProjection = null;
    session.readyProof = null;
    if (projection !== null) {
      safeCleanup(projection.unsubscribeInvalidation);
      if (options.disposeResources) {
        safeCleanup(() => projection.preparedResources.dispose());
      }
    }
    safeCleanup(clearSlots);
    safeCleanup(() => dependencies.projection.clear());
  };

  const placementFor = (session: Session): DraftSlotPlacementV1 =>
    (session.placement ??= Object.freeze({
      ...dependencies.getSlotPlacement(),
    }));

  const project = (
    session: Session,
    slots: readonly DraftSlotSpecV1[],
  ): readonly BaseNode[] => {
    // Slot geometry is also the planned-anchor registry for section previews. Build it even before
    // the LocalScene mounts so an early plan stays valid and later revisions retain their ordinals.
    const nodes = buildSlotNodes(slots, placementFor(session));
    const scene = dependencies.getLocalScene();
    if (scene === null) return nodes;
    // A different overlay instance means the old one still holds this projection; release it there
    // before building a new one.
    if (ownedScene !== null && ownedScene !== scene) clearSlots();
    // Re-acquired unconditionally, and NOT guarded by an instance comparison. `LocalScene.rebind`
    // clears every owner token on the SAME instance — which is what a page switch does, through
    // `RenderCoreGraphBinding.ensureGraph` — so an identity check is false in exactly the case the
    // guard would exist for, and the held capability's `assertActive` would throw. `forOwner` reuses
    // a live token and mints a fresh one after a release, so calling it every time is idempotent.
    const capability = scene.forOwner(LIVE_DRAFT_OVERLAY_OWNER);
    owned = capability;
    ownedScene = scene;
    const hiddenNodeIds = new Set(
      [...session.materializedSectionIds].flatMap((sectionId) => {
        const { frameId, labelId } = draftSlotNodeIds(sectionId);
        return [frameId, labelId];
      }),
    );
    const visibleNodes = nodes.filter((node) => !hiddenNodeIds.has(node.id));
    const stale = projectedIds;
    capability.batch(() => {
      for (const id of stale) capability.remove(id);
      for (const node of visibleNodes) capability.addGhost(node, node.parentId);
    });
    projectedIds = visibleNodes.map((node) => node.id);
    return nodes;
  };

  const recordPlannedSectionAnchors = (
    session: Session,
    slots: readonly DraftSlotSpecV1[],
    nodes: readonly BaseNode[],
  ): void => {
    session.plannedSectionAnchors = new Map(
      slots.map((slot, ordinal) => {
        const { frameId } = draftSlotNodeIds(slot.sectionId);
        const frame = nodes.find((node) => node.id === frameId);
        if (frame === undefined) {
          throw new Error(
            `Draft slot projection omitted section "${slot.sectionId}"`,
          );
        }
        return [
          slot.sectionId,
          Object.freeze({
            ordinal,
            x: frame.components.transform.x,
            y: frame.components.transform.y,
          }),
        ] as const;
      }),
    );
  };

  const sectionPreviewAnchors = (
    session: Session,
    revision: CandidateRevisionV1,
  ): readonly DraftSectionPreviewAnchorV1[] => {
    const previews = revision.sectionPreviews;
    const plannedCount = revision.plannedSectionCount;
    if (previews === undefined || plannedCount === undefined) return [];
    if (plannedCount !== session.plannedSectionAnchors.size) {
      throw new LiveDraftRevisionProtocolError(
        'section-preview-identity-conflict',
      );
    }
    const exactStrictCandidate =
      previews.length === plannedCount &&
      previews.every(({ sectionComplete }) => sectionComplete);
    if (exactStrictCandidate) return [];
    return Object.freeze(
      previews.map((preview) => {
        const planned = session.plannedSectionAnchors.get(preview.sectionId);
        if (planned === undefined || planned.ordinal !== preview.ordinal) {
          throw new LiveDraftRevisionProtocolError(
            'section-preview-identity-conflict',
          );
        }
        return Object.freeze({
          rootNodeId: preview.rootNodeId,
          x: planned.x,
          y: planned.y,
        });
      }),
    );
  };

  const fail = (session: Session): void => {
    if (active !== session) return;
    active = null;
    safeCleanup(() => session.controller.abort());
    closeWork(session);
    clearProjection(session);
    setState(FAILED);
    settleSession(session);
  };

  const cancelSession = (session: Session): boolean => {
    if (active !== session || session.committing) return false;
    active = null;
    safeCleanup(() => session.controller.abort());
    closeWork(session);
    clearProjection(session);
    setState(IDLE);
    settleSession(session);
    return true;
  };

  const armTerminalDeadline = (
    session: Session,
    slots: readonly DraftSlotSpecV1[],
    planReceived: boolean,
  ): void => {
    if (
      session.cancelTerminalDeadline !== null ||
      session.installedProjection === null ||
      !planReceived ||
      slots.some((slot) => !slot.complete)
    ) {
      return;
    }
    session.cancelTerminalDeadline = terminalDeadline.scheduler.schedule(
      terminalDeadline.timeoutMs,
      () => {
        if (active !== session) return;
        console.warn(
          'Live draft terminal event did not arrive',
          new LiveDraftTerminalWaitError(),
        );
        fail(session);
      },
    );
  };

  const invalidateProjectionTarget = (session: Session): void => {
    if (active !== session) return;
    fail(session);
  };

  const keep = async (
    session: Session,
    proof: DraftReadyProof,
  ): Promise<void> => {
    if (session.readyProof !== proof || !hasProjectionAuthority(proof)) {
      invalidateProjectionTarget(session);
      return;
    }
    session.committing = true;
    publishReady(session);
    // Re-read both sides at the final synchronous boundary. Nothing may re-resolve a page after
    // this point: the exact page paired with the installed pixels is passed to the atomic applier.
    if (active !== session || !hasProjectionAuthority(proof)) {
      invalidateProjectionTarget(session);
      return;
    }
    // The projection comes off FIRST. Applying underneath live slots would show the design and its
    // placeholders at the same time, and a clear that ran afterwards would leave the canvas holding
    // both for the length of the write.
    clearProjection(session, { disposeResources: false });
    let rootIds: readonly string[];
    try {
      rootIds = await dependencies.applyCandidate({
        doc: proof.target.doc,
        page: proof.target.page,
        preparedCandidate: proof.preparedCandidate,
        expectedRevision: proof.documentRevision,
      });
    } catch (error) {
      // The applier refuses a candidate for reasons only it can name — an unplaceable instance
      // root, a bundle carrying bytes that are not a font, a diagnostic from the executor. The user
      // is told the draft could not be produced, which is all they can act on; the reason has to
      // reach the console or it exists nowhere.
      if (!session.controller.signal.aborted) {
        console.warn('Draft candidate could not be applied', error);
      }
      fail(session);
      return;
    } finally {
      safeCleanup(() => proof.preparedResources.dispose());
    }
    // Only a `dispose` can have replaced the session by now — `cancel` is refused while committing.
    if (active !== session) return;
    active = null;
    closeWork(session);
    setState(Object.freeze({ kind: 'kept' as const, rootIds }));
    settleSession(session);
    try {
      dependencies.select(rootIds);
      dependencies.focus(rootIds);
    } catch (error) {
      console.warn('Draft was kept but could not be focused', error);
    }
  };

  const projectRevision = async (
    session: Session,
    event: CandidateRevisionV1,
    slots: readonly DraftSlotSpecV1[],
    options: Readonly<{ authoritativeFinal?: boolean }> = {},
  ): Promise<DraftWorkOutcome> => {
    const authoritativeFinal = options.authoritativeFinal === true;
    if (session.runId === null) session.runId = event.runId;
    if (session.candidateId === null) session.candidateId = event.candidateId;
    if (
      event.runId !== session.runId ||
      event.candidateId !== session.candidateId
    ) {
      console.warn(
        'Live draft received conflicting revision identity',
        new LiveDraftRevisionProtocolError('revision-identity-conflict'),
      );
      fail(session);
      return 'discarded';
    }
    const latest = session.latestReceivedRevision;
    if (authoritativeFinal) {
      if (latest !== event) {
        fail(session);
        return 'discarded';
      }
    } else if (latest === null) {
      if (event.revision !== 1 || event.baseRevision !== null) {
        console.warn(
          'Live draft received invalid revision lineage',
          new LiveDraftRevisionProtocolError('invalid-revision-lineage'),
        );
        fail(session);
        return 'discarded';
      }
    } else {
      if (event.revision < latest.revision) return 'discarded';
      if (event.revision === latest.revision) {
        // Revision identity is the idempotency key. A repeated claim cannot replace the owned,
        // validated payload retained from the first event, even if the transport object differs.
        if (event.revisionDigest === latest.revisionDigest) return 'discarded';
        console.warn(
          'Live draft received conflicting revision identity',
          new LiveDraftRevisionProtocolError('revision-identity-conflict'),
        );
        fail(session);
        return 'discarded';
      }
      if (
        event.revision !== latest.revision + 1 ||
        event.baseRevision !== latest.revision
      ) {
        console.warn(
          'Live draft received invalid revision lineage',
          new LiveDraftRevisionProtocolError('invalid-revision-lineage'),
        );
        fail(session);
        return 'discarded';
      }
    }

    let owned = event;
    if (!authoritativeFinal) {
      try {
        const preparedPayload = prepareCandidateRevisionPayload(event);
        if (preparedPayload.revisionDigest !== event.revisionDigest) {
          throw new LiveDraftRevisionProtocolError('revision-digest-mismatch');
        }
        owned = Object.freeze({
          ...event,
          ...preparedPayload.payload,
        });
      } catch (error) {
        if (error instanceof CandidateResourceManifestError) {
          console.warn(
            'Draft revision resources could not be prepared',
            new CandidateResourcePreparationError(error.code),
          );
        } else {
          console.warn(
            'Live draft received an invalid revision payload',
            error instanceof LiveDraftRevisionProtocolError
              ? error
              : new LiveDraftRevisionProtocolError('revision-digest-mismatch'),
          );
        }
        fail(session);
        return 'discarded';
      }
      session.latestReceivedRevision = owned;
    }
    session.readyProof = null;

    let previewAnchors: readonly DraftSectionPreviewAnchorV1[];
    try {
      previewAnchors = authoritativeFinal
        ? []
        : sectionPreviewAnchors(session, owned);
    } catch (error) {
      console.warn(
        'Live draft received conflicting section preview identity',
        error,
      );
      fail(session);
      return 'discarded';
    }

    let projected: Awaited<ReturnType<DraftProjectionV1['show']>>;
    const projectionStartedAt = now();
    try {
      projected = await dependencies.projection.show({
        revision: owned,
        placement: placementFor(session),
        ...(previewAnchors.length === 0
          ? {}
          : { sectionPreviewAnchors: previewAnchors }),
        signal: session.controller.signal,
      });
    } catch (error) {
      session.metrics.recordPhase('projection', now() - projectionStartedAt);
      if (error instanceof CandidateResourcePreparationError) {
        fail(session);
        return 'discarded';
      }
      if (active === session && !session.controller.signal.aborted) {
        session.lastProjectionFailure = Object.freeze({
          runId: owned.runId,
          candidateId: owned.candidateId,
          revision: owned.revision,
          revisionDigest: owned.revisionDigest,
        });
        console.warn('Draft revision could not be projected', error);
      }
      return 'discarded';
    }
    session.metrics.recordPhase('projection', now() - projectionStartedAt);
    if (active !== session || session.controller.signal.aborted) {
      safeCleanup(() => projected.preparedResources.dispose());
      return 'discarded';
    }
    if (session.latestReceivedRevision !== owned) {
      safeCleanup(() => projected.preparedResources.dispose());
      return 'discarded';
    }

    if (!projected.lease.isValid() || !currentTargetMatches(projected.target)) {
      safeCleanup(() => projected.preparedResources.dispose());
      invalidateProjectionTarget(session);
      return 'discarded';
    }
    let installed: DraftInstalledProjection | null = null;
    let invalidatedDuringSubscribe = false;
    let unsubscribeInvalidation: () => void;
    try {
      unsubscribeInvalidation = projected.lease.subscribeInvalidated(() => {
        if (installed === null) {
          invalidatedDuringSubscribe = true;
        } else if (
          active === session &&
          session.installedProjection === installed
        ) {
          invalidateProjectionTarget(session);
        }
      });
    } catch {
      safeCleanup(() => projected.preparedResources.dispose());
      invalidateProjectionTarget(session);
      return 'discarded';
    }
    installed = Object.freeze({
      revision: owned,
      placement: placementFor(session),
      speculativeAlignment: previewAnchors.length > 0,
      lease: projected.lease,
      target: projected.target,
      preparedResources: projected.preparedResources,
      preparedCandidate: projected.preparedCandidate,
      documentRevision: projected.documentRevision,
      unsubscribeInvalidation,
    });
    if (
      invalidatedDuringSubscribe ||
      active !== session ||
      !hasProjectionAuthority(installed)
    ) {
      safeCleanup(unsubscribeInvalidation);
      safeCleanup(() => projected.preparedResources.dispose());
      invalidateProjectionTarget(session);
      return 'discarded';
    }

    const previous = session.installedProjection;
    session.installedProjection = installed;
    session.lastProjectionFailure = null;
    if (previous !== null) {
      safeCleanup(previous.unsubscribeInvalidation);
      if (previous.preparedResources !== installed.preparedResources) {
        safeCleanup(() => previous.preparedResources.dispose());
      }
    }
    if (authoritativeFinal || owned.sectionPreviews === undefined) {
      // Final authority and legacy revisions both own the full canvas; no speculative slots remain.
      clearSlots();
    } else {
      session.materializedSectionIds = new Set(
        owned.sectionPreviews.map(({ sectionId }) => sectionId),
      );
      // Rebuild from the canonical plan on every accepted preview. Besides hiding materialized
      // slots in one batch, this reacquires the overlay after a late mount or LocalScene rebind.
      project(session, slots);
    }
    session.metrics.recordCanvasVisible();
    return 'visible';
  };

  const terminalMatchesRevision = (
    terminal: CandidateReadyV1,
    revision: CandidateRevisionV1,
  ): boolean =>
    terminal.runId === revision.runId &&
    terminal.candidateId === revision.candidateId &&
    terminal.revision === revision.revision &&
    terminal.revisionDigest === revision.revisionDigest;

  const processPresentationWork = async (
    work: PresentationWork,
  ): Promise<DraftWorkOutcome> => {
    const { session, event, slots } = work;
    if (active !== session || session.controller.signal.aborted) {
      return 'discarded';
    }
    publishDrafting(session, slots);
    if (event.kind === 'model-message' && event.text.length > 0) {
      session.metrics.recordFirstTextVisible();
    }
    return 'visible';
  };

  const processCanvasWork = async (
    work: CanvasWork,
  ): Promise<DraftWorkOutcome> => {
    const { session, event, slots, planReceived } = work;
    if (active !== session || session.controller.signal.aborted) {
      return 'discarded';
    }
    const outcome = await projectRevision(session, event, slots);
    if (outcome === 'visible' && active === session) {
      if (event.sectionPreviews !== undefined) publishDrafting(session, slots);
      armTerminalDeadline(session, slots, planReceived);
    }
    return outcome;
  };

  const recordEventIdentity = (
    session: Session,
    event: DraftRunEventV1,
  ): void => {
    session.metrics.recordIdentity({
      runId: event.runId,
      ...('sectionId' in event && typeof event.sectionId === 'string'
        ? { sectionId: event.sectionId }
        : {}),
      ...('attemptId' in event && typeof event.attemptId === 'string'
        ? { attemptId: event.attemptId }
        : {}),
      ...('candidateId' in event && typeof event.candidateId === 'string'
        ? { artifactId: event.candidateId }
        : {}),
    });
    if (event.kind === 'candidate-revision') {
      for (const preview of event.sectionPreviews ?? []) {
        session.metrics.recordIdentity({
          runId: event.runId,
          sectionId: preview.sectionId,
          attemptId: preview.attemptId,
          artifactId: event.candidateId,
        });
      }
    }
  };

  const enqueueRevision = (
    session: Session,
    event: CandidateRevisionV1,
    slots: readonly DraftSlotSpecV1[],
    planReceived: boolean,
  ): void => {
    session.canvasLane.accept(
      Object.freeze({ session, event, slots, planReceived }),
    );
  };

  const consume = async (
    session: Session,
    prompt: string,
    model: string,
  ): Promise<void> => {
    let slots: readonly DraftSlotSpecV1[] = [];
    let planReceived = false;
    try {
      for await (const event of dependencies.gateway.generate(
        prompt,
        model,
        session.controller.signal,
      )) {
        if (active !== session) return;
        if (!('runId' in event)) {
          fail(session);
          return;
        }
        try {
          if (session.ingress.accept(event) === 'rejected') continue;
        } catch (error) {
          console.warn(
            'Live draft received an invalid run event sequence',
            error instanceof DraftRunIngressError ? error : undefined,
          );
          fail(session);
          return;
        }
        recordEventIdentity(session, event);
        if (event.kind !== 'candidate-ready') {
          session.timeline = reduceDraftTimeline(session.timeline, event);
        }
        if (event.kind === 'model-output-ended') {
          session.metrics.recordModelEnded();
        }
        switch (event.kind) {
          case 'planned': {
            planReceived = true;
            slots = event.sections.map((section) => ({
              sectionId: section.id,
              intent: section.intent,
              complete: false,
            }));
            const nodes = project(session, slots);
            recordPlannedSectionAnchors(session, slots, nodes);
            // The column sits clear of everything already on the page, so a panned user would
            // otherwise watch a draft they cannot see.
            const bounds = slotColumnBounds(nodes);
            if (bounds !== null) dependencies.focusBounds(bounds);
            session.textActivityLane.accept(
              Object.freeze({ session, event, slots }),
            );
            armTerminalDeadline(session, slots, planReceived);
            break;
          }
          case 'section-complete': {
            const next = slots.map((slot) =>
              slot.sectionId === event.sectionId
                ? { ...slot, complete: true }
                : slot,
            );
            // A completion for a section nobody planned changes nothing, and rebuilding the
            // projection for it would allocate a document per label for no reason.
            if (next.every((slot, index) => slot === slots[index])) break;
            slots = next;
            project(session, slots);
            session.textActivityLane.accept(
              Object.freeze({ session, event, slots }),
            );
            armTerminalDeadline(session, slots, planReceived);
            break;
          }
          case 'candidate-revision':
            enqueueRevision(session, event, slots, planReceived);
            break;
          case 'candidate-ready':
            session.metrics.recordModelEnded();
            clearTerminalDeadline(session);
            await Promise.all([
              session.textActivityLane.whenIdle(),
              session.canvasLane.whenIdle(),
            ]);
            if (active !== session) return;
            {
              let latest = session.latestReceivedRevision;
              let installed = session.installedProjection;
              if (
                latest === null ||
                installed === null ||
                installed.revision !== latest ||
                !terminalMatchesRevision(event, latest) ||
                !hasProjectionAuthority(installed)
              ) {
                const failedIdentity = session.lastProjectionFailure;
                const terminalNamesFailedProjection =
                  latest !== null &&
                  failedIdentity !== null &&
                  terminalMatchesRevision(event, latest) &&
                  failedIdentity.runId === latest.runId &&
                  failedIdentity.candidateId === latest.candidateId &&
                  failedIdentity.revision === latest.revision &&
                  failedIdentity.revisionDigest === latest.revisionDigest;
                if (terminalNamesFailedProjection) {
                  session.metrics.recordTerminalProjectionFailure();
                } else {
                  session.metrics.recordTerminalReconcileMismatch();
                }
                console.warn(
                  'Live draft terminal did not match the latest installed revision',
                  new LiveDraftRevisionProtocolError(
                    'terminal-revision-mismatch',
                  ),
                );
                fail(session);
                return;
              }
              // A partial terminal can legitimately omit a planned section. Its last cumulative
              // preview still uses planned-slot alignment, but Ready/Keep must own the exact strict
              // candidate geometry. Re-project that same owned payload without presentation
              // anchors, then remove every pending slot before publishing readiness.
              if (installed.speculativeAlignment) {
                const finalProjection = await projectRevision(
                  session,
                  latest,
                  slots,
                  {
                    authoritativeFinal: true,
                  },
                );
                if (finalProjection !== 'visible') {
                  session.metrics.recordTerminalProjectionFailure();
                  if (active === session) fail(session);
                  else retainDiagnostics(session);
                  return;
                }
                if (active !== session) return;
                latest = session.latestReceivedRevision;
                installed = session.installedProjection;
                if (
                  latest === null ||
                  installed === null ||
                  installed.revision !== latest ||
                  installed.speculativeAlignment ||
                  !terminalMatchesRevision(event, latest) ||
                  !hasProjectionAuthority(installed)
                ) {
                  session.metrics.recordTerminalReconcileMismatch();
                  console.warn(
                    'Live draft terminal candidate could not be authoritatively projected',
                    new LiveDraftRevisionProtocolError(
                      'terminal-revision-mismatch',
                    ),
                  );
                  fail(session);
                  return;
                }
              }
              session.readyProof = Object.freeze({
                ...installed,
                identity: Object.freeze({
                  runId: latest.runId,
                  candidateId: latest.candidateId,
                  revision: latest.revision,
                  revisionDigest: latest.revisionDigest,
                }),
              });
            }
            if (session.readyProof === null) {
              fail(session);
              return;
            }
            session.timeline = reduceDraftTimeline(session.timeline, event);
            session.metrics.recordFinalCanvasVisible();
            publishReady(session);
            return;
          case 'model-message':
          case 'activity':
          case 'partial':
          case 'unsupported':
            session.textActivityLane.accept(
              Object.freeze({ session, event, slots }),
            );
            break;
          case 'model-output-ended':
            break;
          case 'cancelled':
            cancelSession(session);
            return;
          case 'failed':
            fail(session);
            return;
        }
      }
    } catch (error) {
      // The gateway's contract is to end a broken stream with `failed`; a throw that escapes it is
      // still a run that produced nothing, and is reported as one — but it is also a contract
      // violation nobody would otherwise hear about. A cancelled run is not one of these: `cancel`
      // aborts the signal and the generator's own teardown can surface as a throw here.
      if (!session.controller.signal.aborted) {
        console.warn('Live draft stream threw past its gateway', error);
      }
    }
    // The stream ended without terminal readiness and without saying why. Nothing was produced, so the
    // only honest report is that the draft failed.
    fail(session);
  };

  return {
    getState: () => state,
    getSchedulingState: () =>
      active === null ? lastScheduling : schedulingFor(active),
    getMetrics: () =>
      active === null ? lastMetrics : active.metrics.snapshot(),
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    start: (prompt, model) => {
      // Refused, not queued: a second run would project a second plan over the first, and the user
      // asked for one draft.
      if (active !== null) return false;
      const metrics = createLiveDraftMetrics({
        now,
        observe: dependencies.observeMetrics,
      });
      const textActivityLane = createDraftWorkLane<PresentationWork>({
        capacity: LIVE_DRAFT_LIMITS.textActivityCapacity,
        process: processPresentationWork,
        now,
        onTransition: (laneState) => {
          metrics.recordLane('textActivity', laneState);
          if (active !== session) retainDiagnostics(session);
        },
        onError: (error) => {
          if (active === session) {
            console.warn('Live draft presentation lane failed', error);
            fail(session);
          }
        },
      });
      const canvasLane = createDraftWorkLane<CanvasWork>({
        capacity: LIVE_DRAFT_LIMITS.canvasCapacity,
        process: processCanvasWork,
        now,
        onTransition: (laneState) => {
          metrics.recordLane('canvas', laneState);
          if (active !== session) retainDiagnostics(session);
        },
        onError: (error) => {
          if (active === session) {
            console.warn('Live draft canvas lane failed', error);
            fail(session);
          }
        },
      });
      const session: Session = {
        controller: new AbortController(),
        ingress: createDraftRunIngress(),
        runId: null,
        candidateId: null,
        latestReceivedRevision: null,
        lastProjectionFailure: null,
        installedProjection: null,
        readyProof: null,
        cancelTerminalDeadline: null,
        committing: false,
        placement: null,
        plannedSectionAnchors: new Map(),
        materializedSectionIds: new Set(),
        timeline: Object.freeze([]),
        textActivityLane,
        canvasLane,
        metrics,
      };
      active = session;
      publishDrafting(session, []);
      void consume(session, prompt, model);
      return true;
    },
    finish: () => {
      const session = active;
      if (session === null || session.readyProof === null || session.committing)
        return;
      const proof = session.readyProof;
      if (!hasProjectionAuthority(proof)) {
        invalidateProjectionTarget(session);
        return;
      }
      void keep(session, proof);
    },
    cancel: () => {
      const session = active;
      if (session !== null) cancelSession(session);
    },
    reset: () => {
      const session = active;
      if (session === null) return Promise.resolve();
      if (cancelSession(session)) return Promise.resolve();
      return waitForSessionSettlement(session);
    },
    /**
     * Release everything the run holds and leave it STARTABLE.
     *
     * There is deliberately no disposed latch. React 19 StrictMode runs mount → cleanup → mount
     * while `useState` preserves the same run, so a latch set in the cleanup would leave `start()`
     * inert for the lifetime of the surface — silently, and only in development, which is the worst
     * possible place to find it. Deferring teardown instead (the `createRefCountedPool` shape) buys
     * nothing here: an `AbortController` and an overlay capability are both cheap to re-acquire, so
     * there is no expensive resource whose rebuild the defer would be avoiding.
     */
    dispose: () => {
      const session = active;
      active = null;
      if (session !== null) {
        safeCleanup(() => session.controller.abort());
        closeWork(session);
      }
      if (session !== null) clearProjection(session);
      else {
        safeCleanup(clearSlots);
        safeCleanup(() => dependencies.projection.clear());
      }
      listeners.clear();
      state = IDLE;
      if (session !== null) settleSession(session);
    },
  };
}
