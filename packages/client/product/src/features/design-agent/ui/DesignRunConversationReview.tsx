import { DesignRunProgress } from './DesignRunProgress';
import { InlineNotice } from '@repo/ui-kit/feedback/InlineNotice';
import { designRunActivityMessage } from './designRunActivity';
import { useDesignRunConversationOwner } from '../runtime/designRunConversationOwnership';
import { useDesignApprovalMode } from './designApprovalMode';
import type { ReactNode } from 'react';
import { Button } from '@repo/ui-kit/buttons/Button';
import {
  useDesignRunWorkspacePanel,
  type DesignRunWorkspacePanelV2,
} from '../composition/DesignRunWorkspaceProvider';
import { useDesignRun } from './useDesignRun';
import { projectDesignRunSurface } from './designRunSurface';
import { useDesignRunCommands } from './useDesignRunCommands';
import { revealDesignProposal } from './DesignRunCanvasReview';
import { DesignRunCrystalAuthoring } from './DesignRunCrystalAuthoring';
import type { DesignRunViewStateV2 } from '../runtime/designRunReducer';
import { designRunCommandUnavailableReason } from './designRunCommandReasons';

/** The document's pending design, reviewed inside the AI conversation. */
export function DesignRunConversationReview({
  conversationId,
  embedded = false,
}: Readonly<{ conversationId?: string; embedded?: boolean }> = {}) {
  const panel = useDesignRunWorkspacePanel();
  if (panel === null) return null;
  return (
    <BoundDesignRunConversationReview
      panel={panel}
      conversationId={conversationId}
      embedded={embedded}
    />
  );
}

const REJECT_REASON = 'Rejected in the conversation';

function BoundDesignRunConversationReview({
  panel,
  conversationId,
  embedded,
}: Readonly<{
  panel: DesignRunWorkspacePanelV2;
  conversationId?: string;
  embedded: boolean;
}>) {
  'use no memo';
  // Authority changes when the preview is presented, without replacing the
  // session. React Compiler must not cache its imperative availability reads.
  const state = useDesignRun(panel.session);
  const commands = useDesignRunCommands(
    panel.session,
    state,
    panel.allowedCommands,
  );
  const view = state.viewState;
  const approvalMode = useDesignApprovalMode(
    (store) => store.runs[state.runId ?? '']?.mode,
  );

  const owner = useDesignRunConversationOwner(panel.session, state.runId);
  if (conversationId !== undefined && owner !== conversationId) return null;

  if (state.phase === 'FAILED' || state.connectionStatus === 'FATAL') {
    return (
      <Frame label='Design run connection'>
        <InlineNotice
          severity='warning'
          className='basis-full'
          action={{
            label: 'Reconnect',
            // A failed reconnect lands back in this same state, which keeps
            // the notice and its action on screen.
            onClick: () => void panel.session.restore().catch(() => undefined),
          }}
        >
          {view?.activeCheckpoint?.liveApplication
            ? 'The connection to the design run was lost. Saved layers remain in the document.'
            : 'The connection to the design run was lost.'}
        </InlineNotice>
      </Frame>
    );
  }
  if (view === null) return null;

  const surface = projectDesignRunSurface(view, panel.canonicalSyncStatus);
  const settled = view.outcome !== null || view.authoritativeCommit !== null;
  if (settled) {
    // Keep synchronization visible until the saved document is ready.
    if (
      view.authoritativeCommit !== null &&
      panel.canonicalSyncStatus !== 'SYNCED'
    ) {
      return (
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
    return (
      <Frame label='Design run result'>
        <DesignRunProgress
          message={surface.terminal ?? 'The design run has ended.'}
          awaitingDraft={false}
          progress={view.activity.progress}
          fresh={false}
          embedded={embedded}
          ended
        />
        <CrystalRunBlock panel={panel} view={view} commands={commands} />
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
                title={designRunCommandUnavailableReason(binding)}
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
      presentation?.status === 'PROJECTED' &&
      presentation.nativePresented === true &&
      presentation.bounds;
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
        {presentation?.status === 'BLOCKED' ? (
          <Button
            variant='ghost'
            onClick={() => void panel.session.restore().catch(() => undefined)}
          >
            Retry canvas
          </Button>
        ) : null}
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
  const hasProgressActions =
    commands.allowed.has('RESUME') ||
    commands.commandsPending ||
    commands.uncertainCommands ||
    retry !== null;

  return (
    <Frame label='Design run activity' failure={failure}>
      <DesignRunProgress
        embedded={embedded}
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
          hasProgressActions ? (
            <>
              {commands.allowed.has('RESUME') ? (
                <Button
                  variant='ghost'
                  className='h-7 text-label font-normal'
                  disabled={commands.commandDisabled}
                  onClick={() => void commands.dispatch({ kind: 'RESUME' })}
                >
                  Resume
                </Button>
              ) : null}
              {commands.commandsPending ? (
                <span role='status'>Sending request…</span>
              ) : null}
              {commands.uncertainCommands ? (
                <span role='status'>The request has not been confirmed.</span>
              ) : null}
              {retry}
            </>
          ) : null
        }
      />
      <CrystalRunBlock panel={panel} view={view} commands={commands} />
    </Frame>
  );
}

/**
 * A crystal run writes straight into the document: the conversation shows the
 * steps it wrote, the frames it may write to, and the way to undo it — the
 * same block as the run panel. A candidate run shows none of it.
 */
function CrystalRunBlock({
  panel,
  view,
  commands,
}: Readonly<{
  panel: DesignRunWorkspacePanelV2;
  view: DesignRunViewStateV2;
  commands: ReturnType<typeof useDesignRunCommands>;
}>) {
  if (view.authoring !== 'crystal') return null;
  return (
    <div className='min-w-0 basis-full space-y-3'>
      <DesignRunCrystalAuthoring
        view={view}
        grantAllowed={commands.allowed.has('GRANT_OWNERSHIP')}
        disabled={commands.commandDisabled}
        dispatch={commands.dispatch}
        availability={panel.session.commandAvailability}
      />
    </div>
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
          <InlineNotice severity='error' className='basis-full'>
            {failure}
          </InlineNotice>
        ) : null}
      </section>
    </div>
  );
}
