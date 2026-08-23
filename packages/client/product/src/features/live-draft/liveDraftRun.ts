import type { BaseNode } from '@repo/engine/nodes';
import type { Bounds } from '@repo/engine/geometry';
import type {
  LocalSceneView,
  OverlayOwner,
  OwnedLocalScene,
} from '@repo/engine/scene';
import type { WorkspaceDoc, WorkspacePage } from '@repo/workspace';
import type {
  CandidateRevisionV1,
  DraftGatewayV1,
  DraftViewEventV1,
} from './contract';
import type {
  DraftCommitTargetV1,
  DraftProjectionLeaseV1,
  DraftProjectionV1,
} from './draftProjection';
import {
  CandidateResourcePreparationError,
  type CandidateResourceDeadlineSchedulerV1,
  type PreparedCandidateResourcesV1,
} from './candidateResourcePreparer';
import {
  buildSlotNodes,
  type DraftSlotPlacementV1,
  type DraftSlotSpecV1,
} from './draftSlots';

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

export type LiveDraftCandidateV1 = Extract<
  DraftViewEventV1,
  { kind: 'candidate' }
>;

export type LiveDraftProjectedRevisionV1 = Readonly<{
  runId: string;
  revision: number;
  sourceHash: string;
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
    }>
  | Readonly<{
      kind: 'ready';
      /** A candidate-shaped view of the exact projected revision `finish()` will persist. */
      candidate: LiveDraftCandidateV1;
      projection: LiveDraftProjectedRevisionV1;
      committing: boolean;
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
    readonly candidate: CandidateRevisionV1;
    readonly placement: DraftSlotPlacementV1;
    readonly preparedResources: PreparedCandidateResourcesV1;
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
}

export interface LiveDraftRunV1 {
  getState(): LiveDraftStateV1;
  subscribe(listener: () => void): () => void;
  start(prompt: string, model: string): boolean;
  finish(): void;
  cancel(): void;
  dispose(): void;
}

/**
 * The overlay owner for draft slots. A symbol rather than a string because `LocalScene` keys owners
 * by identity, and a symbol cannot be collided with by another feature choosing the same name.
 */
const LIVE_DRAFT_OVERLAY_OWNER: OverlayOwner = Symbol('live-draft-slots');

export const LIVE_DRAFT_LIMITS = Object.freeze({ terminalWaitMs: 30_000 });

export class LiveDraftTerminalWaitError extends Error {
  readonly code = 'terminal-wait-timeout' as const;

  constructor() {
    super('Live draft terminal wait timed out');
    this.name = 'LiveDraftTerminalWaitError';
  }
}

const defaultDeadlineScheduler: CandidateResourceDeadlineSchedulerV1 = {
  schedule(milliseconds, listener) {
    const timeout = setTimeout(listener, milliseconds);
    return () => clearTimeout(timeout);
  },
};

const IDLE: LiveDraftStateV1 = Object.freeze({ kind: 'idle' });
const FAILED: LiveDraftStateV1 = Object.freeze({ kind: 'failed' });

interface Session {
  readonly controller: AbortController;
  runId: string | null;
  candidateId: string | null;
  /** The full payload that most recently installed successfully on the canvas. */
  lastProjectedRevision: CandidateRevisionV1 | null;
  projectionLease: DraftProjectionLeaseV1 | null;
  projectionTarget: DraftCommitTargetV1 | null;
  preparedResources: PreparedCandidateResourcesV1 | null;
  unsubscribeProjectionInvalidation: (() => void) | null;
  cancelTerminalDeadline: (() => void) | null;
  /** Completion evidence only; its authoring payload is never passed to the applier. */
  terminalCandidate: LiveDraftCandidateV1 | null;
  /**
   * Set once the candidate has started landing in the document. A cancel after that point is
   * refused rather than honoured: the write is already under way and cannot be un-asked for, so
   * accepting the cancel would leave the surface saying `idle` about a document that changed.
   */
  committing: boolean;
  placement: DraftSlotPlacementV1 | null;
}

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
  let active: Session | null = null;

  let owned: OwnedLocalScene | null = null;
  let ownedScene: LocalSceneView | null = null;
  let projectedIds: readonly string[] = [];

  const setState = (next: LiveDraftStateV1): void => {
    state = next;
    for (const listener of [...listeners]) listener();
  };

  const publishDrafting = (slots: readonly DraftSlotSpecV1[]): void => {
    setState(
      Object.freeze({
        kind: 'drafting' as const,
        slots,
      }),
    );
  };

  const projectedRevisionFor = (
    revision: CandidateRevisionV1,
  ): LiveDraftProjectedRevisionV1 =>
    Object.freeze({
      runId: revision.runId,
      revision: revision.revision,
      sourceHash: revision.sourceHash,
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

  const hasProjectionAuthority = (session: Session): boolean => {
    const lease = session.projectionLease;
    const target = session.projectionTarget;
    return (
      lease !== null &&
      target !== null &&
      lease.isValid() &&
      currentTargetMatches(target)
    );
  };

  const publishReady = (session: Session): void => {
    const terminal = session.terminalCandidate;
    const revision = session.lastProjectedRevision;
    if (
      terminal === null ||
      revision === null ||
      terminal.candidateId !== revision.candidateId ||
      !hasProjectionAuthority(session)
    ) {
      return;
    }
    setState(
      Object.freeze({
        kind: 'ready' as const,
        candidate: candidateFromRevision(revision),
        projection: projectedRevisionFor(revision),
        committing: session.committing,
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

  const detachProjectionAuthority = (session: Session): void => {
    const unsubscribe = session.unsubscribeProjectionInvalidation;
    session.unsubscribeProjectionInvalidation = null;
    session.projectionLease = null;
    session.projectionTarget = null;
    if (unsubscribe !== null) safeCleanup(unsubscribe);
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
    detachProjectionAuthority(session);
    session.lastProjectedRevision = null;
    const preparedResources = session.preparedResources;
    if (options.disposeResources) {
      session.preparedResources = null;
      if (preparedResources !== null) {
        safeCleanup(() => preparedResources.dispose());
      }
    }
    safeCleanup(clearSlots);
    safeCleanup(() => dependencies.projection.clear());
  };

  const placementFor = (session: Session): DraftSlotPlacementV1 =>
    (session.placement ??= dependencies.getSlotPlacement());

  const project = (
    session: Session,
    slots: readonly DraftSlotSpecV1[],
  ): readonly BaseNode[] => {
    const scene = dependencies.getLocalScene();
    if (scene === null) return [];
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
    // `buildSlotNodes` allocates per label, so it is called here — once per plan or state change —
    // and never on a render or a frame.
    const nodes = buildSlotNodes(slots, placementFor(session));
    const stale = projectedIds;
    capability.batch(() => {
      for (const id of stale) capability.remove(id);
      for (const node of nodes) capability.addGhost(node, node.parentId);
    });
    projectedIds = nodes.map((node) => node.id);
    return nodes;
  };

  const fail = (session: Session): void => {
    if (active !== session) return;
    active = null;
    safeCleanup(() => session.controller.abort());
    clearProjection(session);
    setState(FAILED);
  };

  const armTerminalDeadline = (
    session: Session,
    slots: readonly DraftSlotSpecV1[],
    planReceived: boolean,
  ): void => {
    if (
      session.cancelTerminalDeadline !== null ||
      session.lastProjectedRevision === null ||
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
    candidate: CandidateRevisionV1,
  ): Promise<void> => {
    const target = session.projectionTarget;
    const preparedResources = session.preparedResources;
    if (
      target === null ||
      preparedResources === null ||
      session.projectionLease === null ||
      !hasProjectionAuthority(session)
    ) {
      invalidateProjectionTarget(session);
      return;
    }
    session.committing = true;
    publishReady(session);
    // Re-read both sides at the final synchronous boundary. Nothing may re-resolve a page after
    // this point: the exact page paired with the installed pixels is passed to the atomic applier.
    if (active !== session || !hasProjectionAuthority(session)) {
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
        doc: target.doc,
        page: target.page,
        candidate,
        placement: placementFor(session),
        preparedResources,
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
      if (session.preparedResources === preparedResources) {
        session.preparedResources = null;
        safeCleanup(() => preparedResources.dispose());
      }
    }
    // Only a `dispose` can have replaced the session by now — `cancel` is refused while committing.
    if (active !== session) return;
    active = null;
    setState(Object.freeze({ kind: 'kept' as const, rootIds }));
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
  ): Promise<void> => {
    if (session.runId === null) session.runId = event.runId;
    if (session.candidateId === null) session.candidateId = event.candidateId;
    if (event.runId !== session.runId) return;
    if (event.candidateId !== session.candidateId) return;
    const latest = session.lastProjectedRevision;
    if (latest !== null && event.revision <= latest.revision) return;
    if (latest !== null && event.sourceHash === latest.sourceHash) return;

    let projected: Awaited<ReturnType<DraftProjectionV1['show']>>;
    try {
      projected = await dependencies.projection.show({
        revision: event,
        placement: placementFor(session),
        signal: session.controller.signal,
      });
    } catch (error) {
      if (error instanceof CandidateResourcePreparationError) {
        fail(session);
        return;
      }
      if (active === session && !session.controller.signal.aborted) {
        console.warn('Draft revision could not be projected', error);
      }
      return;
    }
    if (active !== session || session.controller.signal.aborted) {
      safeCleanup(() => projected.preparedResources.dispose());
      return;
    }
    const installed = session.lastProjectedRevision;
    if (installed !== null && event.revision <= installed.revision) {
      safeCleanup(() => projected.preparedResources.dispose());
      return;
    }

    if (!projected.lease.isValid() || !currentTargetMatches(projected.target)) {
      safeCleanup(() => projected.preparedResources.dispose());
      invalidateProjectionTarget(session);
      return;
    }
    let unsubscribeInvalidation: () => void;
    try {
      unsubscribeInvalidation = projected.lease.subscribeInvalidated(() => {
        if (active === session && session.projectionLease === projected.lease) {
          invalidateProjectionTarget(session);
        }
      });
    } catch {
      safeCleanup(() => projected.preparedResources.dispose());
      invalidateProjectionTarget(session);
      return;
    }
    detachProjectionAuthority(session);
    session.projectionLease = projected.lease;
    session.projectionTarget = projected.target;
    session.unsubscribeProjectionInvalidation = unsubscribeInvalidation;
    if (active !== session || !hasProjectionAuthority(session)) {
      detachProjectionAuthority(session);
      safeCleanup(() => projected.preparedResources.dispose());
      invalidateProjectionTarget(session);
      return;
    }

    const previousResources = session.preparedResources;
    session.preparedResources = projected.preparedResources;
    session.lastProjectedRevision = event;
    if (previousResources !== null) {
      safeCleanup(() => previousResources.dispose());
    }
    // The complete candidate is now the canvas preview. The speculative slot frames have served
    // their purpose and must not remain over the real design.
    clearSlots();
    dependencies.focusBounds(projected.bounds);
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
        switch (event.kind) {
          case 'planned': {
            planReceived = true;
            slots = event.sections.map((section) => ({
              sectionId: section.id,
              intent: section.intent,
              complete: false,
            }));
            const nodes = project(session, slots);
            publishDrafting(slots);
            // The column sits clear of everything already on the page, so a panned user would
            // otherwise watch a draft they cannot see.
            const bounds = slotColumnBounds(nodes);
            if (bounds !== null) dependencies.focusBounds(bounds);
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
            publishDrafting(slots);
            armTerminalDeadline(session, slots, planReceived);
            break;
          }
          case 'candidate-revision':
            await projectRevision(session, event);
            if (active !== session) return;
            armTerminalDeadline(session, slots, planReceived);
            break;
          case 'candidate':
            clearTerminalDeadline(session);
            if (
              session.lastProjectedRevision === null ||
              event.candidateId !== session.candidateId ||
              !hasProjectionAuthority(session)
            ) {
              fail(session);
              return;
            }
            session.terminalCandidate = event;
            publishReady(session);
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
    // The stream ended without a candidate and without saying why. Nothing was produced, so the
    // only honest report is that the draft failed.
    fail(session);
  };

  return {
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    start: (prompt, model) => {
      // Refused, not queued: a second run would project a second plan over the first, and the user
      // asked for one draft.
      if (active !== null) return false;
      const session: Session = {
        controller: new AbortController(),
        runId: null,
        candidateId: null,
        lastProjectedRevision: null,
        projectionLease: null,
        projectionTarget: null,
        preparedResources: null,
        unsubscribeProjectionInvalidation: null,
        cancelTerminalDeadline: null,
        terminalCandidate: null,
        committing: false,
        placement: null,
      };
      active = session;
      publishDrafting([]);
      void consume(session, prompt, model);
      return true;
    },
    finish: () => {
      const session = active;
      if (
        session === null ||
        session.terminalCandidate === null ||
        session.lastProjectedRevision === null ||
        session.terminalCandidate.candidateId !==
          session.lastProjectedRevision.candidateId ||
        session.committing
      ) {
        return;
      }
      if (!hasProjectionAuthority(session)) {
        invalidateProjectionTarget(session);
        return;
      }
      void keep(session, session.lastProjectedRevision);
    },
    cancel: () => {
      const session = active;
      if (session === null || session.committing) return;
      active = null;
      safeCleanup(() => session.controller.abort());
      clearProjection(session);
      setState(IDLE);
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
      if (session !== null) safeCleanup(() => session.controller.abort());
      if (session !== null) clearProjection(session);
      else {
        safeCleanup(clearSlots);
        safeCleanup(() => dependencies.projection.clear());
      }
      listeners.clear();
      state = IDLE;
    },
  };
}
