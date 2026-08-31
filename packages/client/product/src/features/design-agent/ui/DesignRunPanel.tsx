import { useState } from 'react';
import type { RunCommandKindV1 } from '@repo/api-contracts';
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
} from './types';

export interface DesignRunPanelProps {
  session: DesignRunSessionV2;
  /** Required server advertisement. An empty list renders no command control. */
  allowedCommands: DesignRunAllowedCommandsV2;
  evidence: DesignRunEvidenceStateV2;
  review: DesignRunReviewDataV2 | null;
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

export function DesignRunPanel({
  session,
  allowedCommands,
  evidence,
  review,
  canonicalSyncStatus,
  onStart,
}: DesignRunPanelProps) {
  const state = useDesignRun(session);
  const [prompt, setPrompt] = useState('');
  const [startState, setStartState] = useState<
    'IDLE' | 'SUBMITTING' | 'CONNECTING' | 'REJECTED'
  >('IDLE');
  const [startFailure, setStartFailure] = useState<string | null>(null);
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

  const start = async (content: string) => {
    if (hasUnreadyEvidence) return;
    setStartState('SUBMITTING');
    setStartFailure(null);
    try {
      const accepted = await onStart({
        prompt: content,
        evidenceIds: evidence.selected.map((item) => item.evidenceId),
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
          <AiChatInput
            id='design-run-composer'
            value={prompt}
            onValueChange={setPrompt}
            onSubmit={(content) => void start(content)}
            disabled={startState === 'SUBMITTING' || hasUnreadyEvidence}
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
          <DesignRunReview review={review} />
          <DesignRunControls
            view={view}
            allowedCommands={allowed}
            review={review}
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
