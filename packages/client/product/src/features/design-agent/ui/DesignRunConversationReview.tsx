import { DesignRunProgress } from './DesignRunProgress';
import { designRunActivityMessage } from './designRunActivity';
import { useDesignRunConversationOwner } from '../runtime/designRunConversationOwnership';
import { useDesignApprovalMode } from './designApprovalMode';
import { useState, type ReactNode } from 'react';
import { Button } from '@repo/ui-kit/buttons/Button';
import {
  useDesignRunWorkspacePanel,
  type DesignRunWorkspacePanelV2,
} from '../composition/DesignRunWorkspaceProvider';
import { useDesignRun } from './useDesignRun';
import { projectDesignRunSurface } from './designRunSurface';
import { useDesignRunCommands } from './useDesignRunCommands';
import { revealDesignProposal } from './DesignRunCanvasReview';

/** The document's pending design, reviewed inside the AI conversation. */
export function DesignRunConversationReview({
  conversationId,
}: Readonly<{ conversationId?: string }> = {}) {
  const panel = useDesignRunWorkspacePanel();
  if (panel === null) return null;
  return (
    <BoundDesignRunConversationReview
      panel={panel}
      conversationId={conversationId}
    />
  );
}

const REJECT_REASON = 'Rejected in the conversation';

function BoundDesignRunConversationReview({
  panel,
  conversationId,
}: Readonly<{ panel: DesignRunWorkspacePanelV2; conversationId?: string }>) {
  'use no memo';
  // Authority changes when the preview is presented, without replacing the
  // session. React Compiler must not cache its imperative availability reads.
  const state = useDesignRun(panel.session);
  const commands = useDesignRunCommands(
    panel.session,
    state,
    panel.allowedCommands,
  );
  const [dismissedRunId, setDismissedRunId] = useState<string | null>(null);
  const view = state.viewState;
  const approvalMode = useDesignApprovalMode(
    (store) => store.runs[state.runId ?? '']?.mode,
  );

  const owner = useDesignRunConversationOwner(panel.session, state.runId);
  if (conversationId !== undefined && owner !== conversationId) return null;

  if (state.phase === 'FAILED' || state.connectionStatus === 'FATAL') {
    return (
      <Frame label='Design run connection'>
        <p className='text-title leading-6 text-foreground'>
          {view?.activeCheckpoint?.liveApplication
            ? 'The AI connection needs attention. Saved layers remain in the document.'
            : 'The AI connection needs attention.'}
        </p>
        <Button
          variant='ghost'
          onClick={() => void panel.session.restore().catch(() => undefined)}
        >
          Reconnect
        </Button>
      </Frame>
    );
  }
  if (view === null) return null;

  const surface = projectDesignRunSurface(view, panel.canonicalSyncStatus);
  const settled = view.outcome !== null || view.authoritativeCommit !== null;
  if (settled) {
    // A commit leaves the document as the result; every other ending is said
    // once and can be put away.
    if (view.authoritativeCommit !== null) {
      return panel.canonicalSyncStatus === 'SYNCED' ? null : (
        <Frame label='Design synchronization'>
          <p
            role='status'
            className='text-title leading-6 text-foreground-secondary'
          >
            Accepted — syncing the canvas…
          </p>
        </Frame>
      );
    }
    if (dismissedRunId === view.runId) return null;
    return (
      <Frame label='Design run result'>
        <p className='text-title leading-6 text-foreground'>
          {surface.terminal ?? 'The design run has ended.'}
        </p>
        <Button variant='ghost' onClick={() => setDismissedRunId(view.runId)}>
          Dismiss
        </Button>
      </Frame>
    );
  }

  const interaction = view.pendingInteraction;
  const failure = commands.commandFailure;
  const retry =
    state.retryableCommandIds.length > 0 ? (
      <Button
        variant='ghost'
        disabled={commands.commandsPending}
        onClick={() =>
          void commands.retryCommand(state.retryableCommandIds[0]!)
        }
      >
        Retry pending request
      </Button>
    ) : null;

  if (interaction?.kind === 'SELECTION') {
    return (
      <Frame label='Choose a design direction' failure={failure}>
        <p className='text-title leading-6 text-foreground'>
          Choose a direction
        </p>
        <div className='flex flex-wrap gap-1'>
          {interaction.candidateIds.map((candidateId, index) => {
            const intent = { kind: 'SELECT_CANDIDATE' as const, candidateId };
            const binding = panel.session.commandAvailability(intent);
            return (
              <Button
                key={candidateId}
                variant='ghost'
                disabled={commands.commandDisabled || !binding.enabled}
                title={binding.enabled ? undefined : binding.reason}
                aria-label={`Choose option ${index + 1}`}
                onClick={() => void commands.dispatch(intent)}
              >
                Option {index + 1}
              </Button>
            );
          })}
        </div>
        <DiscardButton commands={commands} />
        {retry}
      </Frame>
    );
  }

  if (interaction?.kind === 'APPROVAL') {
    const presentation = panel.checkpointPresentation;
    const projected =
      presentation?.status === 'PROJECTED' && presentation.bounds;
    return (
      <Frame label='Review proposed design' failure={failure}>
        <p role='status' className='text-label text-app-label-muted'>
          {projected
            ? approvalMode === 'full'
              ? 'Design on canvas · Full'
              : 'Ready to review on the canvas'
            : presentation?.status === 'BLOCKED'
              ? 'The design could not be shown on the canvas.'
              : 'Preparing the design on the canvas…'}
        </p>
        {projected ? (
          <button
            type='button'
            className='text-caption text-app-label-muted underline underline-offset-2 hover:text-foreground'
            onClick={() => revealDesignProposal(projected)}
          >
            Show design
          </button>
        ) : (
          <DiscardButton commands={commands} />
        )}
        {panel.reviewState?.status === 'FAILED' && panel.onRetryReview ? (
          <Button variant='ghost' onClick={panel.onRetryReview}>
            Retry review
          </Button>
        ) : null}
        {retry}
      </Frame>
    );
  }

  if (interaction?.kind === 'CONFLICT') {
    return (
      <Frame label='Design conflict' failure={failure}>
        <p className='text-title leading-6 text-foreground'>
          The document changed while this design was being made.
        </p>
        <Button
          variant='ghost'
          disabled={commands.commandDisabled}
          onClick={() =>
            void commands.dispatch({
              kind: 'RESOLVE_CONFLICT',
              resolution: 'KEEP_CANONICAL',
            })
          }
        >
          Keep my document
        </Button>
        {retry}
      </Frame>
    );
  }

  const progressFresh =
    view.activity.fresh &&
    state.connectionStatus !== 'CONNECTION_DEGRADED' &&
    state.connectionStatus !== 'RECONCILING';

  return (
    <Frame label='Design run activity' failure={failure}>
      <DesignRunProgress
        message={
          interaction?.kind === 'MANUAL_REVIEW'
            ? 'This design needs a manual review.'
            : designRunActivityMessage(
                view,
                state.connectionStatus === 'CONNECTION_DEGRADED' ||
                  state.connectionStatus === 'RECONCILING',
              )
        }
        awaitingDraft={
          view.activeCheckpoint === null && view.pendingInteraction === null
        }
        progress={view.activity.progress}
        fresh={progressFresh}
        actions={
          <>
            {commands.allowed.has('PAUSE') || commands.allowed.has('RESUME') ? (
              <Button
                variant='ghost'
                className='h-7 text-label font-normal'
                disabled={commands.commandDisabled}
                onClick={() =>
                  void commands.dispatch(
                    commands.allowed.has('RESUME')
                      ? { kind: 'RESUME' }
                      : { kind: 'PAUSE', reason: 'Paused in the conversation' },
                  )
                }
              >
                {commands.allowed.has('RESUME') ? 'Resume' : 'Pause'}
              </Button>
            ) : null}
            {retry}
          </>
        }
      />
    </Frame>
  );
}

function DiscardButton({
  commands,
}: Readonly<{ commands: ReturnType<typeof useDesignRunCommands> }>) {
  const intent = commands.allowed.has('REJECT')
    ? { kind: 'REJECT' as const, reason: REJECT_REASON }
    : commands.allowed.has('CANCEL')
      ? { kind: 'CANCEL' as const, reason: REJECT_REASON }
      : null;
  if (intent === null) return null;
  return (
    <Button
      variant='ghost'
      disabled={commands.commandDisabled}
      aria-label='Reject design'
      onClick={() => void commands.dispatch(intent)}
    >
      Reject
    </Button>
  );
}

/** Inline conversation content; never an overlay over the document. */
function Frame({
  label,
  failure,
  children,
}: Readonly<{
  label: string;
  failure?: string | null;
  children: ReactNode;
}>) {
  return (
    <div className='w-full min-w-0'>
      <section
        aria-label={label}
        className='flex min-w-0 flex-wrap items-center gap-x-2 gap-y-2 text-title leading-6'
      >
        {children}
        {failure ? (
          <p
            role='alert'
            className='basis-full text-label leading-5 text-danger'
          >
            {failure}
          </p>
        ) : null}
      </section>
    </div>
  );
}
