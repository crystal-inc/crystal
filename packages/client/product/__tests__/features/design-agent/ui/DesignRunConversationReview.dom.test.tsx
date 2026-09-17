import {
  act,
  cleanup,
  waitFor,
  render,
  screen,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DesignRunApplicationProvider,
  DesignRunWorkspaceProvider,
  type DesignRunProductRuntimeV2,
  type DesignRunWorkspaceUiSnapshotV2,
} from '@/features/design-agent/DesignRunWorkspaceProvider';
import type {
  DesignRunSessionStateV2,
  DesignRunSessionV2,
} from '@/features/design-agent/designRunSession';
import { DesignRunCanvasReview } from '@/features/design-agent/ui/DesignRunCanvasReview';
import { useCanvasViewportSizeStore } from '@/features/editor/core/stores/canvasViewportSize';
import { useViewportStore } from '@/features/editor/core/stores/viewport';
import { DesignRunConversationReview } from '@/features/design-agent/ui/DesignRunConversationReview';

import { reviewFixture } from '../_reviewFixtures';
import { AiChatTranscript } from '@/features/editor/ai-chat/AiChatTranscript';

const digest = (fill: string) => `sha256:${fill.repeat(64)}`;

function state(
  overrides: Partial<DesignRunSessionStateV2> = {},
): DesignRunSessionStateV2 {
  return {
    scope: { workspaceId: 'workspace-1', documentId: 'document-1' },
    phase: 'ACTIVE',
    requestId: 'request-1',
    runId: 'run-1',
    viewState: null,
    connectionStatus: 'CONNECTED' as never,
    pendingCommandIds: [],
    retryableCommandIds: [],
    lastCommandReceipt: null,
    viewCount: 1,
    viewReady: true,
    failure: null,
    ...overrides,
  };
}

function view(overrides: Record<string, unknown>) {
  return {
    runId: 'run-1',
    status: 'AWAITING_APPROVAL',
    fences: {
      candidateId: 'candidate-1',
      candidateHash: digest('c'),
      evaluationId: 'evaluation-1',
      evaluationHash: digest('e'),
    },
    activity: { fresh: false, stage: null, scope: null },
    activeCheckpoint: {
      sequence: 3,
      checkpointId: 'checkpoint-1',
      checkpointHash: digest('k'),
      candidateId: 'candidate-1',
      candidateHash: digest('c'),
      artifactId: 'artifact-1',
      branchId: null,
    },
    candidateIds: ['candidate-1'],
    pendingInteraction: null,
    commands: [],
    outcome: null,
    authoritativeCommit: null,
    rollback: null,
    allowedCommands: ['APPROVE', 'REJECT', 'CANCEL'],
    reviewArtifacts: {
      completeReviewRef: {
        artifactId: 'review-1',
        artifactHash: digest('r'),
        schemaId: 'review',
      },
    },
    ...overrides,
  } as unknown as NonNullable<DesignRunSessionStateV2['viewState']>;
}

function mount(input: {
  state: DesignRunSessionStateV2;
  snapshot?: Partial<DesignRunWorkspaceUiSnapshotV2>;
  accepted?: boolean;
  availabilityFollowsPresentation?: boolean;
}) {
  const dispatchCommand = vi.fn(async () => ({
    accepted: input.accepted ?? true,
    commandId: 'command-1',
  }));
  let presented = false;
  const onCheckpointPresented = vi.fn(() => {
    presented = true;
    snapshot = { ...snapshot };
    for (const listener of listeners) listener();
  });
  useCanvasViewportSizeStore.setState({
    width: 1200,
    height: 800,
    visible: { x: 400, y: 0, width: 800, height: 800 },
  });
  useViewportStore.getState().setViewport({ x: 0, y: 0, scale: 1 });
  const session = {
    getState: () => input.state,
    subscribe: () => () => undefined,
    start: vi.fn(),
    restore: vi.fn(async () => input.state),
    commandAvailability: (intent: { kind: string }) =>
      intent.kind === 'APPROVE' &&
      input.availabilityFollowsPresentation &&
      !presented
        ? { enabled: false, reason: 'AUTHORITY_GRANT_UNAVAILABLE' }
        : { enabled: true, reason: null },
    dispatchCommand,
    retryCommand: vi.fn(),
    acquireView: vi.fn(async () => undefined),
    disposeView: vi.fn(),
    disposeApplication: vi.fn(),
  } as unknown as DesignRunSessionV2;
  const listeners = new Set<() => void>();
  let snapshot: DesignRunWorkspaceUiSnapshotV2 = {
    startReadiness: { status: 'READY', message: null },
    onRetryStartPolicy: vi.fn(),
    allowedCommands: input.state.viewState?.allowedCommands ?? [],
    evidence: {
      selected: [],
      available: [],
      onSelect: vi.fn(),
      onRemove: vi.fn(),
    },
    review: null,
    reviewArtifacts: input.state.viewState?.reviewArtifacts ?? null,
    startOptions: null,
    canonicalSyncStatus: 'UNKNOWN',
    onCheckpointPresented,
    onPreviewPresented: (hash) => {
      const preview = snapshot.previewState;
      if (preview?.status !== 'READY' || preview.sceneArtifactHash !== hash)
        return;
      snapshot = {
        ...snapshot,
        previewState: { ...preview, status: 'PRESENTED' },
      };
      for (const listener of listeners) listener();
    },
    ...input.snapshot,
  };
  const runtime: DesignRunProductRuntimeV2 = {
    disposeApplication: vi.fn(async () => undefined),
    registry: {
      disposeApplication: vi.fn(async () => undefined),
      forDocument: () => session,
    },
    bindDocument: () => ({
      getSnapshot: () => snapshot,
      subscribe: (listener) => {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
      start: vi.fn(() => true),
    }),
  };
  render(
    <DesignRunApplicationProvider runtime={runtime}>
      <DesignRunWorkspaceProvider
        workspaceId='workspace-1'
        documentId='document-1'
      >
        <DesignRunCanvasReview />
        <AiChatTranscript
          items={[
            {
              kind: 'message',
              id: 'prompt',
              role: 'user',
              content: 'Add rect to canvas',
            },
          ]}
          nodeLabel={() => 'Agent'}
          onOpenNode={() => undefined}
          review={<DesignRunConversationReview />}
        />
      </DesignRunWorkspaceProvider>
    </DesignRunApplicationProvider>,
  );
  return { dispatchCommand, onCheckpointPresented };
}

afterEach(cleanup);

function pendingReview(
  status: 'READY' | 'PRESENTED' = 'READY',
  accepted = true,
) {
  const fixture = reviewFixture();
  return mount({
    accepted,
    availabilityFollowsPresentation: true,
    state: state({
      viewState: { ...fixture.view, allowedCommands: ['APPROVE', 'CANCEL'] },
    }),
    snapshot: {
      checkpointPresentation: {
        status: 'PROJECTED',
        bounds: { x: 0, y: 0, width: 240, height: 160 },
        runId: fixture.view.runId,
        checkpointId: fixture.view.activeCheckpoint!.checkpointId,
        checkpointHash: fixture.view.activeCheckpoint!.checkpointHash,
        candidateId: fixture.view.fences.candidateId!,
        candidateHash: fixture.view.fences.candidateHash!,
      },
      reviewState: {
        status: 'READY',
        artifactHash: fixture.response.artifactHash,
        artifact: fixture.artifact,
      },
      previewState: { ...fixture.presentedPreview, status },
    },
  });
}

describe('DesignRunConversationReview', () => {
  it('can retry a failed review download inside the conversation', async () => {
    const fixture = reviewFixture();
    const onRetryReview = vi.fn();
    mount({
      state: state({ viewState: fixture.view }),
      snapshot: {
        reviewState: { status: 'FAILED', message: 'Download failed' },
        previewState: { status: 'UNAVAILABLE' },
        onRetryReview,
      },
    });
    expect(screen.queryByRole('button', { name: 'Accept design' })).toBeNull();
    await userEvent
      .setup()
      .click(screen.getByRole('button', { name: 'Retry review' }));
    expect(onRetryReview).toHaveBeenCalledOnce();
  });
  it('reviews the main canvas, reports presentation and accepts beside the proposal', async () => {
    const { dispatchCommand, onCheckpointPresented } = pendingReview();
    const conversation = screen.getByRole('log', { name: 'Conversation' });
    expect(within(conversation).queryByRole('img')).toBeNull();
    expect(
      within(conversation).queryByRole('button', { name: 'Accept design' }),
    ).toBeNull();
    expect(
      within(conversation).getByText('Ready to review on the canvas'),
    ).toBeTruthy();
    const accept = screen.getByRole<HTMLButtonElement>('button', {
      name: 'Accept design',
    });
    await waitFor(() => expect(accept.disabled).toBe(false));
    expect(onCheckpointPresented).toHaveBeenCalledOnce();
    await userEvent.setup().click(accept);
    expect(dispatchCommand).toHaveBeenCalledWith({ kind: 'APPROVE' });
  });
  it('does not enable approval from a conversation image when the canvas is unavailable', () => {
    const fixture = reviewFixture();
    mount({
      state: state({ viewState: fixture.view }),
      snapshot: {
        checkpointPresentation: { status: 'NONE' },
        previewState: fixture.presentedPreview,
      },
    });
    expect(screen.queryByRole('button', { name: 'Accept design' })).toBeNull();
    expect(
      screen.getByText('Preparing the design on the canvas…'),
    ).toBeTruthy();
  });
  it('keeps the action row below the proposal when the canvas pans and zooms', async () => {
    pendingReview();
    await waitFor(() =>
      expect(
        screen.getByRole<HTMLButtonElement>('button', { name: 'Accept design' })
          .disabled,
      ).toBe(false),
    );
    act(() =>
      useViewportStore.getState().setViewport({ x: 700, y: 100, scale: 2 }),
    );
    const actions = document.querySelector<HTMLElement>(
      '[data-design-proposal-actions]',
    )!;
    expect(actions.style.left).toBe('540px');
    expect(actions.style.top).toBe('432px');
  });
  it('requires acknowledgements bound to the exact review before accepting', async () => {
    const fixture = reviewFixture();
    const { dispatchCommand } = mount({
      state: state({ viewState: fixture.view }),
      snapshot: {
        reviewState: {
          status: 'READY',
          artifactHash: fixture.response.artifactHash,
          artifact: {
            ...fixture.artifact,
            review: {
              ...fixture.artifact.review,
              manualRequirements: [
                {
                  requirementId: 'contrast',
                  description: 'Confirm readable text',
                },
              ],
            },
          },
        },
        checkpointPresentation: {
          status: 'PROJECTED',
          bounds: { x: 0, y: 0, width: 240, height: 160 },
          runId: fixture.view.runId,
          checkpointId: fixture.view.activeCheckpoint!.checkpointId,
          checkpointHash: fixture.view.activeCheckpoint!.checkpointHash,
          candidateId: fixture.view.fences.candidateId!,
          candidateHash: fixture.view.fences.candidateHash!,
        },
        previewState: fixture.presentedPreview,
      },
    });
    const accept = screen.getByRole<HTMLButtonElement>('button', {
      name: 'Accept design',
    });
    expect(accept.disabled).toBe(true);
    await userEvent
      .setup()
      .click(screen.getByRole('checkbox', { name: 'Confirm readable text' }));
    expect(accept.disabled).toBe(false);
    await userEvent.setup().click(accept);
    expect(dispatchCommand).toHaveBeenCalledWith({
      kind: 'APPROVE',
      reviewedRequirementIds: ['contrast'],
      completeReviewHash: fixture.response.artifactHash,
    });
  });
  it('rejects through the server-authorized cancellation command', async () => {
    const { dispatchCommand } = pendingReview('PRESENTED');
    await userEvent
      .setup()
      .click(screen.getByRole('button', { name: 'Reject design' }));
    expect(dispatchCommand).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'CANCEL' }),
    );
  });
  it('shows a rejected receipt in the conversation', async () => {
    pendingReview('PRESENTED', false);
    await waitFor(() =>
      expect(
        screen.getByRole<HTMLButtonElement>('button', { name: 'Accept design' })
          .disabled,
      ).toBe(false),
    );
    await userEvent
      .setup()
      .click(screen.getByRole('button', { name: 'Accept design' }));
    expect(screen.getByRole('alert').textContent).toContain('rejected');
  });
  it('shows only active status in the conversation, without another Stop', () => {
    mount({
      state: state({ viewState: view({ status: 'GENERATING' }) }),
    });
    expect(
      within(screen.getByRole('log')).getByRole('status').textContent,
    ).toContain('Generating');
    expect(
      screen.queryByRole('button', { name: 'Stop design run' }),
    ).toBeNull();
  });
  it('keeps the accepted state visible while the document synchronizes', () => {
    mount({
      state: state({
        phase: 'TERMINAL',
        viewState: view({
          outcome: { code: 'COMMITTED' },
          authoritativeCommit: { transactionId: 'tx' },
        }),
      }),
      snapshot: { canonicalSyncStatus: 'SYNCING' },
    });
    expect(
      within(screen.getByRole('log')).getByRole('status').textContent,
    ).toContain('Accepted');
  });
});
