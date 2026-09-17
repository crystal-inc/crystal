import { useState, type ReactNode } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { Button } from '@repo/ui-kit/buttons/Button';
import type { Bounds } from '@repo/engine/geometry';
import { useViewportStore } from '@/features/editor/core/stores/viewport';
import {
  useCanvasViewportSizeStore,
  getCanvasVisibleRect,
} from '@/features/editor/core/stores/canvasViewportSize';
import {
  useDesignRunWorkspacePanel,
  type DesignRunWorkspacePanelV2,
} from '../DesignRunWorkspaceProvider';
import { useDesignRun } from '../useDesignRun';
import { designRunCanvasApprovalGate } from './reviewArtifactState';
import { useDesignRunCommands } from './useDesignRunCommands';

export function revealDesignProposal(bounds: Bounds) {
  const visible = getCanvasVisibleRect();
  if (!visible.width || !visible.height) return;
  const viewport = useViewportStore.getState();
  const scale = Math.max(
    0.01,
    Math.min(
      viewport.scale,
      (visible.width - 80) / Math.max(1, bounds.width),
      (visible.height - 140) / Math.max(1, bounds.height),
    ),
  );
  viewport.animateTo({
    scale,
    x: visible.x + visible.width / 2 - (bounds.x + bounds.width / 2) * scale,
    y:
      visible.y +
      (visible.height - 44) / 2 -
      (bounds.y + bounds.height / 2) * scale,
  });
}

/** The checkpoint itself is drawn by the main renderer; only its actions are DOM. */
export function DesignRunCanvasReview() {
  const panel = useDesignRunWorkspacePanel();
  const presentation = panel?.checkpointPresentation;
  const width = useCanvasViewportSizeStore((state) => state.width);
  const height = useCanvasViewportSizeStore((state) => state.height);
  if (
    !panel ||
    presentation?.status !== 'PROJECTED' ||
    !presentation.bounds ||
    !width ||
    !height
  )
    return null;
  return (
    <CanvasProposal
      panel={panel}
      bounds={presentation.bounds}
      checkpointHash={presentation.checkpointHash}
    />
  );
}

function CanvasProposal({
  panel,
  bounds,
  checkpointHash,
}: Readonly<{
  panel: DesignRunWorkspacePanelV2;
  bounds: Bounds;
  checkpointHash: string;
}>) {
  'use no memo';
  const state = useDesignRun(panel.session);
  const x = useViewportStore((viewport) => viewport.x);
  const y = useViewportStore((viewport) => viewport.y);
  const scale = useViewportStore((viewport) => viewport.scale);
  const visible = useCanvasViewportSizeStore((state) => state.visible);
  const view = state.viewState;
  if (!view || view.outcome || view.authoritativeCommit) return null;
  const gate = designRunCanvasApprovalGate(
    panel.reviewArtifacts,
    panel.reviewState,
    view,
    panel.checkpointPresentation,
  );
  return (
    <div
      data-design-proposal-layer
      className='pointer-events-none absolute z-30 overflow-hidden'
      style={{
        left: visible.x,
        top: visible.y,
        width: visible.width,
        height: visible.height,
      }}
    >
      <FocusProposal key={checkpointHash} bounds={bounds} />
      {gate.approvable ? (
        <PresentedCheckpoint
          key={`${checkpointHash}:${panel.reviewState?.status === 'READY' ? panel.reviewState.artifactHash : ''}`}
          report={panel.onCheckpointPresented}
        />
      ) : null}
      {view.pendingInteraction?.kind === 'APPROVAL' ? (
        <div
          data-design-proposal-actions
          className='pointer-events-auto absolute max-w-80 -translate-x-1/2'
          style={{
            left: (bounds.x + bounds.width / 2) * scale + x - visible.x,
            top: (bounds.y + bounds.height) * scale + y - visible.y + 12,
          }}
          onPointerDown={(event) => event.stopPropagation()}
        >
          <ApprovalActions panel={panel} />
        </div>
      ) : null}
    </div>
  );
}

function FocusProposal({ bounds }: Readonly<{ bounds: Bounds }>) {
  useMountEffect(() => {
    revealDesignProposal(bounds);
  });
  return null;
}

function PresentedCheckpoint({ report }: Readonly<{ report?: () => void }>) {
  useMountEffect(() => {
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => report?.());
    });
    return () => cancelAnimationFrame(frame);
  });
  return null;
}

function ApprovalActions({
  panel,
}: Readonly<{ panel: DesignRunWorkspacePanelV2 }>) {
  'use no memo';
  const state = useDesignRun(panel.session);
  const commands = useDesignRunCommands(
    panel.session,
    state,
    panel.allowedCommands,
  );
  const [acknowledgements, setAcknowledgements] = useState<{
    hash: string;
    ids: readonly string[];
  }>({ hash: '', ids: [] });
  const view = state.viewState;
  if (!view) return null;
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
        Retry
      </Button>
    ) : null;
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
    const reviewHash =
      panel.reviewState?.status === 'READY'
        ? panel.reviewState.artifactHash
        : '';
    const acknowledged =
      acknowledgements.hash === reviewHash ? acknowledgements.ids : [];
    const requirementsComplete = requirements.every((item) =>
      acknowledged.includes(item.requirementId),
    );
    const approveIntent = {
      kind: 'APPROVE' as const,
      ...(requirements.length > 0
        ? {
            reviewedRequirementIds: acknowledged,
            completeReviewHash: reviewHash,
          }
        : {}),
    };

    const approveBinding = panel.session.commandAvailability(approveIntent);
    const canApprove =
      commands.allowed.has('APPROVE') &&
      approveBinding.enabled &&
      gate.approvable &&
      requirementsComplete &&
      !commands.commandDisabled;
    const blockedReason = !gate.approvable
      ? gate.reason
      : !requirementsComplete
        ? 'Confirm the required review items before accepting.'
        : approveBinding.enabled
          ? undefined
          : approveBinding.reason;
    return (
      <Frame label='Review proposed design' failure={failure}>
        {requirements.map((item) => (
          <label
            key={item.requirementId}
            className='flex w-full items-start gap-2 text-label'
          >
            <input
              type='checkbox'
              checked={acknowledged.includes(item.requirementId)}
              onChange={(event) =>
                setAcknowledgements({
                  hash: reviewHash,
                  ids: event.currentTarget.checked
                    ? [...acknowledged, item.requirementId]
                    : acknowledged.filter((id) => id !== item.requirementId),
                })
              }
            />
            {item.description}
          </label>
        ))}
        <Button
          variant='ghost'
          disabled={!canApprove}
          aria-label='Accept design'
          title={blockedReason}
          onClick={() => void commands.dispatch(approveIntent)}
        >
          {commands.commandsPending ? 'Saving…' : 'Accept'}
        </Button>
        <DiscardButton commands={commands} />
        {blockedReason ? (
          <p
            role='status'
            className='basis-full text-label text-foreground-secondary'
          >
            {blockedReason}
          </p>
        ) : null}
        {panel.reviewState?.status === 'FAILED' && panel.onRetryReview ? (
          <Button onClick={panel.onRetryReview}>Retry review</Button>
        ) : null}
        {retry}
      </Frame>
    );
  }

  return null;
}
function DiscardButton({
  commands,
}: Readonly<{ commands: ReturnType<typeof useDesignRunCommands> }>) {
  const intent = commands.allowed.has('REJECT')
    ? { kind: 'REJECT' as const, reason: 'Rejected on the canvas' }
    : commands.allowed.has('CANCEL')
      ? { kind: 'CANCEL' as const, reason: 'Rejected on the canvas' }
      : null;
  return intent ? (
    <Button
      variant='ghost'
      disabled={commands.commandDisabled}
      aria-label='Reject design'
      onClick={() => void commands.dispatch(intent)}
    >
      Reject
    </Button>
  ) : null;
}
function Frame({
  label,
  failure,
  children,
}: Readonly<{ label: string; failure?: string | null; children: ReactNode }>) {
  return (
    <section
      aria-label={label}
      className='flex flex-wrap items-center gap-1 rounded-lg bg-app-surface p-1 text-caption shadow-md ring-1 ring-black/5 dark:ring-white/10 [&_button]:h-7 [&_button]:px-2 [&_button]:text-caption'
    >
      {children}
      {failure ? (
        <p
          role='alert'
          className='basis-full px-2 py-1 text-caption text-danger'
        >
          {failure}
        </p>
      ) : null}
    </section>
  );
}
