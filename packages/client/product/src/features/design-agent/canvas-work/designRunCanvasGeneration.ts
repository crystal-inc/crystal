import {
  boundCanvasWorkReport,
  canvasWorkVerificationReport,
  type CanvasWorkReport,
  type RunStartPolicyV1,
} from '@repo/api-contracts';
import {
  bindDesignRunConversation,
  getDesignRunConversationOwner,
} from '../runtime/designRunConversationOwnership';
import { useDesignApprovalMode } from '../ui/designApprovalMode';
import type {
  CanvasWorkOutcome,
  CanvasWorkRun,
  CanvasSteeringResult,
} from '@/features/canvas-work/canvasWorkRun';
import { resolveDesignRunDraft } from '../ui/designRunComposer';
import type {
  DesignRunSessionStateV2,
  DesignRunSessionV2,
} from '../runtime/designRunSession';
import type { DesignRunWorkspaceUiSnapshotV2 } from '../composition/DesignRunWorkspaceProvider';
import { EMPTY_DESIGN_RUN_DRAFT } from '../ui/designRunDraft';
import type { DesignRunStartInputV2 } from '../ui/types';

/**
 * What the canvas-generation adapter needs from a bound document run.
 *
 * It is the same trio the workspace panel holds, taken as READS so the
 * adapter follows the binding's current snapshot rather than a copy of it.
 */
export interface DesignRunCanvasGenerationSourceV2 {
  readonly session: DesignRunSessionV2;
  getSnapshot(): Pick<
    DesignRunWorkspaceUiSnapshotV2,
    'startReadiness' | 'startOptions' | 'evidence'
  >;
  start(input: DesignRunStartInputV2): boolean | Promise<boolean>;
}

export type DesignRunCanvasGenerationOptions = Readonly<{
  /** How long to wait for the bound document to become startable. */
  readinessTimeoutMs?: number;
}>;

const DEFAULT_READINESS_TIMEOUT_MS = 30_000;

type ForcedTerminal = 'failed' | 'cancelled' | 'timed-out' | 'disconnected';

/** Whether the published start policy admits crystal authoring; absent means it does not. */
function admitsCrystalAuthoring(policy: RunStartPolicyV1): boolean {
  return policy.authoringOptions?.includes('crystal') === true;
}

function startable(phase: DesignRunSessionStateV2['phase']): boolean {
  return phase === 'IDLE' || phase === 'TERMINAL' || phase === 'FAILED';
}

function readinessFailure(
  status: ReturnType<
    DesignRunCanvasGenerationSourceV2['getSnapshot']
  >['startReadiness']['status'],
): CanvasWorkOutcome {
  const code =
    status === 'DOCUMENT_UNAVAILABLE'
      ? 'DOCUMENT_NOT_SYNCED'
      : status === 'POLICY_FAILED'
        ? 'START_POLICY_UNAVAILABLE'
        : status === 'LOADING'
          ? 'START_POLICY_TIMEOUT'
          : 'START_OPTIONS_UNAVAILABLE';
  return {
    kind: 'failed',
    failure: {
      runId: null,
      code,
      // Called only before source.start: this invocation cannot have written.
      canonicalChange: 'none',
      report: {
        completion: 'unverified',
        requirementCoverage: 'unavailable',
        missingRequirements: null,
        visualVerification: 'unavailable',
        resultIds: [],
        diagnosticIds: [code],
        humanReviewRequirementIds: [],
      },
    },
  };
}

/**
 * The run's own ending, in the canvas-work vocabulary.
 *
 * Keep document persistence separate from preview readiness and brief coverage.
 */
function outcomeOf(state: DesignRunSessionStateV2): CanvasWorkOutcome | null {
  const view = state.viewState;
  if (view === null) {
    return state.phase === 'FAILED' ? { kind: 'failed' } : null;
  }
  const report: CanvasWorkReport = boundCanvasWorkReport({
    completion:
      view.outcome?.code === 'PARTIAL_VALID' ? 'partial' : 'unverified',
    requirementCoverage: 'unavailable',
    missingRequirements: null,
    visualVerification: 'unavailable',
    resultIds: [...(view.outcome?.resultIds ?? [])],
    diagnosticIds: [...(view.outcome?.diagnosticIds ?? [])],
    humanReviewRequirementIds: [
      ...(view.outcome?.humanReviewRequirementIds ?? []),
    ],
  });
  if (
    view.authoritativeCommit !== null &&
    view.outcome?.code !== 'LIVE_APPLIED' &&
    view.outcome?.code !== 'CRYSTAL_APPLIED'
  ) {
    return {
      kind: 'committed',
      runId: view.runId,
      transactionId: view.authoritativeCommit.transactionId,
      committedRevision: view.authoritativeCommit.committedRevision,
      report,
    };
  }
  const retained = view.activeCheckpoint?.liveApplication;
  if (retained && state.phase === 'FAILED') {
    return {
      kind: 'committed',
      runId: view.runId,
      transactionId: retained.applicationId,
      committedRevision: String(retained.serverSequence),
      report: { ...report, completion: 'partial' },
    };
  }
  // A crystal run writes each step straight into the document, so a run that
  // stops without its terminal outcome has still persisted the steps observed.
  const lastStep =
    view.authoring === 'crystal' && view.outcome === null
      ? view.steps.at(-1)
      : undefined;
  if (lastStep && state.phase === 'FAILED') {
    return {
      kind: 'committed',
      runId: view.runId,
      committedRevision: String(lastStep.serverSequence),
      report: { ...report, completion: 'partial' },
    };
  }
  const outcome = view.outcome;
  if (outcome === null) {
    return state.phase === 'FAILED' ? { kind: 'failed' } : null;
  }
  switch (outcome.code) {
    case 'LIVE_APPLIED': {
      const application = outcome.canonicalVersionTruth.application;
      return {
        kind: 'committed',
        runId: view.runId,
        transactionId: application.applicationId,
        committedRevision: String(application.serverSequence),
        report: {
          ...report,
          stopReason: outcome.payload.stopReason,
          completion:
            outcome.payload.completion === 'complete'
              ? 'unverified'
              : outcome.payload.completion,
          ...(outcome.payload.verification
            ? canvasWorkVerificationReport(outcome.payload.verification)
            : {}),
          ...(outcome.payload.completion === 'partial'
            ? { completion: 'partial' as const }
            : {}),
        },
      };
    }
    case 'CRYSTAL_APPLIED':
      return {
        kind: 'committed',
        runId: view.runId,
        transactionId: outcome.payload.stateHash,
        committedRevision: String(outcome.payload.lastAppliedServerSequence),
        report: {
          ...report,
          stopReason: outcome.payload.stopReason,
          ...(outcome.payload.stopReason === 'completed'
            ? {}
            : { completion: 'partial' as const }),
        },
      };
    case 'COMMITTED':
      if (
        outcome.payload.kind !== 'DESIGN_COMMIT' ||
        !('committedRevision' in outcome.canonicalVersionTruth)
      )
        return { kind: 'failed' };
      return {
        kind: 'committed',
        runId: view.runId,
        report,
        transactionId: outcome.payload.transactionId,
        committedRevision: outcome.canonicalVersionTruth.committedRevision,
      };
    case 'PREVIEW_READY':
      return { kind: 'preview-ready', runId: view.runId, report };
    case 'PARTIAL_VALID':
      return { kind: 'partial-valid', runId: view.runId, report };
    case 'REJECTED':
    case 'ABSTAINED':
    case 'CANCELLED_NO_COMMIT':
      return { kind: 'cancelled' };
    default:
      return {
        kind: 'failed',
        failure: {
          runId: view.runId,
          code: outcome.code,
          canonicalChange:
            outcome.canonicalVersionTruth &&
            'kind' in outcome.canonicalVersionTruth &&
            outcome.canonicalVersionTruth.kind === 'NOT_STARTED'
              ? 'none'
              : 'unknown',
          report,
        },
      };
  }
}

/**
 * Canvas generation executed by a durable design run.
 *
 * The agent runtime asks the client to generate on the canvas exactly as it
 * always has; this adapter answers by STARTING a server-owned design run for
 * the open document and settling once that run has ended. Everything in
 * between — the projected checkpoint, the choice, the approval, the commit —
 * is the run's, and the client never writes a candidate into the document.
 */
export function createDesignRunCanvasGeneration(
  source: DesignRunCanvasGenerationSourceV2,
  options: DesignRunCanvasGenerationOptions = {},
): CanvasWorkRun {
  const boundScope = { ...source.session.getState().scope };
  let disposed = false;
  const readinessTimeoutMs =
    options.readinessTimeoutMs ?? DEFAULT_READINESS_TIMEOUT_MS;
  let active: {
    stop(reason: ForcedTerminal, cancel?: boolean): Promise<void>;
    runId: string | null;
  } | null = null;

  const waitForReadiness = (signal?: AbortSignal): Promise<boolean> =>
    new Promise((resolve) => {
      const ready = () => {
        const snapshot = source.getSnapshot();
        return (
          snapshot.startReadiness.status === 'READY' &&
          snapshot.startOptions !== null
        );
      };
      if (signal?.aborted) {
        resolve(false);
        return;
      }
      if (ready()) {
        resolve(true);
        return;
      }
      if (source.getSnapshot().startReadiness.status === 'POLICY_FAILED') {
        resolve(false);
        return;
      }
      let done = false;
      const finish = (value: boolean) => {
        if (done) return;
        done = true;
        clearTimeout(timeout);
        clearInterval(poll);
        signal?.removeEventListener('abort', onAbort);
        resolve(value);
      };
      const onAbort = () => finish(false);
      const timeout = setTimeout(() => finish(false), readinessTimeoutMs);
      // The binding publishes through the panel, which this adapter does not
      // subscribe to; a short poll keeps the adapter free of React and of the
      // provider's subscription surface.
      const poll = setInterval(() => {
        if (ready()) finish(true);
        else if (source.getSnapshot().startReadiness.status === 'POLICY_FAILED')
          finish(false);
      }, 100);
      signal?.addEventListener('abort', onAbort, { once: true });
    });

  const awaitingApproval = () =>
    source.session.getState().viewState?.pendingInteraction?.kind ===
    'APPROVAL';
  const cancelActiveRun = async (
    runId: string,
    reason: string,
  ): Promise<void> => {
    const state = source.session.getState();
    if (
      state.phase !== 'ACTIVE' ||
      state.viewState === null ||
      state.viewState.runId !== runId ||
      state.scope.workspaceId !== boundScope.workspaceId ||
      state.scope.documentId !== boundScope.documentId
    )
      return;
    const intent = { kind: 'CANCEL' as const, reason };
    if (!source.session.commandAvailability(intent).enabled) return;
    try {
      await source.session.dispatchCommand(intent);
    } catch {
      // A failed/uncertain command is not proof of cancellation. Keep the
      // owned run observed; session retry retains the same sent command id.
    }
  };

  const dispatchSteering = async (
    userText: string,
    current: DesignRunSessionStateV2,
  ): Promise<CanvasSteeringResult> => {
    const intent = { kind: 'STEER' as const, userText: userText.trim() };
    if (
      !intent.userText ||
      !current.viewState?.allowedCommands.includes('STEER') ||
      !source.session.commandAvailability(intent).enabled
    )
      return 'rejected';
    try {
      const receipt = await source.session.dispatchCommand(intent);
      return receipt.accepted ? 'accepted' : 'rejected';
    } catch {
      // Never reroute an uncertain mutation to a second execution authority.
      return 'rejected';
    }
  };

  return {
    steer: async (userText) => {
      const owned = active;
      const current = source.session.getState();
      if (
        !owned?.runId ||
        owned.runId !== current.viewState?.runId ||
        current.phase !== 'ACTIVE'
      )
        return 'unavailable';
      return dispatchSteering(userText, current);
    },
    steerRestoredOwnedBy: async (conversationId, userText) => {
      const current = source.session.getState();
      const view = current.viewState;
      if (
        disposed ||
        active !== null ||
        current.phase !== 'ACTIVE' ||
        !view ||
        current.runId !== view.runId ||
        current.scope.workspaceId !== boundScope.workspaceId ||
        current.scope.documentId !== boundScope.documentId ||
        view.workspaceId !== boundScope.workspaceId ||
        view.documentId !== boundScope.documentId ||
        getDesignRunConversationOwner(source.session, view.runId) !==
          conversationId
      )
        return 'unavailable';
      return dispatchSteering(userText, current);
    },
    execute: async ({
      invocationId,
      rootRunId,
      prompt,
      model,
      conversationId,
      canvasTargetId,
      authoringMode,
      signal,
    }) => {
      if (disposed) return { kind: 'disconnected' };
      if (active !== null) return { kind: 'failed' };
      const approvalMode = useDesignApprovalMode.getState().preferred;
      const previousRunId = source.session.getState().viewState?.runId;
      let ownedRunId: string | undefined;
      if (signal?.aborted) return { kind: 'cancelled' };
      const admission = new AbortController();
      let starting = false;
      let forced: ForcedTerminal | null = null;
      let cancelOnStop = false;
      let cancelRequested = false;
      let cancellation: Promise<void> | null = null;
      let settled = false;
      let unsubscribe = () => {};
      let settle!: (value: CanvasWorkOutcome) => void;
      const cancelOwnedRun = () => {
        if (
          !ownedRunId ||
          !cancelOnStop ||
          cancelRequested ||
          (forced === 'disconnected' && awaitingApproval())
        )
          return;
        cancelRequested = true;
        cancellation = cancelActiveRun(
          ownedRunId,
          'The agent stopped this canvas work.',
        );
      };
      const stop = (
        reason: ForcedTerminal,
        cancel = reason !== 'disconnected',
      ) => {
        if (settled) return Promise.resolve();
        if (!cancel) forced = reason;
        else forced ??= reason;
        // Explicit Stop retains cancellation intent through admission. View or
        // transport disposal detaches without cancelling a late accepted run.
        cancelOnStop ||= cancel || (starting && reason !== 'disconnected');
        admission.abort(reason);
        cancelOwnedRun();
        if (!starting && (!cancel || forced !== 'cancelled' || !ownedRunId))
          settle({ kind: cancel ? forced : reason });
        return forced === 'cancelled'
          ? outcome.then(() => undefined)
          : (cancellation ?? Promise.resolve());
      };
      const onAbort = () => {
        const reason = signal?.reason;
        void stop(
          reason === 'disconnected' ||
            reason === 'failed' ||
            reason === 'timed-out'
            ? reason
            : 'cancelled',
        );
      };
      const outcome = new Promise<CanvasWorkOutcome>((resolve) => {
        settle = (value) => {
          if (settled) return;
          settled = true;
          unsubscribe();
          signal?.removeEventListener('abort', onAbort);
          active = null;
          if (ownedRunId) useDesignApprovalMode.getState().forget(ownedRunId);
          const state = source.session.getState();
          const retained =
            ownedRunId &&
            state.viewState?.runId === ownedRunId &&
            ['failed', 'cancelled', 'timed-out', 'disconnected'].includes(
              value.kind,
            )
              ? outcomeOf({ ...state, phase: 'FAILED' })
              : null;
          resolve(retained?.kind === 'committed' ? retained : value);
        };
        active = { stop, runId: null };
      });
      signal?.addEventListener('abort', onAbort, { once: true });
      if (
        !(await waitForReadiness(admission.signal)) ||
        admission.signal.aborted
      ) {
        settle(
          forced
            ? { kind: forced }
            : readinessFailure(source.getSnapshot().startReadiness.status),
        );
        return outcome;
      }
      const snapshot = source.getSnapshot();
      if (!snapshot.startOptions?.policy.autonomyOptions.includes('DRAFT')) {
        settle({ kind: 'failed' });
        return outcome;
      }
      const draft = resolveDesignRunDraft(
        { ...EMPTY_DESIGN_RUN_DRAFT, prompt, autonomy: 'DRAFT' },
        snapshot.startOptions,
      );
      const destination = snapshot.startOptions.destinations.find(
        (item) => item.optionId === draft.destinationId,
      );
      if (
        !destination ||
        !draft.autonomy ||
        !draft.latencyPriority ||
        !draft.requestedDiversity ||
        !draft.explanationDepth ||
        !startable(source.session.getState().phase)
      ) {
        settle({ kind: 'failed' });
        return outcome;
      }
      // The run may end before `start` returns (a rejection that lands during
      // the await), so every path settles through the closure, never through
      // the slot that ending has already cleared.
      const observe = () => {
        const current = source.session.getState();
        const runId = current.viewState?.runId;
        if (
          !settled &&
          current.phase === 'ACTIVE' &&
          runId &&
          runId !== previousRunId &&
          (!ownedRunId || ownedRunId === runId)
        ) {
          ownedRunId = runId;
          if (active) active.runId = runId;
          if (conversationId)
            bindDesignRunConversation(
              source.session,
              runId,
              conversationId,
              rootRunId,
            );
          useDesignApprovalMode.getState().bind(runId, approvalMode);
          cancelOwnedRun();
        }
        if (ownedRunId && runId !== ownedRunId) return;
        if (runId === previousRunId) return;
        const ending = outcomeOf(current);
        if (ending !== null) settle(ending);
      };
      unsubscribe = source.session.subscribe(observe);
      starting = true;
      try {
        const accepted = await source.start({
          ...(invocationId && rootRunId && conversationId
            ? { canvasInvocation: { invocationId, rootRunId, conversationId } }
            : {}),
          prompt: draft.prompt.trim(),
          ...(authoringMode ? { authoringMode } : {}),
          requestedModel: model,
          ...(canvasTargetId ? { logicalPageId: canvasTargetId } : {}),
          applicationMode: approvalMode === 'full' ? 'LIVE' : 'REVIEW',
          // Canvas work from the conversation authors `.crystal` patches
          // wherever the deployment admits them (the server then ignores
          // `applicationMode`); elsewhere it is a candidate run, routed to
          // the requested model like every run before crystal authoring.
          ...(admitsCrystalAuthoring(snapshot.startOptions.policy)
            ? { authoring: 'crystal' as const }
            : {}),
          destination: destination.destination,
          evidenceIds: snapshot.evidence.selected.map(
            (item) => item.evidenceId,
          ),
          autonomy: draft.autonomy as DesignRunStartInputV2['autonomy'],
          latencyPriority:
            draft.latencyPriority as DesignRunStartInputV2['latencyPriority'],
          requestedDiversity:
            approvalMode === 'full'
              ? 'NONE'
              : (draft.requestedDiversity as DesignRunStartInputV2['requestedDiversity']),
          explanationDepth:
            draft.explanationDepth as DesignRunStartInputV2['explanationDepth'],
        });
        if (!accepted) settle({ kind: forced ?? 'failed' });
      } catch {
        settle({ kind: forced ?? 'failed' });
      } finally {
        starting = false;
      }
      observe();
      if (forced !== null) {
        cancelOwnedRun();
        await cancellation;
        if (forced !== 'cancelled' || !ownedRunId) settle({ kind: forced });
      }
      return outcome;
    },
    terminate: (reason) => {
      if (active === null) return false;
      void active.stop(reason);
      return true;
    },
    reset: async () => {
      if (active === null) return;
      await active.stop('cancelled');
    },
    dispose: async () => {
      disposed = true;
      if (active === null) return;
      await active.stop('disconnected', false);
    },
  };
}
