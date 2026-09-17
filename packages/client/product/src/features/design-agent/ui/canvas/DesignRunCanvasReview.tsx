import { useState, type ReactNode } from 'react';
import { Button } from '@repo/ui-kit/buttons/Button';
import {
  useDesignRunWorkspacePanel,
  type DesignRunWorkspacePanelV2,
} from '../../DesignRunWorkspaceProvider';
import { useDesignRun } from '../../useDesignRun';
import { projectDesignRunSurface } from '../designRunSurface';
import { designRunCanvasApprovalGate } from '../reviewArtifactState';
import { useDesignRunCommands } from '../useDesignRunCommands';
import { useCanvasCheckpointPresentation } from './useCanvasCheckpointPresentation';

/**
 * The design agent's ON-CANVAS review: what the run is doing, and — when the
 * server asks the person for a decision — the decision itself, next to the
 * projected checkpoint it is about. The AI panel stays a conversation; this is
 * where a design is chosen, applied or discarded.
 *
 * It renders nothing without a bound run, so an editor without the design
 * runtime (or with an idle one) shows no chrome at all.
 */
export function DesignRunCanvasReview() {
  const panel = useDesignRunWorkspacePanel();
  if (panel === null) return null;
  return <BoundDesignRunCanvasReview panel={panel} />;
}

const REJECT_REASON = 'Discarded on the canvas';
const CANCEL_REASON = 'Stopped from the canvas';

function BoundDesignRunCanvasReview({
  panel,
}: Readonly<{ panel: DesignRunWorkspacePanelV2 }>) {
  const state = useDesignRun(panel.session);
  const commands = useDesignRunCommands(
    panel.session,
    state,
    panel.allowedCommands,
  );
  useCanvasCheckpointPresentation(panel);
  const [dismissedRunId, setDismissedRunId] = useState<string | null>(null);
  const view = state.viewState;

  if (state.phase === 'FAILED' || state.connectionStatus === 'FATAL') {
    return (
      <Frame label='Design run connection'>
        <p className='text-label text-foreground'>
          The AI connection needs attention.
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
    if (view.authoritativeCommit !== null || dismissedRunId === view.runId)
      return null;
    return (
      <Frame label='Design run result'>
        <p className='text-label text-foreground'>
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
        <p className='text-label text-foreground'>Choose a direction</p>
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
    const gate = designRunCanvasApprovalGate(
      panel.reviewArtifacts,
      panel.reviewState,
      view,
      panel.checkpointPresentation,
    );
    const requirements =
      panel.reviewState?.status === 'READY'
        ? (panel.reviewState.artifact.review.manualRequirements ?? [])
        : [];
    const approveIntent = { kind: 'APPROVE' as const };
    const approveBinding = panel.session.commandAvailability(approveIntent);
    const canApprove =
      commands.allowed.has('APPROVE') &&
      approveBinding.enabled &&
      gate.approvable &&
      requirements.length === 0 &&
      !commands.commandDisabled;
    const blockedReason = !gate.approvable
      ? gate.reason
      : requirements.length > 0
        ? 'This design needs a manual review before it can be applied.'
        : approveBinding.enabled
          ? undefined
          : approveBinding.reason;
    return (
      <Frame label='Apply this design' failure={failure}>
        <p className='text-label text-foreground'>Apply this design?</p>
        {blockedReason ? (
          <p role='status' className='text-label text-foreground-secondary'>
            {blockedReason}
          </p>
        ) : null}
        <Button
          variant='primary'
          disabled={!canApprove}
          aria-label='Apply design'
          onClick={() => void commands.dispatch(approveIntent)}
        >
          Apply
        </Button>
        <DiscardButton commands={commands} />
        {retry}
      </Frame>
    );
  }

  if (interaction?.kind === 'CONFLICT') {
    return (
      <Frame label='Design conflict' failure={failure}>
        <p className='text-label text-foreground'>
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

  return (
    <Frame label='Design run activity' failure={failure}>
      <p role='status' className='text-label text-foreground'>
        {interaction?.kind === 'MANUAL_REVIEW'
          ? 'This design needs a manual review.'
          : `${surface.stage}…`}
      </p>
      {commands.allowed.has('CANCEL') ? (
        <Button
          variant='ghost'
          disabled={commands.commandDisabled}
          aria-label='Stop design run'
          onClick={() =>
            void commands.dispatch({ kind: 'CANCEL', reason: CANCEL_REASON })
          }
        >
          Stop
        </Button>
      ) : null}
      {retry}
    </Frame>
  );
}

function DiscardButton({
  commands,
}: Readonly<{ commands: ReturnType<typeof useDesignRunCommands> }>) {
  if (!commands.allowed.has('REJECT')) return null;
  return (
    <Button
      variant='ghost'
      disabled={commands.commandDisabled}
      aria-label='Discard design'
      onClick={() =>
        void commands.dispatch({ kind: 'REJECT', reason: REJECT_REASON })
      }
    >
      Discard
    </Button>
  );
}

/**
 * The bar itself: pointer-transparent across the surface so the canvas under
 * it stays live, taking the pointer back only over its own box.
 */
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
    <div className='pointer-events-none absolute inset-x-0 top-3 z-20 flex justify-center px-3'>
      <section
        aria-label={label}
        className='pointer-events-auto flex max-w-[min(90vw,640px)] flex-wrap items-center gap-2 rounded-xl border border-app-line bg-app-surface px-3 py-2 shadow-lg'
      >
        {children}
        {failure ? (
          <p role='alert' className='basis-full text-label text-danger'>
            {failure}
          </p>
        ) : null}
      </section>
    </div>
  );
}
