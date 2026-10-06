import { useState } from 'react';
import type {
  RunCommandKindV1,
  ReviewArtifactRefsV1,
} from '@repo/api-contracts';
import { Button } from '@repo/ui-kit/buttons/Button';
import type { DesignRunViewStateV2 } from '../runtime/designRunReducer';
import type {
  DesignRunCommandAvailabilityV2,
  DesignRunCommandIntentV2,
} from '../runtime/designRunSession';
import { designRunApprovalReviewGate } from './reviewArtifactState';
import type { DesignRunReviewDataV2, DesignRunReviewStateV2 } from './types';
import { designRunCommandUnavailableReason } from './designRunCommandReasons';

export interface DesignRunControlsProps {
  view: DesignRunViewStateV2;
  steeringText: string;
  onSteeringChange(value: string): void;
  allowedCommands: ReadonlySet<RunCommandKindV1>;
  review: DesignRunReviewDataV2 | null;
  reviewArtifacts: ReviewArtifactRefsV1 | null;
  reviewState?: DesignRunReviewStateV2;
  previewState?: import('./types').DesignRunPreviewStateV2;
  disabled: boolean;
  dispatch(intent: DesignRunCommandIntentV2): Promise<boolean>;
  availability(
    intent: DesignRunCommandIntentV2,
  ): DesignRunCommandAvailabilityV2;
}

function ControlButton({
  label,
  disabled,
  unavailableReason,
  onClick,
  primary = false,
  text,
}: Readonly<{
  label: string;
  disabled: boolean;
  unavailableReason?: string;
  onClick(): void;
  primary?: boolean;
  text?: string;
}>) {
  return (
    <Button
      type='button'
      variant={primary ? 'primary' : 'default'}
      aria-label={label}
      disabled={disabled || unavailableReason !== undefined}
      title={unavailableReason}
      onClick={onClick}
      className='rounded border border-app-line px-2 py-1 text-label focus-visible:outline-2 focus-visible:outline-foreground disabled:opacity-50'
    >
      {text ?? label}
    </Button>
  );
}

/**
 * Commands that decide on a candidate. A crystal run publishes none — its
 * steps are already in the document — so it never offers them.
 */
const CANDIDATE_COMMANDS: ReadonlySet<RunCommandKindV1> = new Set([
  'APPROVE',
  'APPROVE_WITH_LIMITS',
  'REJECT',
  'REAUTHORIZE',
  'REQUEST_ROLLBACK',
]);

export function DesignRunControls({
  view,
  steeringText: steerText,
  onSteeringChange: setSteerText,
  allowedCommands: serverAllowedCommands,
  review,
  reviewArtifacts,
  reviewState,
  previewState,
  disabled,
  dispatch,
  availability,
}: DesignRunControlsProps) {
  'use no memo';
  const allowedCommands: ReadonlySet<RunCommandKindV1> =
    view.authoring === 'crystal'
      ? new Set(
          [...serverAllowedCommands].filter(
            (kind) => !CANDIDATE_COMMANDS.has(kind),
          ),
        )
      : serverAllowedCommands;
  // The stable availability callback reads authority updated by preview events.
  // Recompute it on every published review snapshot, including image load.
  const [confirmation, setConfirmation] = useState<
    'CANCEL' | 'REJECT' | 'ROLLBACK' | null
  >(null);
  const [acknowledgements, setAcknowledgements] = useState<{
    artifactHash: string;
    ids: readonly string[];
  }>({ artifactHash: '', ids: [] });
  const reviewedArtifact = reviewState?.status === 'READY' ? reviewState : null;
  const requirements =
    reviewedArtifact?.artifact.review.manualRequirements ?? [];
  const acknowledgedIds =
    acknowledgements.artifactHash === reviewedArtifact?.artifactHash
      ? acknowledgements.ids
      : [];
  const requiredReviewComplete = requirements.every((item) =>
    acknowledgedIds.includes(item.requirementId),
  );
  const reviewAcknowledgement =
    requirements.length > 0 && reviewedArtifact
      ? {
          reviewedRequirementIds: requirements
            .filter((item) => acknowledgedIds.includes(item.requirementId))
            .map((item) => item.requirementId),
          completeReviewHash: reviewedArtifact.artifactHash,
        }
      : {};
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
  const approvalGate = designRunApprovalReviewGate(
    reviewArtifacts,
    reviewState,
    view,
    previewState,
  );
  const approvalBlockedReason = approvalGate.approvable
    ? requiredReviewComplete
      ? undefined
      : 'Review each required item before approving.'
    : approvalGate.reason;

  const bindingReason = (intent: DesignRunCommandIntentV2) => {
    const result = availability(intent);
    return designRunCommandUnavailableReason(result);
  };

  return (
    <section
      aria-label='Design run controls'
      className='max-h-[45%] shrink-0 space-y-3 overflow-y-auto border-t border-app-line bg-app-surface px-4 py-3'
    >
      <h3 className='sr-only'>Actions</h3>
      <div className='sticky top-0 z-10 flex flex-wrap gap-2 bg-app-surface pb-2'>
        {allowedCommands.has('APPROVE') ? (
          <ControlButton
            label='Approve exact transaction'
            text='Apply design'
            primary
            disabled={disabled}
            unavailableReason={
              approvalBlockedReason ??
              bindingReason({ kind: 'APPROVE', ...reviewAcknowledgement })
            }
            onClick={() =>
              void dispatch({ kind: 'APPROVE', ...reviewAcknowledgement })
            }
          />
        ) : null}
        {allowedCommands.has('REJECT') ? (
          <ControlButton
            label='Reject candidate'
            text='Reject'
            disabled={disabled}
            unavailableReason={bindingReason({
              kind: 'REJECT',
              reason: 'Rejected by the user',
            })}
            onClick={() => setConfirmation('REJECT')}
          />
        ) : null}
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
        {allowedCommands.has('REAUTHORIZE') ? (
          <ControlButton
            label='Reauthorize exact transaction'
            disabled={disabled}
            unavailableReason={
              approvalBlockedReason ?? bindingReason({ kind: 'REAUTHORIZE' })
            }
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

      {requirements.length > 0 ? (
        <fieldset className='space-y-2 text-label' disabled={disabled}>
          <legend className='mb-2 font-medium'>
            Confirm the required details
          </legend>
          {requirements.map((item) => (
            <label key={item.requirementId} className='flex items-start gap-2'>
              <input
                type='checkbox'
                checked={acknowledgedIds.includes(item.requirementId)}
                onChange={(event) =>
                  setAcknowledgements({
                    artifactHash: reviewedArtifact!.artifactHash,
                    ids: event.currentTarget.checked
                      ? [...acknowledgedIds, item.requirementId]
                      : acknowledgedIds.filter(
                          (id) => id !== item.requirementId,
                        ),
                  })
                }
                className='mt-0.5 accent-primary'
              />
              <span>{item.description}</span>
            </label>
          ))}
        </fieldset>
      ) : null}

      {allowedCommands.has('STEER') ? (
        <div className='flex items-end gap-2'>
          <label className='grow text-label'>
            Steer the active run
            <textarea
              aria-label='Steering instruction'
              value={steerText}
              disabled={disabled}
              onChange={(event) => setSteerText(event.currentTarget.value)}
              className='mt-1 block min-h-16 w-full rounded border border-app-line bg-app-surface p-2 focus-visible:outline-2 focus-visible:outline-foreground'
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
              void dispatch({ kind: 'STEER', userText }).then((accepted) => {
                if (accepted) setSteerText('');
              });
            }}
          />
        </div>
      ) : null}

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
            Limited approval is not available for this design yet.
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
                    ...reviewAcknowledgement,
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
                    ...reviewAcknowledgement,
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
            <Button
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
            </Button>
            <Button type='button' onClick={() => setConfirmation(null)}>
              Keep reviewing
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
