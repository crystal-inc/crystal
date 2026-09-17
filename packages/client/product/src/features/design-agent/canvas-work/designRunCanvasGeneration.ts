import type {
  CanvasGenerationOutcome,
  CanvasGenerationRun,
} from '@/features/canvas-work/canvasGenerationRun';
import { resolveDesignRunDraft } from '../designRunComposer';
import type {
  DesignRunSessionStateV2,
  DesignRunSessionV2,
} from '../designRunSession';
import type { DesignRunWorkspaceUiSnapshotV2 } from '../DesignRunWorkspaceProvider';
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

function startable(phase: DesignRunSessionStateV2['phase']): boolean {
  return phase === 'IDLE' || phase === 'TERMINAL' || phase === 'FAILED';
}

/**
 * The run's own ending, in the canvas-work vocabulary.
 *
 * A server commit is the design applied; a preview that was never committed is
 * still work the agent completed — the person decided against applying it, or
 * asked only for suggestions. Anything the run could not finish is `failed`.
 */
function outcomeOf(
  state: DesignRunSessionStateV2,
): CanvasGenerationOutcome | null {
  const view = state.viewState;
  if (view === null) {
    return state.phase === 'FAILED' ? { kind: 'failed' } : null;
  }
  if (view.authoritativeCommit !== null) {
    return {
      kind: 'committed',
      runId: view.runId,
      transactionId: view.authoritativeCommit.transactionId,
      committedRevision: view.authoritativeCommit.committedRevision,
    };
  }
  const outcome = view.outcome;
  if (outcome === null) {
    return state.phase === 'FAILED' ? { kind: 'failed' } : null;
  }
  switch (outcome.code) {
    case 'COMMITTED':
      return { kind: 'committed', runId: view.runId };
    case 'PREVIEW_READY':
    case 'PARTIAL_VALID':
      return { kind: 'committed', runId: view.runId };
    case 'REJECTED':
    case 'ABSTAINED':
    case 'CANCELLED_NO_COMMIT':
      return { kind: 'cancelled' };
    default:
      return { kind: 'failed' };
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
): CanvasGenerationRun {
  const readinessTimeoutMs =
    options.readinessTimeoutMs ?? DEFAULT_READINESS_TIMEOUT_MS;
  let active: Readonly<{
    settle(outcome: CanvasGenerationOutcome): void;
    forced: ForcedTerminal | null;
  }> | null = null;

  const waitForReadiness = (signal?: AbortSignal): Promise<boolean> =>
    new Promise((resolve) => {
      const ready = () => {
        const snapshot = source.getSnapshot();
        return (
          snapshot.startReadiness.status === 'READY' &&
          snapshot.startOptions !== null
        );
      };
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
  const cancelActiveRun = async (reason: string): Promise<void> => {
    const state = source.session.getState();
    if (state.phase !== 'ACTIVE' || state.viewState === null) return;
    const intent = { kind: 'CANCEL' as const, reason };
    if (!source.session.commandAvailability(intent).enabled) return;
    try {
      await source.session.dispatchCommand(intent);
    } catch {
      // The settle path reads the session's own ending; a cancel that could
      // not be sent leaves the run to end on its own terms.
    }
  };

  return {
    execute: async ({ prompt, signal }) => {
      if (active !== null) return { kind: 'failed' };
      if (signal?.aborted) return { kind: 'cancelled' };
      if (!(await waitForReadiness(signal))) {
        return { kind: signal?.aborted ? 'cancelled' : 'failed' };
      }
      const snapshot = source.getSnapshot();
      const draft = resolveDesignRunDraft(
        { ...EMPTY_DESIGN_RUN_DRAFT, prompt },
        snapshot.startOptions,
      );
      const destination = snapshot.startOptions?.destinations.find(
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
        return { kind: 'failed' };
      }
      let settled = false;
      let settle!: (value: CanvasGenerationOutcome) => void;
      const outcome = new Promise<CanvasGenerationOutcome>((resolve) => {
        settle = (value) => {
          if (settled) return;
          settled = true;
          unsubscribe();
          signal?.removeEventListener('abort', onAbort);
          active = null;
          resolve(value);
        };
        active = { forced: null, settle };
      });
      // The run may end before `start` returns (a rejection that lands during
      // the await), so every path settles through the closure, never through
      // the slot that ending has already cleared.
      const observe = () => {
        const ending = outcomeOf(source.session.getState());
        if (ending !== null) settle(ending);
      };
      const unsubscribe = source.session.subscribe(observe);
      const onAbort = () => {
        // The proposal belongs to the document once it awaits a human decision.
        // Closing the agent's transport must not reject it on the person's behalf.
        if (signal?.reason !== 'disconnected' || !awaitingApproval())
          void cancelActiveRun('The agent stopped this canvas work.');
        settle({ kind: 'cancelled' });
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      try {
        const accepted = await source.start({
          prompt: draft.prompt.trim(),
          destination: destination.destination,
          evidenceIds: snapshot.evidence.selected.map(
            (item) => item.evidenceId,
          ),
          autonomy: draft.autonomy as DesignRunStartInputV2['autonomy'],
          latencyPriority:
            draft.latencyPriority as DesignRunStartInputV2['latencyPriority'],
          requestedDiversity:
            draft.requestedDiversity as DesignRunStartInputV2['requestedDiversity'],
          explanationDepth:
            draft.explanationDepth as DesignRunStartInputV2['explanationDepth'],
        });
        if (!accepted) settle({ kind: 'failed' });
      } catch {
        settle({ kind: 'failed' });
      }
      observe();
      return outcome;
    },
    terminate: (reason) => {
      if (active === null) return false;
      const run = active;
      if (reason !== 'disconnected' || !awaitingApproval())
        void cancelActiveRun(
          reason === 'cancelled'
            ? 'The agent stopped this canvas work.'
            : `The agent's canvas work ended: ${reason}.`,
        );
      run.settle({ kind: reason });
      return true;
    },
    reset: async () => {
      if (active === null) return;
      const run = active;
      await cancelActiveRun('The editor was reset.');
      run.settle({ kind: 'cancelled' });
    },
    dispose: async () => {
      if (active === null) return;
      active.settle({ kind: 'disconnected' });
    },
  };
}
