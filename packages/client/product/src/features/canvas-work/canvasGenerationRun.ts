import type {
  CanvasWorkFailure,
  CanvasWorkReport,
} from '@repo/api-contracts/specialized-work';
import {
  CandidateResourceManifestError,
  prepareCandidateRevisionPayload,
} from '@repo/engine/serialization';
import {
  AtomicError,
  type WorkspaceDoc,
  type WorkspacePage,
} from '@repo/workspace';
import {
  CanvasCandidateCommitRefusedError,
  type CanvasCandidateCommitAuthorizer,
  type PreparedCanvasCandidate,
} from './applyCanvasCandidate';
import type {
  CanvasCandidateCommitTarget,
  CanvasCandidateProjection,
  CanvasCandidateProjectionResult,
} from './canvasCandidateProjection';
import type {
  CanvasCandidateReady,
  CanvasCandidateRevision,
  CanvasGenerationGateway,
} from './canvasGenerationContract';
import { createCanvasGenerationIngress } from './canvasGenerationIngress';
import type { CanvasGenerationPlacement } from './canvasGenerationPlacement';

export type CanvasGenerationProof = Readonly<{
  runId: string;
  candidateId: string;
  revision: number;
  revisionDigest: string;
}>;

export type CanvasGenerationOutcome =
  | Readonly<{
      kind: 'applied';
      proof: CanvasGenerationProof;
      rootIds: readonly string[];
    }>
  /**
   * A durable design run persisted a commit. This does not prove brief coverage.
   */
  | Readonly<{
      kind: 'committed';
      runId: string;
      transactionId?: string;
      committedRevision?: string;
      report: CanvasWorkReport;
    }>
  | Readonly<{
      kind: 'preview-ready';
      runId: string;
      report: CanvasWorkReport;
    }>
  | Readonly<{
      kind: 'partial-valid';
      runId: string;
      report: CanvasWorkReport;
    }>
  | Readonly<{
      kind: 'failed';
      failure?: CanvasWorkFailure;
    }>
  | Readonly<{
      kind: 'cancelled' | 'timed-out' | 'disconnected';
    }>;

export type CanvasSteeringResult = 'accepted' | 'unavailable' | 'rejected';

export interface CanvasGenerationRun {
  /** Only durable adapters with verified persisted conversation/run ownership
   * implement this seam. Never used while an invocation is active. */
  steerRestoredOwnedBy?(
    conversationId: string,
    userText: string,
  ): Promise<CanvasSteeringResult>;
  steer?(userText: string): Promise<CanvasSteeringResult>;
  execute(input: {
    invocationId?: string;
    rootRunId?: string;
    prompt: string;
    model: string;
    conversationId?: string;
    canvasTargetId?: string;
    signal?: AbortSignal;
  }): Promise<CanvasGenerationOutcome>;
  terminate(
    reason: 'failed' | 'cancelled' | 'timed-out' | 'disconnected',
  ): boolean;
  reset(): Promise<void>;
  dispose(): Promise<void>;
}

export interface CanvasGenerationDependencies {
  readonly gateway: CanvasGenerationGateway;
  readonly projection: CanvasCandidateProjection;
  readonly getCommitTarget: () => CanvasCandidateCommitTarget | null;
  readonly getPlacement: () => CanvasGenerationPlacement;
  readonly applyCandidate: (input: {
    doc: WorkspaceDoc;
    page: WorkspacePage;
    preparedCandidate: PreparedCanvasCandidate;
    expectedRevision: string;
    authorizeCommit: CanvasCandidateCommitAuthorizer;
  }) => Promise<readonly string[]>;
  readonly select: (rootIds: readonly string[]) => void;
  readonly focus: (rootIds: readonly string[]) => void;
}

interface InstalledProjection extends CanvasCandidateProjectionResult {
  readonly revision: CanvasCandidateRevision;
  readonly unsubscribeInvalidated: () => void;
}

interface Session {
  readonly controller: AbortController;
  readonly streamController: AbortController;
  readonly ingress: ReturnType<typeof createCanvasGenerationIngress>;
  readonly placement: CanvasGenerationPlacement;
  readonly outcome: Promise<CanvasGenerationOutcome>;
  readonly resolve: (outcome: CanvasGenerationOutcome) => void;
  externalAbortCleanup: () => void;
  latestRevision: CanvasCandidateRevision | null;
  latestProjectionTask: Promise<void> | null;
  installed: InstalledProjection | null;
  commitPromise: Promise<void> | null;
  commitPhase: 'idle' | 'queued' | 'authorized' | 'revoked';
  commitTermination: 'failed' | 'timed-out' | 'disconnected' | null;
  settled: boolean;
}

const safeCleanup = (cleanup: () => void): void => {
  try {
    cleanup();
  } catch {
    console.warn('Canvas generation cleanup failed');
  }
};

export function createCanvasGenerationRun(
  dependencies: CanvasGenerationDependencies,
): CanvasGenerationRun {
  let active: Session | null = null;

  const currentTargetMatches = (
    target: CanvasCandidateCommitTarget,
  ): boolean => {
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

  const hasAuthority = (installed: InstalledProjection): boolean =>
    installed.lease.isValid() &&
    currentTargetMatches(installed.target) &&
    installed.target.doc.getRevision() === installed.documentRevision;

  const disposeInstalled = (
    session: Session,
    installed: InstalledProjection | null = session.installed,
  ): void => {
    if (installed === null) return;
    if (session.installed === installed) session.installed = null;
    safeCleanup(installed.unsubscribeInvalidated);
    safeCleanup(() => installed.preparedResources.dispose());
  };

  const clear = (
    session: Session,
    options: Readonly<{ disposeResources: boolean }> = {
      disposeResources: true,
    },
  ): InstalledProjection | null => {
    const installed = session.installed;
    session.installed = null;
    if (installed !== null) {
      safeCleanup(installed.unsubscribeInvalidated);
      if (options.disposeResources) {
        safeCleanup(() => installed.preparedResources.dispose());
      }
    }
    safeCleanup(() => dependencies.projection.clear());
    return installed;
  };

  const settle = (session: Session, outcome: CanvasGenerationOutcome): void => {
    if (session.settled) return;
    session.settled = true;
    session.externalAbortCleanup();
    if (active === session) active = null;
    session.resolve(Object.freeze(outcome));
  };

  const fail = (session: Session): void => {
    if (session.settled) return;
    safeCleanup(() => session.streamController.abort());
    safeCleanup(() => session.controller.abort());
    clear(session);
    settle(session, { kind: 'failed' });
  };

  const proofFor = (revision: CanvasCandidateRevision): CanvasGenerationProof =>
    Object.freeze({
      runId: revision.runId,
      candidateId: revision.candidateId,
      revision: revision.revision,
      revisionDigest: revision.revisionDigest,
    });

  const isCommitRefusal = (error: unknown): boolean =>
    error instanceof CanvasCandidateCommitRefusedError ||
    (error instanceof AtomicError &&
      error.cause instanceof CanvasCandidateCommitRefusedError);

  const commit = (
    session: Session,
    installed: InstalledProjection,
  ): Promise<void> => {
    if (session.commitPromise !== null) return session.commitPromise;
    session.commitPromise = (async () => {
      if (!hasAuthority(installed)) {
        fail(session);
        return;
      }
      safeCleanup(() => session.streamController.abort());
      clear(session, { disposeResources: false });
      session.commitPhase = 'queued';
      let appliedOutcome: CanvasGenerationOutcome | null = null;
      try {
        const rootIds = await dependencies.applyCandidate({
          doc: installed.target.doc,
          page: installed.target.page,
          preparedCandidate: installed.preparedCandidate,
          expectedRevision: installed.documentRevision,
          authorizeCommit: () => {
            if (
              session.commitPhase !== 'queued' ||
              active !== session ||
              session.settled ||
              !currentTargetMatches(installed.target)
            ) {
              if (session.commitPhase === 'queued') {
                session.commitPhase = 'revoked';
              }
              return false;
            }
            session.commitPhase = 'authorized';
            return true;
          },
        });
        if (session.settled) return;
        try {
          dependencies.select(rootIds);
          dependencies.focus(rootIds);
        } catch (error) {
          console.warn(
            'Canvas generation applied but could not be focused',
            error,
          );
        }
        appliedOutcome = {
          kind: 'applied',
          proof: proofFor(installed.revision),
          rootIds: Object.freeze([...rootIds]),
        };
      } catch (error) {
        const refused = isCommitRefusal(error);
        if (!refused && !session.controller.signal.aborted) {
          console.warn('Canvas candidate could not be applied', error);
        }
        if (!refused || session.commitTermination === null) fail(session);
      } finally {
        safeCleanup(() => installed.preparedResources.dispose());
        safeCleanup(() => session.controller.abort());
        safeCleanup(() => session.streamController.abort());
      }
      if (session.commitTermination !== null) {
        settle(session, { kind: session.commitTermination });
      } else if (appliedOutcome !== null) {
        settle(session, appliedOutcome);
      }
    })();
    return session.commitPromise;
  };

  const project = (
    session: Session,
    revision: CanvasCandidateRevision,
  ): void => {
    const task = (async () => {
      let projected: CanvasCandidateProjectionResult;
      try {
        projected = await dependencies.projection.show({
          revision,
          placement: session.placement,
          signal: session.controller.signal,
        });
      } catch (error) {
        if (
          active === session &&
          session.commitPromise === null &&
          !session.controller.signal.aborted &&
          session.latestRevision === revision
        ) {
          console.warn('Canvas candidate could not be projected', error);
          fail(session);
        }
        return;
      }
      if (
        active !== session ||
        session.settled ||
        session.commitPromise !== null ||
        session.controller.signal.aborted ||
        session.latestRevision !== revision
      ) {
        safeCleanup(() => projected.preparedResources.dispose());
        return;
      }
      if (
        !projected.lease.isValid() ||
        !currentTargetMatches(projected.target) ||
        projected.target.doc.getRevision() !== projected.documentRevision
      ) {
        safeCleanup(() => projected.preparedResources.dispose());
        fail(session);
        return;
      }
      let installed: InstalledProjection | null = null;
      let invalidatedDuringSubscribe = false;
      let unsubscribeInvalidated: () => void;
      try {
        unsubscribeInvalidated = projected.lease.subscribeInvalidated(() => {
          if (installed === null) invalidatedDuringSubscribe = true;
          else if (active === session && session.installed === installed) {
            fail(session);
          }
        });
      } catch {
        safeCleanup(() => projected.preparedResources.dispose());
        fail(session);
        return;
      }
      installed = Object.freeze({
        ...projected,
        revision,
        unsubscribeInvalidated,
      });
      if (invalidatedDuringSubscribe || !hasAuthority(installed)) {
        safeCleanup(unsubscribeInvalidated);
        safeCleanup(() => projected.preparedResources.dispose());
        fail(session);
        return;
      }
      const previous = session.installed;
      session.installed = installed;
      if (previous !== null) disposeInstalled(session, previous);
    })();
    session.latestProjectionTask = task;
    void task.then(
      () => {
        if (session.latestProjectionTask === task) {
          session.latestProjectionTask = null;
        }
      },
      () => {
        if (session.latestProjectionTask === task) {
          session.latestProjectionTask = null;
        }
      },
    );
  };

  const acceptRevision = (
    session: Session,
    event: CanvasCandidateRevision,
  ): void => {
    const latest = session.latestRevision;
    if (
      latest !== null &&
      (event.runId !== latest.runId || event.candidateId !== latest.candidateId)
    ) {
      fail(session);
      return;
    }
    if (latest === null) {
      if (event.revision !== 1 || event.baseRevision !== null) {
        fail(session);
        return;
      }
    } else if (event.revision === latest.revision) {
      if (event.revisionDigest !== latest.revisionDigest) fail(session);
      return;
    } else if (
      event.revision !== latest.revision + 1 ||
      event.baseRevision !== latest.revision
    ) {
      fail(session);
      return;
    }

    try {
      const prepared = prepareCandidateRevisionPayload(event);
      if (prepared.revisionDigest !== event.revisionDigest) {
        fail(session);
        return;
      }
      const owned = Object.freeze({ ...event, ...prepared.payload });
      session.latestRevision = owned;
      project(session, owned);
    } catch (error) {
      if (!(error instanceof CandidateResourceManifestError)) {
        console.warn('Canvas generation received an invalid revision', error);
      }
      fail(session);
    }
  };

  const terminalMatches = (
    terminal: CanvasCandidateReady,
    revision: CanvasCandidateRevision,
  ): boolean =>
    terminal.runId === revision.runId &&
    terminal.candidateId === revision.candidateId &&
    terminal.revision === revision.revision &&
    terminal.revisionDigest === revision.revisionDigest;

  const consume = async (
    session: Session,
    prompt: string,
    model: string,
  ): Promise<void> => {
    try {
      for await (const event of dependencies.gateway.generate(
        prompt,
        model,
        session.streamController.signal,
      )) {
        if (active !== session || session.settled) return;
        if (!('runId' in event)) {
          fail(session);
          return;
        }
        try {
          if (session.ingress.accept(event) === 'rejected') continue;
        } catch {
          fail(session);
          return;
        }
        if (event.kind === 'candidate-revision') {
          acceptRevision(session, event);
          continue;
        }
        if (event.kind === 'candidate-ready') {
          const latestProjectionTask = session.latestProjectionTask;
          if (latestProjectionTask !== null) {
            await Promise.allSettled([latestProjectionTask]);
          }
          if (active !== session || session.settled) return;
          const latest = session.latestRevision;
          const installed = session.installed;
          if (
            latest === null ||
            installed === null ||
            installed.revision !== latest ||
            !terminalMatches(event, latest) ||
            !hasAuthority(installed)
          ) {
            fail(session);
            return;
          }
          await commit(session, installed);
          return;
        }
        if (event.kind === 'failed') {
          fail(session);
          return;
        }
        if (event.kind === 'cancelled') {
          terminateFor(session, 'cancelled');
          return;
        }
      }
    } catch (error) {
      if (!session.streamController.signal.aborted) {
        console.warn('Canvas generation stream failed', error);
      }
    }
    if (
      !session.settled &&
      session.commitPromise === null &&
      active === session
    ) {
      fail(session);
    }
  };

  const terminateFor = (
    session: Session,
    reason: 'failed' | 'cancelled' | 'timed-out' | 'disconnected',
  ): boolean => {
    if (active !== session || session.settled) {
      return false;
    }
    if (session.commitPromise !== null) {
      if (reason === 'cancelled' || session.commitPhase !== 'queued') {
        return false;
      }
      session.commitPhase = 'revoked';
      session.commitTermination = reason;
      safeCleanup(() => session.streamController.abort());
      return true;
    }
    safeCleanup(() => session.streamController.abort());
    if (reason === 'cancelled') {
      const installed = session.installed;
      if (installed !== null && hasAuthority(installed)) {
        void commit(session, installed);
      } else {
        safeCleanup(() => session.controller.abort());
        clear(session);
        settle(session, { kind: 'cancelled' });
      }
      return true;
    }
    safeCleanup(() => session.controller.abort());
    clear(session);
    settle(session, { kind: reason });
    return true;
  };

  return {
    execute: ({ prompt, model, signal }) => {
      if (active !== null) return Promise.resolve({ kind: 'failed' });
      let resolve!: (outcome: CanvasGenerationOutcome) => void;
      const outcome = new Promise<CanvasGenerationOutcome>((settleOutcome) => {
        resolve = settleOutcome;
      });
      let placement: CanvasGenerationPlacement;
      try {
        placement = Object.freeze({ ...dependencies.getPlacement() });
      } catch {
        return Promise.resolve({ kind: 'failed' });
      }
      const session: Session = {
        controller: new AbortController(),
        streamController: new AbortController(),
        ingress: createCanvasGenerationIngress(),
        placement,
        outcome,
        resolve,
        externalAbortCleanup: () => {},
        latestRevision: null,
        latestProjectionTask: null,
        installed: null,
        commitPromise: null,
        commitPhase: 'idle',
        commitTermination: null,
        settled: false,
      };
      active = session;
      if (signal !== undefined) {
        const onAbort = () => terminateFor(session, 'cancelled');
        signal.addEventListener('abort', onAbort, { once: true });
        session.externalAbortCleanup = () =>
          signal.removeEventListener('abort', onAbort);
        if (signal.aborted) onAbort();
      }
      if (!session.settled) void consume(session, prompt, model);
      return outcome;
    },
    terminate: (reason) => {
      const session = active;
      return session === null ? false : terminateFor(session, reason);
    },
    reset: async () => {
      const session = active;
      if (session === null) return;
      if (session.commitPromise === null) terminateFor(session, 'cancelled');
      await session.outcome;
    },
    dispose: async () => {
      const session = active;
      if (session === null) {
        safeCleanup(() => dependencies.projection.clear());
        return;
      }
      if (session.commitPromise === null) terminateFor(session, 'cancelled');
      await session.outcome;
    },
  };
}
