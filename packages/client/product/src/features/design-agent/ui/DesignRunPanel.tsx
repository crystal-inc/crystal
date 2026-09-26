import { useState, useSyncExternalStore } from 'react';
import type { ReviewArtifactRefsV1 } from '@repo/api-contracts';
import { Button } from '@repo/ui-kit/buttons/Button';
import {
  createDesignRunComposer,
  designRunDraftRequirements,
  resolveDesignRunDraft,
  type DesignRunComposerV2,
} from './designRunComposer';
import type {
  DesignRunCommandIntentV2,
  DesignRunSessionV2,
} from '../runtime/designRunSession';
import type { DesignRunViewStateV2 } from '../runtime/designRunReducer';
import { useCrystalRunAuthoring } from '../composition/useCrystalRunAuthoring';
import { useDesignRun } from './useDesignRun';
import { useDesignRunCommands } from './useDesignRunCommands';
import { DesignRunCandidates } from './DesignRunCandidates';
import { DesignRunConflict } from './DesignRunConflict';
import { DesignRunControls } from './DesignRunControls';
import { DesignRunDetails } from './DesignRunDetails';
import { DesignRunOwnership } from './DesignRunOwnership';
import { DesignRunTimeline } from './DesignRunTimeline';
import { DesignRunReview } from './DesignRunReview';
import { DesignRunStatus } from './DesignRunStatus';
import { designRunApprovalReviewGate } from './reviewArtifactState';
import { DesignRunComposerInput } from './DesignRunComposerInput';
import type { DesignRunDraftV2 } from './designRunDraft';
import type {
  DesignRunAllowedCommandsV2,
  DesignRunCanonicalSyncStatusV2,
  DesignRunCheckpointPresentationV2,
  DesignRunEvidenceStateV2,
  DesignRunReviewDataV2,
  DesignRunReviewStateV2,
  DesignRunStartInputV2,
  DesignRunStartOptionsV2,
} from './types';

export interface DesignRunPanelProps {
  composer?: DesignRunComposerV2;
  draft?: Readonly<{
    value: DesignRunDraftV2;
    onChange(patch: Partial<DesignRunDraftV2>): void;
  }>;
  startReadiness: Readonly<{
    status: 'LOADING' | 'POLICY_FAILED' | 'DOCUMENT_UNAVAILABLE' | 'READY';
    message: string | null;
  }>;
  onRetryStartPolicy(): void;
  session: DesignRunSessionV2;
  allowedCommands: DesignRunAllowedCommandsV2;
  evidence: DesignRunEvidenceStateV2;
  review: DesignRunReviewDataV2 | null;
  reviewState?: DesignRunReviewStateV2;
  previewState?: import('./types').DesignRunPreviewStateV2;
  onRetryReview?(): void;
  onPreviewPresented?(sceneHash: string): void;
  onPreviewFailed?(sceneHash: string): void;
  reviewArtifacts: ReviewArtifactRefsV1 | null;
  /** What the canvas currently shows of the run; absent where no overlay is bound. */
  checkpointPresentation?: DesignRunCheckpointPresentationV2;
  startOptions: DesignRunStartOptionsV2 | null;
  canonicalSyncStatus: DesignRunCanonicalSyncStatusV2;
  onStart(input: DesignRunStartInputV2): boolean | Promise<boolean>;
}

const labels: Record<string, string> = {
  SUGGEST: 'Suggestions only',
  DRAFT: 'Draft for review',
  DELEGATED_SCOPED: 'Apply within authorized scope',
  INTERACTIVE: 'Faster response',
  BALANCED: 'Balanced',
  QUALITY: 'More time for quality',
  NONE: 'One direction',
  LOW: 'A few variations',
  MEDIUM: 'Several variations',
  HIGH: 'Explore more directions',
  BASIC: 'Concise',
  EXPANDED: 'Detailed',
  DIAGNOSTIC: 'Diagnostic details',
};

function Choice({
  label,
  value,
  options,
  onChange,
}: Readonly<{
  label: string;
  value: string;
  options: readonly { value: string; label: string }[];
  onChange(value: string): void;
}>) {
  return (
    <label className='flex items-center justify-between gap-3 text-label'>
      <span className='text-foreground-secondary'>{label}</span>
      <select
        aria-label={label}
        value={value}
        onChange={(event) => onChange(event.currentTarget.value)}
        className='min-w-0 max-w-[65%] rounded-md border border-app-line bg-app-control px-2 py-1.5 text-foreground focus-visible:outline-primary'
      >
        {!options.some((option) => option.value === value) ? (
          <option value={value}>Choose an option</option>
        ) : null}
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}

/**
 * A crystal run writes straight into the document, so in place of candidates
 * and a review it shows the steps it wrote and the frames it may write to.
 */
function CrystalRunAuthoring({
  view,
  grantAllowed,
  disabled,
  dispatch,
}: Readonly<{
  view: DesignRunViewStateV2;
  grantAllowed: boolean;
  disabled: boolean;
  dispatch(intent: DesignRunCommandIntentV2): Promise<boolean>;
}>) {
  const authoring = useCrystalRunAuthoring(view);
  const [keptSteps, setKeptSteps] = useState(0);
  return (
    <>
      <DesignRunOwnership
        ownedRootIds={view.ownedRootIds}
        candidateRootIds={authoring.candidateRootIds}
        onGrant={(rootIds) =>
          void dispatch({ kind: 'GRANT_OWNERSHIP', rootIds })
        }
        disabled={disabled || !grantAllowed}
      />
      <DesignRunTimeline
        steps={view.steps}
        undoAvailable={authoring.undoAvailable}
        onUndoRun={() =>
          void authoring
            .undoRun()
            .then(({ remaining }) => setKeptSteps(remaining))
        }
      />
      {keptSteps > 0 && authoring.undoAvailable ? (
        <p role='status' className='text-label text-foreground-secondary'>
          Kept {keptSteps} of this run’s steps that sit under your later edits.
          Undo your edits first to reach them.
        </p>
      ) : null}
    </>
  );
}

export function DesignRunPanel(props: DesignRunPanelProps) {
  const {
    session,
    evidence,
    startReadiness,
    startOptions,
    allowedCommands,
    review,
    reviewArtifacts,
    reviewState,
    canonicalSyncStatus,
  } = props;
  const state = useDesignRun(session);
  // The production provider supplies one document owner. The fallback also supports embedded standalone surfaces.
  // The product supplies the document's composer through the workspace
  // provider. The standalone one is for an embedded surface whose props stay
  // fixed for the composer's lifetime; it is bound to the props it was created
  // with, deliberately, rather than reading a mutable ref during render.
  const [standalone] = useState(() =>
    createDesignRunComposer({
      session,
      context: () => props,
      start: (input) => props.onStart(input),
      initialDraft: props.draft?.value,
      onDraftChange: (patch) => props.draft?.onChange(patch),
    }),
  );
  const composer = props.composer ?? standalone;
  const composition = useSyncExternalStore(
    composer.subscribe,
    composer.getSnapshot,
    composer.getSnapshot,
  );
  const draft = resolveDesignRunDraft(composition.draft, startOptions);
  const requirements = designRunDraftRequirements(draft, startOptions);
  const [advanced, setAdvanced] = useState(false);
  const {
    allowed,
    commandsPending,
    uncertainCommands,
    commandDisabled,
    commandFailure,
    dispatch,
    retryCommand,
  } = useDesignRunCommands(session, state, allowedCommands);
  void uncertainCommands;
  const hasUnreadyEvidence = evidence.selected.some(
    (item) => item.status !== 'READY',
  );
  const startBlocked =
    startReadiness.status !== 'READY' ||
    startOptions === null ||
    requirements.length > 0 ||
    hasUnreadyEvidence;
  const canStart =
    state.phase === 'IDLE' ||
    state.phase === 'TERMINAL' ||
    (state.phase === 'FAILED' && state.runId === null);
  const view = state.viewState;
  const receipt = state.lastCommandReceipt;
  const acceptedCommandSequence = view?.commands.find(
    (command) => command.commandId === receipt?.commandId,
  )?.sequence;
  const awaitingCommandUpdate =
    receipt?.accepted === true &&
    view !== null &&
    view.outcome === null &&
    view.authoritativeCommit === null &&
    acceptedCommandSequence !== undefined &&
    view.lastDurableSequence <= acceptedCommandSequence;
  const readyForReview =
    view !== null &&
    view.outcome === null &&
    view.authoritativeCommit === null &&
    view.pendingInteraction?.kind === 'APPROVAL' &&
    (allowed.has('APPROVE') || allowed.has('APPROVE_WITH_LIMITS')) &&
    !commandDisabled &&
    !awaitingCommandUpdate &&
    designRunApprovalReviewGate(
      reviewArtifacts,
      reviewState,
      view,
      props.previewState,
    ).approvable;
  const reviewNeeded =
    view !== null &&
    ((view.outcome === null && view.authoritativeCommit === null) ||
      reviewState?.status === 'READY') &&
    (view.activeCheckpoint !== null ||
      review !== null ||
      allowed.has('APPROVE') ||
      allowed.has('APPROVE_WITH_LIMITS') ||
      allowed.has('ACCEPT_ALL') ||
      allowed.has('ACCEPT_PARTIAL'));
  return (
    <section
      aria-label='Design run'
      className='flex h-full min-h-0 flex-col text-foreground'
    >
      <div className='min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4'>
        <header className='space-y-1'>
          <h2 className='text-title font-medium'>Design with AI</h2>
          <p className='text-label leading-relaxed text-foreground-secondary'>
            Describe what you need. Review the design before applying it.
          </p>
        </header>
        {composition.submittedPrompt && !canStart ? (
          <p className='whitespace-pre-wrap rounded-xl bg-app-control px-3 py-2.5 text-label'>
            {composition.submittedPrompt}
          </p>
        ) : null}
        {canStart ||
        composition.submitting ||
        (state.phase === 'LOCATING' && state.runId === null) ? (
          <div className='space-y-3'>
            <DesignRunComposerInput
              value={composition.draft.prompt}
              onChange={(prompt) => composer.updateDraft({ prompt })}
              onSubmit={() => void composer.submit()}
              disabled={startBlocked || !canStart}
              submitting={composition.submitting}
            />
            {startReadiness.status !== 'READY' ? (
              <div
                role={startReadiness.status === 'LOADING' ? 'status' : 'alert'}
                className='space-y-2 text-label text-foreground-secondary'
              >
                <p>{startReadiness.message ?? 'Connecting to AI…'}</p>
                {startReadiness.status === 'POLICY_FAILED' ? (
                  <Button onClick={props.onRetryStartPolicy}>
                    Retry AI connection
                  </Button>
                ) : null}
              </div>
            ) : null}
            {startOptions === null && startReadiness.status === 'READY' ? (
              <p role='alert' aria-label='Start policy' className='text-label'>
                AI settings are unavailable. Retry the AI connection.
              </p>
            ) : null}
            {startOptions !== null && startOptions.destinations.length === 0 ? (
              <p role='alert' aria-label='Destination' className='text-label'>
                Open a page that can accept a new design.
              </p>
            ) : null}
            {requirements.length > 0 ? (
              <p
                role='alert'
                aria-label='Start requirements'
                className='text-label'
              >
                Choose available options in Advanced: {requirements.join(', ')}.
              </p>
            ) : null}
            {hasUnreadyEvidence ? (
              <p role='alert' className='text-label'>
                Wait for your references to finish uploading, or remove the ones
                that failed.
              </p>
            ) : null}
            {composition.failure ? (
              <p role='alert' className='text-label'>
                {composition.failure}
              </p>
            ) : null}
            {evidence.available.length > 0 || evidence.selected.length > 0 ? (
              <div className='space-y-2 text-label'>
                {evidence.available.length > 0 ? (
                  <label className='block text-foreground-secondary'>
                    References
                    <select
                      aria-label='Add request evidence'
                      value=''
                      onChange={(event) =>
                        evidence.onSelect(event.currentTarget.value)
                      }
                      className='mt-1 block w-full rounded-md border border-app-line bg-app-control p-2'
                    >
                      <option value=''>Add a reference</option>
                      {evidence.available.map((item) => (
                        <option key={item.evidenceId} value={item.evidenceId}>
                          {item.label}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}
                {evidence.selected.length > 0 ? (
                  <ul
                    aria-label='Selected request evidence'
                    className='space-y-1'
                  >
                    {evidence.selected.map((item) => (
                      <li
                        key={item.evidenceId}
                        className='flex items-center gap-2'
                      >
                        <span className='grow'>
                          {item.label}
                          {item.status === 'UPLOADING'
                            ? ' · Uploading…'
                            : item.status === 'REJECTED'
                              ? ' · Upload failed'
                              : ''}
                        </span>
                        <Button
                          variant='ghost'
                          aria-label={`Remove evidence ${item.label}`}
                          onClick={() => evidence.onRemove(item.evidenceId)}
                        >
                          Remove
                        </Button>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ) : null}
            {startOptions ? (
              <div className='text-label'>
                <div className='flex items-center justify-between gap-2'>
                  <span className='truncate text-foreground-secondary'>
                    {
                      startOptions.destinations.find(
                        (item) => item.optionId === draft.destinationId,
                      )?.label
                    }
                  </span>
                  <Button
                    variant='ghost'
                    aria-expanded={advanced}
                    onClick={() => setAdvanced(!advanced)}
                  >
                    Advanced
                  </Button>
                </div>
                {advanced ? (
                  <div className='mt-3 space-y-3 border-t border-app-line pt-3'>
                    <Choice
                      label='Destination'
                      value={draft.destinationId}
                      options={startOptions.destinations.map((item) => ({
                        value: item.optionId,
                        label: item.label,
                      }))}
                      onChange={(destinationId) =>
                        composer.updateDraft({ destinationId })
                      }
                    />
                    {(
                      [
                        [
                          'Autonomy',
                          'autonomy',
                          startOptions.policy.autonomyOptions,
                        ],
                        [
                          'Latency priority',
                          'latencyPriority',
                          startOptions.policy.latencyOptions,
                        ],
                        [
                          'Diversity',
                          'requestedDiversity',
                          startOptions.policy.diversityOptions,
                        ],
                        [
                          'Explanation depth',
                          'explanationDepth',
                          startOptions.policy.explanationOptions,
                        ],
                      ] as const
                    ).map(([label, key, values]) => (
                      <Choice
                        key={key}
                        label={label}
                        value={draft[key]}
                        options={values.map((value) => ({
                          value,
                          label: labels[value] ?? value,
                        }))}
                        onChange={(value) =>
                          composer.updateDraft({ [key]: value })
                        }
                      />
                    ))}
                    <p className='text-foreground-secondary'>
                      Defaults come from this workspace’s AI policy. Your
                      choices apply to this request.
                    </p>
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}
        <DesignRunStatus
          state={state}
          canonicalSyncStatus={canonicalSyncStatus}
          connectingLocally={composition.submitting}
          readyForReview={readyForReview}
        />
        {state.phase === 'FAILED' && state.runId === null ? (
          <Button onClick={() => void session.restore().catch(() => undefined)}>
            Retry session connection
          </Button>
        ) : null}
        {commandFailure ? (
          <p role='alert' className='text-label'>
            {commandFailure}
          </p>
        ) : null}
        {commandsPending ? (
          <p
            role='status'
            aria-label='Command receipt'
            className='text-label text-foreground-secondary'
          >
            Sending your request…
          </p>
        ) : null}
        {state.lastCommandReceipt &&
        !commandsPending &&
        (!state.lastCommandReceipt.accepted || awaitingCommandUpdate) ? (
          <p
            role={state.lastCommandReceipt.accepted ? 'status' : 'alert'}
            aria-label={
              state.lastCommandReceipt.accepted
                ? 'Command result'
                : 'Command rejected'
            }
            className='text-label text-foreground-secondary'
          >
            {state.lastCommandReceipt.accepted
              ? 'Request received. Waiting for the updated design.'
              : (state.lastCommandReceipt.rejection?.message ??
                'This request was not accepted.')}
          </p>
        ) : null}
        {state.retryableCommandIds.map((commandId, index) => (
          <Button
            key={commandId}
            disabled={commandsPending}
            onClick={() => void retryCommand(commandId)}
          >
            Retry pending request
            {state.retryableCommandIds.length > 1 ? ` ${index + 1}` : ''}
          </Button>
        ))}
        {view ? (
          <>
            {view.authoring === 'crystal' ? (
              <CrystalRunAuthoring
                view={view}
                grantAllowed={allowed.has('GRANT_OWNERSHIP')}
                disabled={commandDisabled}
                dispatch={dispatch}
              />
            ) : (
              <DesignRunCandidates
                view={view}
                allowedCommands={allowed}
                partialAcceptance={review?.partialAcceptance}
                disabled={commandDisabled}
                dispatch={dispatch}
                availability={session.commandAvailability}
              />
            )}
            {view.status === 'CONFLICT' || review?.conflict !== undefined ? (
              <DesignRunConflict
                conflict={review?.conflict}
                commandAllowed={allowed.has('RESOLVE_CONFLICT')}
                disabled={commandDisabled}
                dispatch={dispatch}
                availability={session.commandAvailability}
              />
            ) : null}
            {reviewNeeded && view.authoring !== 'crystal' ? (
              <DesignRunReview
                review={review}
                reviewArtifacts={reviewArtifacts}
                reviewState={reviewState}
                previewState={props.previewState}
                onPreviewPresented={props.onPreviewPresented}
                onPreviewFailed={props.onPreviewFailed}
                onRetry={props.onRetryReview}
              />
            ) : null}
            <DesignRunDetails view={view} />
          </>
        ) : null}
      </div>
      {view ? (
        <DesignRunControls
          view={view}
          steeringText={composition.steeringText}
          onSteeringChange={composer.updateSteeringText}
          allowedCommands={allowed}
          review={review}
          reviewArtifacts={reviewArtifacts}
          reviewState={reviewState}
          previewState={props.previewState}
          disabled={commandDisabled}
          dispatch={dispatch}
          availability={session.commandAvailability}
        />
      ) : null}
    </section>
  );
}
