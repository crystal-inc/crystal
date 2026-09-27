import type { RunStatusV1 } from '@repo/api-contracts';
import type { DesignRunViewStateV2 } from '../runtime/designRunReducer';
import type {
  DesignRunCanonicalSyncStatusV2,
  DesignRunSurfaceV2,
} from './types';

const STATUS_SURFACES = {
  CREATED: { stage: 'Created', primaryAction: 'Prepare the run' },
  AUTHORIZING: {
    stage: 'Authorizing',
    primaryAction: 'Check request permissions',
  },
  NORMALIZING_INTENT: {
    stage: 'Understanding request',
    primaryAction: 'Review normalized intent',
  },
  AWAITING_CLARIFICATION: {
    stage: 'Clarification needed',
    primaryAction: 'Answer clarification',
  },
  ACQUIRING_CONTEXT: {
    stage: 'Inspecting evidence',
    primaryAction: 'Review request evidence',
  },
  PLANNING: { stage: 'Planning', primaryAction: 'Review design direction' },
  GENERATING: {
    stage: 'Generating',
    primaryAction: 'Wait for a candidate',
  },
  COMPILING: {
    stage: 'Compiling',
    primaryAction: 'Wait for a semantic patch',
  },
  VALIDATING: {
    stage: 'Validating',
    primaryAction: 'Inspect validation details',
  },
  PREVIEWING: {
    stage: 'Preparing preview',
    primaryAction: 'Review the latest checkpoint',
  },
  AWAITING_SELECTION: {
    stage: 'Candidate selection',
    primaryAction: 'Select a candidate',
  },
  AWAITING_MANUAL_REVIEW: {
    stage: 'Manual review required',
    primaryAction: 'Review unknowns',
  },
  AWAITING_APPROVAL: {
    stage: 'Approval required',
    primaryAction: 'Review exact approval bindings',
  },
  PAUSE_REQUESTED: {
    stage: 'Pause requested',
    primaryAction: 'Wait for the pause receipt',
  },
  PAUSED: { stage: 'Paused', primaryAction: 'Resume the run' },
  REBASING: {
    stage: 'Rebasing',
    primaryAction: 'Review the rebased candidate',
  },
  CONFLICT: { stage: 'Conflict', primaryAction: 'Resolve the conflict' },
  READY_TO_COMMIT: {
    stage: 'Ready to commit',
    primaryAction: 'Wait for the commit permit',
  },
  COMMITTING: {
    stage: 'Committing',
    primaryAction: 'Wait for the authoritative receipt',
  },
  RECONCILING: {
    stage: 'Reconciling',
    primaryAction: 'Verify persistence',
  },
} satisfies Record<
  RunStatusV1,
  Readonly<{ stage: string; primaryAction: string }>
>;

function outcomeLabel(state: DesignRunViewStateV2): string | null {
  const outcome = state.outcome;
  if (outcome === null) return null;

  if (
    state.authoritativeCommit !== null &&
    outcome.code === 'CANCELLED_NO_COMMIT'
  ) {
    return 'Commit persisted · cancellation arrived after commit';
  }

  switch (outcome.code) {
    case 'LIVE_APPLIED':
    case 'CRYSTAL_APPLIED':
      return outcome.payload.stopReason === 'completed'
        ? 'Design saved to canvas'
        : 'Work stopped · saved layers retained';
    case 'COMMITTED':
      return 'Committed';
    case 'PREVIEW_READY':
      return 'Preview ready · canonical document unchanged';
    case 'PARTIAL_VALID':
      return 'Partially valid · review retained candidates';
    case 'REJECTED':
      return 'Rejected · canonical document unchanged';
    case 'ABSTAINED':
      return 'Abstained · evidence was insufficient';
    case 'CANCELLED_NO_COMMIT':
      return 'Cancelled before canonical commit';
    case 'CONFLICT_OPEN':
      return 'Conflict remains open';
    case 'BLOCKED':
      return 'Blocked · inspect named blockers';
    case 'FAILED_NO_COMMIT':
      return 'Failed before canonical commit';
    case 'NEEDS_CONTEXT':
      return 'More context required';
    case 'INDETERMINATE':
      return 'reconciliationReceiptIds' in outcome.canonicalVersionTruth
        ? 'Persistence unknown · reconciling'
        : outcome.derivedCanonicalVersionChanged === true
          ? 'Commit persisted · terminal result indeterminate'
          : 'Run result indeterminate · canonical document unchanged';
    case 'BRIDGE_PARTIAL':
      return 'Partially completed across resources';
    default:
      return assertNever(outcome);
  }
}

function rollbackLabel(state: DesignRunViewStateV2): string | null {
  const rollback = state.rollback;
  if (rollback === null) return null;
  if (rollback.kind === 'PENDING') return 'Rollback pending';

  switch (rollback.result.kind) {
    case 'COMMITTED':
      return 'Rollback committed';
    case 'PARTIAL_COMPENSATION':
      return 'Rollback partially compensated · residual effects remain';
    case 'CONFLICT':
      return 'Rollback conflict';
    case 'IMPOSSIBLE':
      return 'Rollback impossible · irreversible effects remain';
    case 'INDETERMINATE':
      return 'Rollback result indeterminate · reconciling';
    case 'ALREADY_REVERSED':
      return 'Already reversed';
    case 'DENIED':
      return 'Rollback denied';
    default:
      return assertNever(rollback.result);
  }
}

function canonicalTruth(
  state: DesignRunViewStateV2,
  syncStatus: DesignRunCanonicalSyncStatusV2,
): string {
  if (
    state.outcome?.code === 'INDETERMINATE' &&
    'reconciliationReceiptIds' in state.outcome.canonicalVersionTruth
  ) {
    return 'Canonical persistence unknown · reconciling';
  }
  if (
    state.outcome?.code === 'LIVE_APPLIED' ||
    state.outcome?.code === 'CRYSTAL_APPLIED' ||
    state.activeCheckpoint?.liveApplication
  )
    return 'Layers saved to the document';
  const persisted =
    state.authoritativeCommit !== null ||
    state.outcome?.derivedCanonicalVersionChanged === true;
  if (persisted) {
    if (syncStatus === 'SYNCED') return 'Committed and synced';
    if (syncStatus === 'SYNCING') {
      return 'Commit persisted · syncing canonical document';
    }
    return 'Commit persisted · sync status unknown';
  }
  if (state.activeCheckpoint !== null) {
    return 'Draft checkpoint — not canonical';
  }
  return 'Draft work — not canonical';
}

function primaryAction(
  state: DesignRunViewStateV2,
  statusAction: string,
  syncStatus: DesignRunCanonicalSyncStatusV2,
): string {
  if (state.rollback?.kind === 'PENDING') {
    return 'Wait for rollback result';
  }
  if (
    state.outcome?.code === 'INDETERMINATE' &&
    'reconciliationReceiptIds' in state.outcome.canonicalVersionTruth
  ) {
    return 'Reconnect and reconcile';
  }
  if (state.rollback?.kind === 'RESULT') {
    switch (state.rollback.result.kind) {
      case 'CONFLICT':
        return 'Review rollback conflict';
      case 'PARTIAL_COMPENSATION':
      case 'IMPOSSIBLE':
        return 'Review residual effects';
      case 'INDETERMINATE':
        return 'Reconnect and reconcile rollback';
      case 'COMMITTED':
      case 'ALREADY_REVERSED':
      case 'DENIED':
        return 'Review rollback result';
      default:
        return assertNever(state.rollback.result);
    }
  }
  const outcome = state.outcome;
  if (outcome !== null) {
    if (
      outcome.code === 'CANCELLED_NO_COMMIT' &&
      state.authoritativeCommit !== null
    ) {
      return 'Review rollback options';
    }
    switch (outcome.code) {
      case 'LIVE_APPLIED':
      case 'CRYSTAL_APPLIED':
        return 'Continue editing saved layers';
      case 'COMMITTED':
        return syncStatus === 'SYNCED'
          ? 'Review canonical design'
          : syncStatus === 'SYNCING'
            ? 'Wait for canonical synchronization'
            : 'Verify canonical synchronization';
      case 'PREVIEW_READY':
        return 'Review preview';
      case 'PARTIAL_VALID':
        return 'Review retained candidates';
      case 'REJECTED':
      case 'ABSTAINED':
      case 'CANCELLED_NO_COMMIT':
      case 'FAILED_NO_COMMIT':
        return 'Start a new run';
      case 'CONFLICT_OPEN':
        return 'Resolve the conflict';
      case 'BLOCKED':
        return 'Inspect named blockers';
      case 'NEEDS_CONTEXT':
        return 'Provide request context';
      case 'INDETERMINATE':
        return outcome.derivedCanonicalVersionChanged === true
          ? 'Review persisted commit and reconcile'
          : 'Review indeterminate result';
      case 'BRIDGE_PARTIAL':
        return 'Review partial cross-resource result';
      default:
        return assertNever(outcome);
    }
  }
  return statusAction;
}

export function projectDesignRunSurface(
  state: DesignRunViewStateV2,
  syncStatus: DesignRunCanonicalSyncStatusV2,
): DesignRunSurfaceV2 {
  const status = STATUS_SURFACES[state.status];
  const presenceStage =
    state.activity.stage === null
      ? 'Stage not provided'
      : STATUS_SURFACES[state.activity.stage].stage;
  const scope = state.activity.scope ?? 'Scope not provided';

  return Object.freeze({
    durableStatus: state.status,
    stage: status.stage,
    activity: state.activity.fresh
      ? `${presenceStage} · ${scope}`
      : `No fresh activity · ${scope}`,
    activityFresh: state.activity.fresh,
    canonicalTruth: canonicalTruth(state, syncStatus),
    checkpoint:
      state.activeCheckpoint === null
        ? 'No stable checkpoint yet'
        : `Stable checkpoint ${state.activeCheckpoint.checkpointId} · sequence ${state.activeCheckpoint.sequence}`,
    primaryAction: primaryAction(state, status.primaryAction, syncStatus),
    terminal: outcomeLabel(state),
    rollback: rollbackLabel(state),
  });
}

function assertNever(value: never): never {
  throw new Error(`Unhandled design run truth: ${JSON.stringify(value)}`);
}
