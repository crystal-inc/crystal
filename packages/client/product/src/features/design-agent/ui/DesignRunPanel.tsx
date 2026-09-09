import { useState } from 'react';
import type {
  ReviewArtifactRefsV1,
  RunCommandKindV1,
} from '@repo/api-contracts';
import { AiChatInput } from '@/features/editor/ui/ai/AiChatInput';
import type { DesignRunCommandIntentV2 } from '../designRunSession';
import type { DesignRunSessionV2 } from '../designRunSession';
import { useDesignRun } from '../useDesignRun';
import { DesignRunCandidates } from './DesignRunCandidates';
import { DesignRunConflict } from './DesignRunConflict';
import { DesignRunControls } from './DesignRunControls';
import { DesignRunDetails } from './DesignRunDetails';
import { DesignRunReview } from './DesignRunReview';
import { DesignRunStatus } from './DesignRunStatus';
import type {
  DesignRunAllowedCommandsV2,
  DesignRunCanonicalSyncStatusV2,
  DesignRunEvidenceStateV2,
  DesignRunReviewDataV2,
  DesignRunStartInputV2,
  DesignRunStartOptionsV2,
} from './types';

export interface DesignRunPanelProps {
  session: DesignRunSessionV2;
  /** Required server advertisement. An empty list renders no command control. */
  allowedCommands: DesignRunAllowedCommandsV2;
  evidence: DesignRunEvidenceStateV2;
  review: DesignRunReviewDataV2 | null;
  /** Server-published review-artifact identity; a null member is a named UNKNOWN. */
  reviewArtifacts: ReviewArtifactRefsV1 | null;
  /**
   * The legal start choices: the server's published policy plus the
   * destinations the OPEN document can accept. `null` blocks start by name —
   * nothing here is ever replaced by a local constant.
   */
  startOptions: DesignRunStartOptionsV2 | null;
  canonicalSyncStatus: DesignRunCanonicalSyncStatusV2;
  onStart(input: DesignRunStartInputV2): boolean | Promise<boolean>;
}

function commandLabel(kind: RunCommandKindV1): string {
  return kind
    .toLowerCase()
    .split('_')
    .map((part) => `${part.slice(0, 1).toUpperCase()}${part.slice(1)}`)
    .join(' ');
}

function RequiredChoice({
  label,
  value,
  options,
  onChange,
}: Readonly<{
  label: string;
  value: string;
  options: readonly Readonly<{ value: string; label: string }>[];
  onChange(next: string): void;
}>) {
  return (
    <label className='block text-label'>
      <span className='font-medium'>{label}</span>
      <select
        aria-label={label}
        value={value}
        onChange={(event) => onChange(event.currentTarget.value)}
        className='mt-1 block w-full rounded border border-app-line bg-app-surface px-2 py-1'
      >
        {/*
          No preselected value: every one of these is a statement only the
          person starting the run can make, so an unmade choice stays visibly
          required rather than defaulting to something plausible.
        */}
        <option value=''>Required · choose {label.toLowerCase()}</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}

function DesignRunStartForm({
  startOptions,
  destinationId,
  onDestinationChange,
  autonomy,
  onAutonomyChange,
  latencyPriority,
  onLatencyPriorityChange,
  requestedDiversity,
  onRequestedDiversityChange,
  explanationDepth,
  onExplanationDepthChange,
}: Readonly<{
  startOptions: DesignRunStartOptionsV2 | null;
  destinationId: string;
  onDestinationChange(next: string): void;
  autonomy: string;
  onAutonomyChange(next: string): void;
  latencyPriority: string;
  onLatencyPriorityChange(next: string): void;
  requestedDiversity: string;
  onRequestedDiversityChange(next: string): void;
  explanationDepth: string;
  onExplanationDepthChange(next: string): void;
}>) {
  if (startOptions === null) {
    return (
      <p role='alert' aria-label='Start policy' className='text-label'>
        UNKNOWN · the server has not published a start policy for this
        document. Budget and policy ranges are server-owned, so a run cannot be
        assembled locally.
      </p>
    );
  }
  const { policy, destinations } = startOptions;
  return (
    <div aria-label='Design run request' className='space-y-2'>
      {destinations.length === 0 ? (
        <p role='alert' aria-label='Destination' className='text-label'>
          UNKNOWN · this document publishes no destination a run can be placed
          into.
        </p>
      ) : (
        <RequiredChoice
          label='Destination'
          value={destinationId}
          onChange={onDestinationChange}
          options={destinations.map((option) => ({
            value: option.optionId,
            label: option.label,
          }))}
        />
      )}
      <RequiredChoice
        label='Autonomy'
        value={autonomy}
        onChange={onAutonomyChange}
        options={policy.autonomyOptions.map((value) => ({
          value,
          label: value,
        }))}
      />
      <RequiredChoice
        label='Latency priority'
        value={latencyPriority}
        onChange={onLatencyPriorityChange}
        options={policy.latencyOptions.map((value) => ({ value, label: value }))}
      />
      <RequiredChoice
        label='Diversity'
        value={requestedDiversity}
        onChange={onRequestedDiversityChange}
        options={policy.diversityOptions.map((value) => ({
          value,
          label: value,
        }))}
      />
      <RequiredChoice
        label='Explanation depth'
        value={explanationDepth}
        onChange={onExplanationDepthChange}
        options={policy.explanationOptions.map((value) => ({
          value,
          label: value,
        }))}
      />
      <dl
        aria-label='Server budget'
        className='grid grid-cols-[auto_1fr] gap-x-2 text-label text-foreground-secondary'
      >
        <dt>Wall clock</dt>
        <dd>{policy.budget.wallClockMs} ms</dd>
        <dt>Provider attempts</dt>
        <dd>{policy.budget.providerAttempts}</dd>
        <dt>Candidates</dt>
        <dd>{policy.budget.generatedCandidates}</dd>
        <dt>Output bytes</dt>
        <dd>{policy.budget.outputBytes}</dd>
        <dt>Policy digest</dt>
        <dd className='break-all'>{policy.policyDefaultsHash}</dd>
      </dl>
    </div>
  );
}

export function DesignRunPanel({
  session,
  allowedCommands,
  evidence,
  review,
  reviewArtifacts,
  startOptions,
  canonicalSyncStatus,
  onStart,
}: DesignRunPanelProps) {
  const state = useDesignRun(session);
  const [prompt, setPrompt] = useState('');
  const [startState, setStartState] = useState<
    'IDLE' | 'SUBMITTING' | 'CONNECTING' | 'REJECTED'
  >('IDLE');
  const [startFailure, setStartFailure] = useState<string | null>(null);
  const [destinationId, setDestinationId] = useState('');
  const [autonomy, setAutonomy] = useState('');
  const [latencyPriority, setLatencyPriority] = useState('');
  const [requestedDiversity, setRequestedDiversity] = useState('');
  const [explanationDepth, setExplanationDepth] = useState('');
  const [pendingCommand, setPendingCommand] = useState<RunCommandKindV1 | null>(
    null,
  );
  const [commandMessage, setCommandMessage] = useState<Readonly<{
    kind: 'ACCEPTED' | 'REJECTED' | 'FAILED' | 'UNAVAILABLE';
    text: string;
  }> | null>(null);
  const allowed = new Set<RunCommandKindV1>(allowedCommands);
  const hasUnreadyEvidence = evidence.selected.some(
    (item) => item.status !== 'READY',
  );
  const chosenDestination =
    startOptions?.destinations.find(
      (option) => option.optionId === destinationId,
    ) ?? null;
  const unstatedRequirements = [
    startOptions === null ? 'Server start policy' : null,
    startOptions !== null && startOptions.destinations.length === 0
      ? 'An accepting destination in this document'
      : null,
    chosenDestination === null ? 'Destination' : null,
    autonomy === '' ? 'Autonomy' : null,
    latencyPriority === '' ? 'Latency priority' : null,
    requestedDiversity === '' ? 'Diversity' : null,
    explanationDepth === '' ? 'Explanation depth' : null,
  ].filter((value): value is string => value !== null);
  const startBlocked = unstatedRequirements.length > 0 || hasUnreadyEvidence;

  const start = async (content: string) => {
    if (startBlocked || chosenDestination === null) return;
    setStartState('SUBMITTING');
    setStartFailure(null);
    try {
      const accepted = await onStart({
        prompt: content,
        evidenceIds: evidence.selected.map((item) => item.evidenceId),
        destination: chosenDestination.destination,
        autonomy: autonomy as DesignRunStartInputV2['autonomy'],
        latencyPriority:
          latencyPriority as DesignRunStartInputV2['latencyPriority'],
        requestedDiversity:
          requestedDiversity as DesignRunStartInputV2['requestedDiversity'],
        explanationDepth:
          explanationDepth as DesignRunStartInputV2['explanationDepth'],
      });
      if (!accepted) {
        setStartState('REJECTED');
        setStartFailure('The local session did not accept a new run.');
        return;
      }
      setPrompt('');
      setStartState('CONNECTING');
    } catch (error) {
      setStartState('REJECTED');
      setStartFailure(error instanceof Error ? error.message : 'Start failed');
    }
  };

  const dispatch = async (intent: DesignRunCommandIntentV2) => {
    if (!allowed.has(intent.kind)) {
      setCommandMessage({
        kind: 'UNAVAILABLE',
        text: `${commandLabel(intent.kind)} was not advertised by the server.`,
      });
      return;
    }
    const availability = session.commandAvailability(intent);
    if (!availability.enabled) {
      setCommandMessage({
        kind: 'UNAVAILABLE',
        text: `${commandLabel(intent.kind)} unavailable · ${availability.reason}`,
      });
      return;
    }

    setPendingCommand(intent.kind);
    setCommandMessage(null);
    try {
      const receipt = await session.dispatchCommand(intent);
      if (receipt.accepted) {
        setCommandMessage({
          kind: 'ACCEPTED',
          text: `${commandLabel(intent.kind)} accepted · awaiting durable event`,
        });
      } else {
        setCommandMessage({
          kind: 'REJECTED',
          text: `${receipt.rejection?.code ?? 'INVALID'} · ${receipt.rejection?.message ?? 'Command rejected'}`,
        });
      }
    } catch (error) {
      setCommandMessage({
        kind: 'FAILED',
        text:
          error instanceof Error ? error.message : 'Command dispatch failed',
      });
    } finally {
      setPendingCommand(null);
    }
  };

  const view = state.viewState;
  const connectingLocally =
    startState === 'CONNECTING' && state.phase === 'IDLE';

  return (
    <section
      aria-label='Design run'
      className='space-y-3 border-b border-app-line bg-app-surface px-3 py-3'
    >
      <header>
        <h2 className='text-title font-medium text-foreground'>Design run</h2>
        <p className='text-label text-foreground-secondary'>
          Server-run design generation · chat model selection does not apply
        </p>
      </header>

      {state.phase === 'IDLE' || state.phase === 'FAILED' ? (
        <div className='space-y-2'>
          <div className='space-y-1 text-label'>
            <label htmlFor='design-run-evidence-picker' className='font-medium'>
              Request evidence
            </label>
            <select
              id='design-run-evidence-picker'
              aria-label='Add request evidence'
              value=''
              disabled={evidence.available.length === 0}
              onChange={(event) => {
                const evidenceId = event.currentTarget.value;
                if (evidenceId.length > 0) evidence.onSelect(evidenceId);
              }}
              className='block w-full rounded border border-app-line bg-app-surface px-2 py-1'
            >
              <option value=''>
                {evidence.available.length === 0
                  ? 'No additional evidence available'
                  : 'Choose evidence'}
              </option>
              {evidence.available.map((item) => (
                <option key={item.evidenceId} value={item.evidenceId}>
                  {item.label}
                </option>
              ))}
            </select>
            {evidence.selected.length === 0 ? (
              <p className='text-foreground-secondary'>No evidence selected.</p>
            ) : (
              <ul aria-label='Selected request evidence' className='space-y-1'>
                {evidence.selected.map((item) => (
                  <li key={item.evidenceId} className='flex items-center gap-2'>
                    <span className='grow'>
                      {item.label} · {item.status}
                    </span>
                    <button
                      type='button'
                      aria-label={`Remove evidence ${item.label}`}
                      onClick={() => evidence.onRemove(item.evidenceId)}
                    >
                      Remove
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <DesignRunStartForm
            startOptions={startOptions}
            destinationId={destinationId}
            onDestinationChange={setDestinationId}
            autonomy={autonomy}
            onAutonomyChange={setAutonomy}
            latencyPriority={latencyPriority}
            onLatencyPriorityChange={setLatencyPriority}
            requestedDiversity={requestedDiversity}
            onRequestedDiversityChange={setRequestedDiversity}
            explanationDepth={explanationDepth}
            onExplanationDepthChange={setExplanationDepth}
          />
          <AiChatInput
            id='design-run-composer'
            value={prompt}
            onValueChange={setPrompt}
            onSubmit={(content) => void start(content)}
            disabled={startState === 'SUBMITTING' || startBlocked}
            regionLabel='Design request prompt'
            inputLabel='Design request'
            submitLabel='Start design run'
            placeholder='Describe the design to create'
          />
          {hasUnreadyEvidence ? (
            <p role='alert' className='text-label'>
              Every selected evidence item must be READY before starting.
            </p>
          ) : null}
          {unstatedRequirements.length === 0 ? null : (
            <p role='alert' aria-label='Start requirements' className='text-label'>
              Start is blocked · still required: {unstatedRequirements.join(', ')}
            </p>
          )}
          {startFailure === null ? null : (
            <p role='alert' className='text-label'>
              {startFailure}
            </p>
          )}
        </div>
      ) : null}

      <DesignRunStatus
        state={state}
        canonicalSyncStatus={canonicalSyncStatus}
        connectingLocally={connectingLocally}
      />

      {pendingCommand === null ? null : (
        <p role='status' aria-label='Command receipt' className='text-label'>
          {commandLabel(pendingCommand)} awaiting server receipt
        </p>
      )}
      {commandMessage === null ? null : (
        <p
          role={
            commandMessage.kind === 'REJECTED' ||
            commandMessage.kind === 'FAILED' ||
            commandMessage.kind === 'UNAVAILABLE'
              ? 'alert'
              : 'status'
          }
          aria-label={
            commandMessage.kind === 'REJECTED'
              ? 'Command rejected'
              : 'Command result'
          }
          className='text-label'
        >
          {commandMessage.text}
        </p>
      )}

      {view === null ? null : (
        <>
          <DesignRunCandidates
            view={view}
            allowedCommands={allowed}
            partialAcceptance={review?.partialAcceptance}
            disabled={pendingCommand !== null}
            dispatch={dispatch}
            availability={(intent) => session.commandAvailability(intent)}
          />
          {view.status === 'CONFLICT' || review?.conflict !== undefined ? (
            <DesignRunConflict
              conflict={review?.conflict}
              commandAllowed={allowed.has('RESOLVE_CONFLICT')}
              disabled={pendingCommand !== null}
              dispatch={dispatch}
              availability={(intent) => session.commandAvailability(intent)}
            />
          ) : null}
          <DesignRunReview review={review} reviewArtifacts={reviewArtifacts} />
          <DesignRunControls
            view={view}
            allowedCommands={allowed}
            review={review}
            reviewArtifacts={reviewArtifacts}
            disabled={pendingCommand !== null}
            dispatch={dispatch}
            availability={(intent) => session.commandAvailability(intent)}
          />
          <DesignRunDetails view={view} />
        </>
      )}
    </section>
  );
}
