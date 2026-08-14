import type {
  AssistedDraftActionV1,
  AssistedDraftRunSignalV1,
  AssistedDraftStageV1,
  AssistedDraftStateV1,
} from './contracts';

/**
 * The attended loop, as a pure reducer.
 *
 * Design §4: brief → generating → attest → committed | rejected. The reducer is where the loop's
 * shape is ENFORCED rather than merely intended:
 *
 *  - no transition produces a second candidate, because no transition leads back into `generating`
 *    except from `brief`, and reaching `brief` from a terminal state requires a new description;
 *  - `placement-requested` carries the render hash the user was actually looking at, and a mismatch
 *    rejects rather than reconciles;
 *  - the observed stage only ever comes from a signal, so it cannot advance on its own.
 *
 * Unhandled (state, action) pairs return the state unchanged. That is deliberate: a stray late
 * response — a progress tick that lands after the candidate, a second placement click — must be
 * inert, not an error the user has to understand.
 */

export const INITIAL_ASSISTED_DRAFT_STATE: AssistedDraftStateV1 = Object.freeze({
  kind: 'checking',
});

/**
 * The only stage mapping there is.
 *
 * §21's rule against fabricated progress means the answer for "we cannot tell" is `null`, not the
 * next plausible step. A terminal run has no stage — whatever it produced is about to arrive.
 */
export function observedStage(
  signal: AssistedDraftRunSignalV1,
): AssistedDraftStageV1 | null {
  if (signal.runState === 'terminal') return null;
  if (signal.runState === 'queued') return 'preparing';
  return signal.planStarted ? 'drafting' : 'preparing';
}

/**
 * Two descriptions are the same request when they differ only in case, padding, or runs of
 * whitespace. Mirrors the server's brief normalization: every difference we refuse to normalize is a
 * way to obtain a second candidate by typing a space.
 */
export function normalizeBrief(brief: string): string {
  return brief
    .normalize('NFC')
    .replace(/\s+/gu, ' ')
    .trim()
    .toLocaleLowerCase('en-US');
}

export function isSameBrief(left: string, right: string): boolean {
  return normalizeBrief(left) === normalizeBrief(right);
}

export function assistedDraftReducer(
  state: AssistedDraftStateV1,
  action: AssistedDraftActionV1,
): AssistedDraftStateV1 {
  switch (action.kind) {
    case 'availability-resolved':
      if (state.kind !== 'checking') return state;
      return action.available
        ? Object.freeze({
            kind: 'brief' as const,
            retentionConsented: action.retentionConsented,
            previousBrief: null,
            repeatRefused: false,
          })
        : Object.freeze({ kind: 'unavailable' as const });

    case 'brief-submitted': {
      if (state.kind !== 'brief') return state;
      if (normalizeBrief(action.brief).length === 0) return state;
      // The one-candidate rule, at the only place a user can press against it. Resubmitting the
      // description that produced the previous draft is a retry, and a retry is a second candidate.
      if (
        state.previousBrief !== null &&
        isSameBrief(action.brief, state.previousBrief)
      ) {
        return Object.freeze({ ...state, repeatRefused: true });
      }
      return Object.freeze({
        kind: 'generating' as const,
        brief: action.brief,
        retentionConsented: state.retentionConsented,
        observedStage: null,
      });
    }

    case 'progress-observed':
      if (state.kind !== 'generating') return state;
      return Object.freeze({
        ...state,
        observedStage: observedStage(action.signal),
      });

    case 'candidate-ready':
      if (state.kind !== 'generating') return state;
      return Object.freeze({
        kind: 'attest' as const,
        brief: state.brief,
        retentionConsented: state.retentionConsented,
        candidate: action.candidate,
        commitInFlight: false,
      });

    case 'generation-failed':
      if (state.kind !== 'generating') return state;
      return Object.freeze({
        kind: 'rejected' as const,
        brief: state.brief,
        retentionConsented: state.retentionConsented,
        reason: 'generation-failed' as const,
      });

    case 'generation-blocked':
      if (state.kind !== 'generating') return state;
      return Object.freeze({
        kind: 'rejected' as const,
        brief: state.brief,
        retentionConsented: state.retentionConsented,
        reason: 'blocked' as const,
      });

    case 'draft-declined':
      if (state.kind !== 'attest' || state.commitInFlight) return state;
      return Object.freeze({
        kind: 'rejected' as const,
        brief: state.brief,
        retentionConsented: state.retentionConsented,
        reason: 'declined' as const,
      });

    case 'placement-requested': {
      if (state.kind !== 'attest' || state.commitInFlight) return state;
      // Design §4: the decision is "bound to the exact canonical render hash". If what the surface
      // holds is not what the request was raised against, the human attested to something else, and
      // reconciling would place a draft nobody agreed to.
      if (action.canonicalRenderHash !== state.candidate.canonicalRenderHash) {
        return Object.freeze({
          kind: 'rejected' as const,
          brief: state.brief,
          retentionConsented: state.retentionConsented,
          reason: 'render-mismatch' as const,
        });
      }
      return Object.freeze({ ...state, commitInFlight: true });
    }

    case 'placement-succeeded':
      if (state.kind !== 'attest' || !state.commitInFlight) return state;
      return Object.freeze({
        kind: 'committed' as const,
        brief: state.brief,
        retentionConsented: state.retentionConsented,
        candidate: state.candidate,
      });

    case 'placement-refused':
      if (state.kind !== 'attest' || !state.commitInFlight) return state;
      return Object.freeze({
        kind: 'rejected' as const,
        brief: state.brief,
        retentionConsented: state.retentionConsented,
        reason: 'commit-refused' as const,
      });

    case 'new-draft-requested':
      if (state.kind !== 'committed' && state.kind !== 'rejected') return state;
      // The previous description is carried forward so that resubmitting it can be refused. This is
      // the whole mechanism behind "the surface must not present it as try again with the same
      // request".
      return Object.freeze({
        kind: 'brief' as const,
        retentionConsented: state.retentionConsented,
        previousBrief: state.brief,
        repeatRefused: false,
      });
  }
}
