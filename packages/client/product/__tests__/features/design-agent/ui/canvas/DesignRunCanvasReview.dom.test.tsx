import { cleanup, render, screen } from '@testing-library/react';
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
import { DesignRunCanvasReview } from '@/features/design-agent/ui/canvas/DesignRunCanvasReview';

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

function approvalInteraction() {
  return {
    kind: 'APPROVAL' as const,
    approvalId: 'approval-1',
    approvalHash: digest('a'),
    evaluationId: 'evaluation-1',
    evaluationHash: digest('e'),
    transactionHash: digest('t'),
    expiresAt: '2099-01-01T00:00:00.000Z',
  };
}

function readyReview() {
  return {
    status: 'READY' as const,
    artifactHash: digest('r'),
    artifact: {
      binding: {
        runId: 'run-1',
        candidateId: 'candidate-1',
        candidateHash: digest('c'),
        evaluationId: 'evaluation-1',
        evaluationHash: digest('e'),
        transactionHash: digest('t'),
      },
      review: {},
    } as never,
  };
}

function mount(input: {
  state: DesignRunSessionStateV2;
  snapshot?: Partial<DesignRunWorkspaceUiSnapshotV2>;
}) {
  const dispatchCommand = vi.fn(async () => ({
    accepted: true,
    commandId: 'command-1',
  }));
  const onCheckpointPresented = vi.fn();
  const session = {
    getState: () => input.state,
    subscribe: () => () => undefined,
    start: vi.fn(),
    restore: vi.fn(async () => input.state),
    commandAvailability: () => ({ enabled: true, reason: null }),
    dispatchCommand,
    retryCommand: vi.fn(),
    acquireView: vi.fn(async () => undefined),
    disposeView: vi.fn(),
    disposeApplication: vi.fn(),
  } as unknown as DesignRunSessionV2;
  const snapshot: DesignRunWorkspaceUiSnapshotV2 = {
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
      subscribe: () => () => undefined,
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
      </DesignRunWorkspaceProvider>
    </DesignRunApplicationProvider>,
  );
  return { dispatchCommand, onCheckpointPresented };
}

afterEach(cleanup);

describe('DesignRunCanvasReview', () => {
  it('renders nothing without a composed design runtime or an active run', () => {
    render(
      <DesignRunApplicationProvider runtime={null}>
        <DesignRunWorkspaceProvider workspaceId='w' documentId='d'>
          <DesignRunCanvasReview />
        </DesignRunWorkspaceProvider>
      </DesignRunApplicationProvider>,
    );
    expect(screen.queryByRole('region')).toBeNull();
    cleanup();
    mount({ state: state({ phase: 'IDLE', runId: null }) });
    expect(screen.queryByRole('region')).toBeNull();
  });

  it('shows the run stage with a stop control while the agent is working', async () => {
    const user = userEvent.setup();
    const { dispatchCommand } = mount({
      state: state({ viewState: view({ status: 'GENERATING' }) }),
    });
    expect(
      screen.getByRole('region', { name: 'Design run activity' }).textContent,
    ).toContain('Generating…');
    await user.click(screen.getByRole('button', { name: 'Stop design run' }));
    expect(dispatchCommand).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'CANCEL' }),
    );
  });

  it('offers the candidate choice on the canvas', async () => {
    const user = userEvent.setup();
    const { dispatchCommand } = mount({
      state: state({
        viewState: view({
          status: 'AWAITING_SELECTION',
          candidateIds: ['candidate-1', 'candidate-2'],
          allowedCommands: ['SELECT_CANDIDATE', 'REJECT'],
          pendingInteraction: {
            kind: 'SELECTION',
            candidateIds: ['candidate-1', 'candidate-2'],
            evaluationId: 'evaluation-1',
            evaluationHash: digest('e'),
          },
        }),
      }),
    });
    await user.click(screen.getByRole('button', { name: 'Choose option 2' }));
    expect(dispatchCommand).toHaveBeenCalledWith({
      kind: 'SELECT_CANDIDATE',
      candidateId: 'candidate-2',
    });
  });

  it('keeps Apply disabled until the projected checkpoint is the reviewed candidate, then approves and discards from the canvas', async () => {
    const user = userEvent.setup();
    const approval = view({ pendingInteraction: approvalInteraction() });
    const { dispatchCommand, onCheckpointPresented } = mount({
      state: state({ viewState: approval }),
      snapshot: {
        reviewState: readyReview(),
        checkpointPresentation: { status: 'NONE' },
      },
    });
    const apply = screen.getByRole<HTMLButtonElement>('button', {
      name: 'Apply design',
    });
    expect(apply.disabled).toBe(true);
    expect(screen.getByRole('status').textContent).toContain(
      'Preparing the review of this design…',
    );
    expect(onCheckpointPresented).not.toHaveBeenCalled();
    cleanup();

    const projected = mount({
      state: state({ viewState: approval }),
      snapshot: {
        reviewState: readyReview(),
        checkpointPresentation: {
          status: 'PROJECTED',
          runId: 'run-1',
          checkpointId: 'checkpoint-1',
          checkpointHash: digest('k'),
          candidateId: 'candidate-1',
          candidateHash: digest('c'),
        },
      },
    });
    expect(projected.onCheckpointPresented).toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Apply design' }));
    expect(projected.dispatchCommand).toHaveBeenCalledWith({ kind: 'APPROVE' });
    await user.click(screen.getByRole('button', { name: 'Discard design' }));
    expect(projected.dispatchCommand).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'REJECT' }),
    );
    void dispatchCommand;
  });

  it('names a stale projection instead of approving what the canvas no longer shows', () => {
    mount({
      state: state({ viewState: view({ pendingInteraction: approvalInteraction() }) }),
      snapshot: {
        reviewState: readyReview(),
        checkpointPresentation: {
          status: 'STALE',
          runId: 'run-1',
          checkpointId: 'checkpoint-1',
          checkpointHash: digest('k'),
          candidateId: 'candidate-1',
          candidateHash: digest('c'),
        },
      },
    });
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Apply design' })
        .disabled,
    ).toBe(true);
    expect(screen.getByRole('status').textContent).toContain(
      'The document changed under this design.',
    );
  });

  it('says how a run ended and can be dismissed, but a commit leaves only the document', async () => {
    const user = userEvent.setup();
    mount({
      state: state({
        phase: 'TERMINAL',
        viewState: view({ outcome: { code: 'REJECTED' } }),
      }),
    });
    expect(
      screen.getByRole('region', { name: 'Design run result' }).textContent,
    ).toContain('Rejected');
    await user.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByRole('region')).toBeNull();
    cleanup();
    mount({
      state: state({
        phase: 'TERMINAL',
        viewState: view({
          outcome: { code: 'COMMITTED' },
          authoritativeCommit: { transactionId: 'transaction-1' },
        }),
      }),
    });
    expect(screen.queryByRole('region')).toBeNull();
  });
});
