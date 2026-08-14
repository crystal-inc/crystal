import { useCallback, useRef, useState } from 'react';
import { useMountEffect } from '@repo/shared/react';
import {
  INITIAL_ASSISTED_DRAFT_STATE,
  assistedDraftReducer,
} from './assistedDraftMachine';
import {
  ASSISTED_DRAFT_OUTCOME_FOR_REJECTION,
  type AssistedDraftActionV1,
  type AssistedDraftGatewayV1,
  type AssistedDraftStateV1,
} from './contracts';

/**
 * Drives the pure loop against a gateway.
 *
 * The hook computes the next state with the reducer BEFORE dispatching, so every side effect is
 * conditioned on a transition that actually happened. That is what keeps the one-candidate rule
 * intact under a fast second click: a `brief-submitted` that the reducer refuses (same description)
 * or ignores (wrong state) leaves `next.kind` unchanged, and no generation is started.
 *
 * There is no polling timer and no optimistic stage advance. Progress reaches the surface only
 * through `onSignal`, which the gateway emits when it has genuinely observed the run move (§21).
 */
export function useAssistedDraft(gateway: AssistedDraftGatewayV1): Readonly<{
  state: AssistedDraftStateV1;
  onAction: (action: AssistedDraftActionV1) => void;
}> {
  const [state, setState] = useState<AssistedDraftStateV1>(
    INITIAL_ASSISTED_DRAFT_STATE,
  );
  const stateRef = useRef(state);

  const send = useCallback(
    (action: AssistedDraftActionV1) => {
      const previous = stateRef.current;
      const next = assistedDraftReducer(previous, action);
      stateRef.current = next;
      setState(next);
      return { previous, next };
    },
    [setState],
  );

  useMountEffect(() => {
    void (async () => {
      const availability = await gateway.readAvailability();
      send({
        kind: 'availability-resolved',
        available: availability.available,
        retentionConsented: availability.retentionConsented,
      });
    })();
  });

  const onAction = useCallback(
    (action: AssistedDraftActionV1) => {
      const { next } = send(action);

      if (action.kind === 'brief-submitted' && next.kind === 'generating') {
        void (async () => {
          const result = await gateway.produceDraft(next.brief, (signal) => {
            send({ kind: 'progress-observed', signal });
          });
          if (result.kind === 'candidate') {
            send({ kind: 'candidate-ready', candidate: result.candidate });
            return;
          }
          const outcome = send(
            result.kind === 'blocked'
              ? { kind: 'generation-blocked' }
              : { kind: 'generation-failed' },
          ).next;
          if (outcome.kind === 'rejected') {
            void gateway.recordOutcome({
              draftId: null,
              outcome: ASSISTED_DRAFT_OUTCOME_FOR_REJECTION[outcome.reason],
            });
          }
        })();
        return;
      }

      if (action.kind === 'placement-requested') {
        if (next.kind === 'attest' && next.commitInFlight) {
          const { draftId, canonicalRenderHash } = next.candidate;
          void (async () => {
            const placement = await gateway.place({
              draftId,
              canonicalRenderHash,
            });
            const settled = send(
              placement.placed
                ? { kind: 'placement-succeeded' }
                : { kind: 'placement-refused' },
            ).next;
            void gateway.recordOutcome({
              draftId,
              outcome:
                settled.kind === 'committed'
                  ? 'committed'
                  : settled.kind === 'rejected'
                    ? ASSISTED_DRAFT_OUTCOME_FOR_REJECTION[settled.reason]
                    : 'abandoned',
            });
          })();
          return;
        }
        // The reducer refused the placement because the render moved under the decision. Nothing was
        // committed, and the observation says so.
        if (next.kind === 'rejected') {
          void gateway.recordOutcome({
            draftId: null,
            outcome: ASSISTED_DRAFT_OUTCOME_FOR_REJECTION[next.reason],
          });
        }
        return;
      }

      if (action.kind === 'draft-declined' && next.kind === 'rejected') {
        void gateway.recordOutcome({
          draftId: null,
          outcome: ASSISTED_DRAFT_OUTCOME_FOR_REJECTION[next.reason],
        });
      }
    },
    [gateway, send],
  );

  return { state, onAction };
}
