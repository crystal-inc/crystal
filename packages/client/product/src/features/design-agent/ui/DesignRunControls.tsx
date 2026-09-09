import { useState } from 'react';
import type { RunCommandKindV1 } from '@repo/api-contracts';
import type { ReviewArtifactRefsV1 } from '@repo/api-contracts';
import type { DesignRunViewStateV2 } from '../designRunReducer';
import type {
  DesignRunCommandAvailabilityV2,
  DesignRunCommandIntentV2,
} from '../designRunSession';
import { designRunApprovalReviewGate } from './reviewArtifactState';
import type { DesignRunReviewDataV2 } from './types';

export interface DesignRunControlsProps {
  view: DesignRunViewStateV2;
  allowedCommands: ReadonlySet<RunCommandKindV1>;
  review: DesignRunReviewDataV2 | null;
  reviewArtifacts: ReviewArtifactRefsV1 | null;
  disabled: boolean;
  dispatch(intent: DesignRunCommandIntentV2): Promise<void>;
  availability(
    intent: DesignRunCommandIntentV2,
  ): DesignRunCommandAvailabilityV2;
}

function ControlButton({
  label,
  disabled,
  unavailableReason,
  onClick,
}: Readonly<{
  label: string;
  disabled: boolean;
  unavailableReason?: string;
  onClick(): void;
}>) {
  return (
    <button
      type='button'
      aria-label={label}
      disabled={disabled || unavailableReason !== undefined}
      title={unavailableReason}
      onClick={onClick}
      className='rounded border border-app-line px-2 py-1 text-label focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-50'
    >
      {label}
    </button>
  );
}

export function DesignRunControls({
  view,
  allowedCommands,
  review,
  reviewArtifacts,
  disabled,
  dispatch,
  availability,
}: DesignRunControlsProps) {
  const [steerText, setSteerText] = useState('');
  const [confirmation, setConfirmation] = useState<
    'CANCEL' | 'REJECT' | 'ROLLBACK' | null
  >(null);
  const showsAny = [
    'STEER',
    'PAUSE',
    'RESUME',
    'CANCEL',
    'RECONNECT',
    'TAKE_OVER',
    'REJECT',
    'APPROVE',
    'APPROVE_WITH_LIMITS',
    'REAUTHORIZE',
    'REQUEST_ROLLBACK',
  ].some((kind) => allowedCommands.has(kind as RunCommandKindV1));
  if (!showsAny) return null;

  // Approval is a statement about facts the approver was shown. A review fact
  // the server did not publish blocks it by name; local availability can only
  // ever remove a command, never add one.
  const approvalGate = designRunApprovalReviewGate(reviewArtifacts);
  const approvalBlockedReason = approvalGate.approvable
    ? undefined
    : approvalGate.reason;

  const bindingReason = (intent: DesignRunCommandIntentV2) => {
    const result = availability(intent);
    return result.enabled ? undefined : result.reason;
  };

  return (
    <section
      aria-label='Design run controls'
      className='space-y-2 rounded-md border border-app-line px-3 py-2'
    >
      <h3 className='text-label font-medium text-foreground'>Run controls</h3>

      {allowedCommands.has('STEER') ? (
        <div className='flex items-end gap-2'>
          <label className='grow text-label'>
            Steer the active run
            <textarea
              aria-label='Steering instruction'
              value={steerText}
              disabled={disabled}
              onChange={(event) => setSteerText(event.currentTarget.value)}
              className='mt-1 block min-h-16 w-full rounded border border-app-line bg-app-surface p-2 focus-visible:outline-2 focus-visible:outline-primary'
            />
          </label>
          <ControlButton
            label='Send steering instruction'
            disabled={disabled || steerText.trim().length === 0}
            unavailableReason={bindingReason({
              kind: 'STEER',
              userText: steerText.trim() || 'binding check',
            })}
            onClick={() => {
              const userText = steerText.trim();
              if (userText.length === 0) return;
              setSteerText('');
              void dispatch({ kind: 'STEER', userText });
            }}
          />
        </div>
      ) : null}

      <div className='flex flex-wrap gap-2'>
        {allowedCommands.has('PAUSE') ? (
          <ControlButton
            label='Pause design run'
            disabled={disabled}
            unavailableReason={bindingReason({
              kind: 'PAUSE',
              reason: 'Paused by the user',
            })}
            onClick={() =>
              void dispatch({
                kind: 'PAUSE',
                reason: 'Paused by the user',
              })
            }
          />
        ) : null}
        {allowedCommands.has('RESUME') ? (
          <ControlButton
            label='Resume design run'
            disabled={disabled}
            unavailableReason={bindingReason({ kind: 'RESUME' })}
            onClick={() => void dispatch({ kind: 'RESUME' })}
          />
        ) : null}
        {allowedCommands.has('RECONNECT') ? (
          <ControlButton
            label='Reconnect design run'
            disabled={disabled}
            unavailableReason={bindingReason({ kind: 'RECONNECT' })}
            onClick={() => void dispatch({ kind: 'RECONNECT' })}
          />
        ) : null}
        {allowedCommands.has('TAKE_OVER') ? (
          <ControlButton
            label='Take over design run'
            disabled={disabled}
            unavailableReason={bindingReason({ kind: 'TAKE_OVER' })}
            onClick={() => void dispatch({ kind: 'TAKE_OVER' })}
          />
        ) : null}
        {allowedCommands.has('CANCEL') ? (
          <ControlButton
            label='Cancel design run'
            disabled={disabled}
            unavailableReason={bindingReason({
              kind: 'CANCEL',
              reason: 'Cancelled by the user',
            })}
            onClick={() => setConfirmation('CANCEL')}
          />
        ) : null}
        {allowedCommands.has('REJECT') ? (
          <ControlButton
            label='Reject candidate'
            disabled={disabled}
            unavailableReason={bindingReason({
              kind: 'REJECT',
              reason: 'Rejected by the user',
            })}
            onClick={() => setConfirmation('REJECT')}
          />
        ) : null}
        {allowedCommands.has('APPROVE') ? (
          <ControlButton
            label='Approve exact transaction'
            disabled={disabled}
            unavailableReason={
              approvalBlockedReason ?? bindingReason({ kind: 'APPROVE' })
            }
            onClick={() => void dispatch({ kind: 'APPROVE' })}
          />
        ) : null}
        {allowedCommands.has('REAUTHORIZE') ? (
          <ControlButton
            label='Reauthorize exact transaction'
            disabled={disabled}
            unavailableReason={bindingReason({ kind: 'REAUTHORIZE' })}
            onClick={() => void dispatch({ kind: 'REAUTHORIZE' })}
          />
        ) : null}
        {allowedCommands.has('REQUEST_ROLLBACK') ? (
          <ControlButton
            label='Request rollback review'
            disabled={disabled}
            unavailableReason={bindingReason({
              kind: 'REQUEST_ROLLBACK',
              requestedEntityIds: review?.rollbackEligibleEntityIds ?? [],
              reason: 'Rollback requested by the user',
            })}
            onClick={() => setConfirmation('ROLLBACK')}
          />
        ) : null}
      </div>

      {approvalBlockedReason === undefined ||
      !(
        allowedCommands.has('APPROVE') ||
        allowedCommands.has('APPROVE_WITH_LIMITS')
      ) ? null : (
        <p role='alert' className='text-label'>
          Approval blocked · {approvalBlockedReason}
        </p>
      )}

      {allowedCommands.has('APPROVE_WITH_LIMITS') ? (
        review?.approval === undefined ? (
          <p className='text-label text-foreground-secondary'>
            Approval limits UNKNOWN · exact server bindings not provided.
          </p>
        ) : review.approval.limitOptions.length === 0 ? (
          <p className='text-label text-foreground-secondary'>
            No limited approval was advertised by the server.
          </p>
        ) : (
          <div className='space-y-1'>
            {review.approval.limitOptions.map((option) => (
              <ControlButton
                key={option.limitedTransactionHash}
                label={`Approve with limits: ${option.label}`}
                disabled={disabled}
                unavailableReason={
                  approvalBlockedReason ??
                  bindingReason({
                    kind: 'APPROVE_WITH_LIMITS',
                    limitedTransactionHash: option.limitedTransactionHash,
                    limits: {
                      allowedEntityIds: option.allowedEntityIds,
                      deniedOperationKinds: option.deniedOperationKinds,
                    },
                  })
                }
                onClick={() =>
                  void dispatch({
                    kind: 'APPROVE_WITH_LIMITS',
                    limitedTransactionHash: option.limitedTransactionHash,
                    limits: {
                      allowedEntityIds: option.allowedEntityIds,
                      deniedOperationKinds: option.deniedOperationKinds,
                    },
                  })
                }
              />
            ))}
          </div>
        )
      ) : null}

      {confirmation === null ? null : (
        <div
          role='alertdialog'
          aria-label={
            confirmation === 'CANCEL'
              ? 'Confirm cancellation'
              : confirmation === 'REJECT'
                ? 'Confirm candidate rejection'
                : 'Confirm rollback request'
          }
          className='space-y-2 rounded border border-app-line p-2 text-label'
        >
          <p>
            {confirmation === 'CANCEL'
              ? view.authoritativeCommit === null
                ? 'Cancel this run before a canonical commit.'
                : 'The commit is already persisted. Cancellation cannot undo it; use rollback review.'
              : confirmation === 'REJECT'
                ? 'Reject this exact candidate checkpoint.'
                : 'Request a causal rollback review. Later human changes must be preserved.'}
          </p>
          <div className='flex gap-2'>
            <button
              type='button'
              onClick={() => {
                const action = confirmation;
                setConfirmation(null);
                if (action === 'CANCEL') {
                  void dispatch({
                    kind: 'CANCEL',
                    reason: 'Cancelled by the user',
                  });
                } else if (action === 'REJECT') {
                  void dispatch({
                    kind: 'REJECT',
                    reason: 'Rejected by the user',
                  });
                } else {
                  void dispatch({
                    kind: 'REQUEST_ROLLBACK',
                    requestedEntityIds: review?.rollbackEligibleEntityIds ?? [],
                    reason: 'Rollback requested by the user',
                  });
                }
              }}
            >
              {confirmation === 'CANCEL'
                ? 'Confirm cancel design run'
                : confirmation === 'REJECT'
                  ? 'Confirm reject candidate'
                  : 'Confirm request rollback review'}
            </button>
            <button type='button' onClick={() => setConfirmation(null)}>
              Keep reviewing
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
