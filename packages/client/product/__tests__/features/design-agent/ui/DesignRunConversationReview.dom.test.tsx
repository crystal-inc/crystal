import {
  bindDesignRunConversation,
  getDesignRunConversationOwner,
} from '@/features/design-agent/runtime/designRunConversationOwnership';
import { StrictMode } from 'react';
import { useDesignApprovalMode } from '@/features/design-agent/ui/designApprovalMode';
import {
  act,
  cleanup,
  waitFor,
  render,
  screen,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { createNode } from '@repo/engine/nodes';
import { createDesignRunViewState } from '@/features/design-agent/runtime/designRunReducer';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import {
  agentOriginFor,
  releaseAgentOrigins,
} from '@/features/editor/core/workspace/agentOrigins';
import { snapshot as runSnapshot } from '../_eventFixtures';
import {
  DesignRunApplicationProvider,
  DesignRunWorkspaceProvider,
  type DesignRunProductRuntimeV2,
  type DesignRunWorkspaceUiSnapshotV2,
} from '@/features/design-agent/composition/DesignRunWorkspaceProvider';
import type {
  DesignRunSessionStateV2,
  DesignRunSessionV2,
} from '@/features/design-agent/runtime/designRunSession';
import { DesignRunCanvasReview } from '@/features/design-agent/ui/DesignRunCanvasReview';
import { useCanvasViewportSizeStore } from '@/features/editor/core/stores/canvasViewportSize';
import { useViewportStore } from '@/features/editor/core/stores/viewport';
import { DesignRunConversationReview } from '@/features/design-agent/ui/DesignRunConversationReview';

import { reviewFixture } from '../_reviewFixtures';
import { AiChatTranscript } from '@/features/editor/ai-chat/AiChatTranscript';
import { AiChatSpace } from '@/features/editor/ai-chat/AiChatSpace';
import {
  agentNode,
  runningAgentRun,
} from '../../../editor/ai-chat/_agentRunFixtures';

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
    connectionStatus: 'STREAMING',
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
  conversationId?: string;
  agentRun?: ReturnType<typeof runningAgentRun>;
}) {
  const dispatchCommand = vi.fn(async () => ({
    accepted: input.accepted ?? true,
    commandId: 'command-1',
  }));
  let presented = false;
  const completeNativePresentation = vi.fn(() => {
    presented = true;
    snapshot = {
      ...snapshot,
      checkpointPresentation:
        snapshot.checkpointPresentation?.status === 'PROJECTED'
          ? { ...snapshot.checkpointPresentation, nativePresented: true }
          : snapshot.checkpointPresentation,
    };
    for (const listener of listeners) listener();
  });
  useCanvasViewportSizeStore.setState({
    width: 1200,
    height: 800,
    visible: { x: 400, y: 0, width: 800, height: 800 },
  });
  useViewportStore.getState().setViewport({ x: 0, y: 0, scale: 1 });
  const sessionListeners = new Set<() => void>();
  const session = {
    getState: () => input.state,
    subscribe: (listener: () => void) => {
      sessionListeners.add(listener);
      return () => sessionListeners.delete(listener);
    },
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
    <StrictMode>
      <DesignRunApplicationProvider runtime={runtime}>
        <DesignRunWorkspaceProvider
          workspaceId='workspace-1'
          documentId='document-1'
        >
          <DesignRunCanvasReview />
          {input.agentRun ? (
            <AiChatSpace
              task={{
                id: input.conversationId ?? 'chat',
                title: 'Design',
                selectedModel: 'model',
                messages: [],
              }}
              availableModels={[]}
              onSelectModel={() => undefined}
              onSendMessage={() => false}
              agentRun={input.agentRun}
            />
          ) : (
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
              review={
                <DesignRunConversationReview
                  conversationId={input.conversationId}
                />
              }
            />
          )}
        </DesignRunWorkspaceProvider>
      </DesignRunApplicationProvider>
    </StrictMode>,
  );
  return {
    session,
    dispatchCommand,
    completeNativePresentation,
    getSnapshot: () => snapshot,
    updateState(update: Partial<DesignRunSessionStateV2>) {
      input.state = { ...input.state, ...update };
      for (const listener of sessionListeners) listener();
    },
    updateSnapshot(update: Partial<DesignRunWorkspaceUiSnapshotV2>) {
      snapshot = { ...snapshot, ...update };
      for (const listener of listeners) listener();
    },
  };
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  sessionStorage.clear();
  useDesignApprovalMode.setState({ preferred: 'accept', runs: {} });
});

it('briefly outlines each changed element without replaying the flash on progress updates', () => {
  vi.useFakeTimers();
  vi.spyOn(useViewportStore.getState(), 'animateTo').mockImplementation(
    () => {},
  );
  const title = {
    nodeId: 'hero-title',
    sequence: 2,
    bounds: { x: 420, y: 160, width: 240, height: 32 },
  };
  const button = {
    nodeId: 'hero-button',
    sequence: 2,
    bounds: { x: 420, y: 220, width: 120, height: 40 },
  };
  const mounted = mount({
    state: state({
      viewState: view({
        status: 'GENERATING',
        activity: {
          fresh: true,
          stage: 'GENERATING',
          scope: 'Design',
          emittedAt: '2026-09-18T12:00:00.000Z',
          progress: {
            stage: 'GENERATING',
            message: 'Creating hero',
            completedWorkUnits: 0,
            totalWorkUnits: 1,
            waitingReason: null,
            observedAt: '2026-09-18T12:00:00.000Z',
            workUnits: [
              {
                workUnitId: 'hero',
                label: 'Hero',
                status: 'RUNNING',
                scope: 'Hero',
                branchId: 'branch',
                targetEntityIds: ['hero-frame'],
              },
            ],
          },
        },
      }),
    }),
    snapshot: {
      checkpointPresentation: {
        status: 'PROJECTED',
        nativePresented: true,
        runId: 'run-1',
        checkpointId: 'checkpoint-2',
        checkpointHash: digest('k'),
        candidateId: 'candidate-2',
        candidateHash: digest('c'),
        bounds: { x: 400, y: 100, width: 400, height: 400 },
        regionBounds: {
          'hero-frame': { x: 400, y: 100, width: 400, height: 400 },
        },
        activityTargets: {
          'hero-frame': button,
          'hero-title': title,
          'hero-button': button,
        },
      },
    },
  });
  const outlines = () => [
    ...document.querySelectorAll('[data-design-run-presence] rect'),
  ];
  expect(
    outlines().map((outline) => ({
      x: outline.getAttribute('x'),
      y: outline.getAttribute('y'),
      width: outline.getAttribute('width'),
      height: outline.getAttribute('height'),
    })),
  ).toEqual([
    { x: '420', y: '220', width: '120', height: '40' },
    { x: '420', y: '160', width: '240', height: '32' },
  ]);
  const initialOutlines = outlines();
  const cursor = document.querySelector<HTMLElement>(
    '[data-design-work-unit="hero"]',
  )!;
  expect(cursor.style.transform).toBe('translate3d(444px, 240px, 0)');
  act(() =>
    useViewportStore.getState().setViewport({ x: 600, y: 50, scale: 2 }),
  );
  expect(cursor.style.transform).toBe('translate3d(444px, 240px, 0)');
  expect(cursor.parentElement?.style.transform).toBe(
    'translate3d(200px, 50px, 0) scale(2)',
  );
  expect(cursor.firstElementChild?.getAttribute('style')).toContain(
    'scale(0.5)',
  );
  expect(outlines()[0]?.parentElement?.getAttribute('transform')).toBe(
    'translate(200 50) scale(2)',
  );
  expect(useViewportStore.getState()).toMatchObject({
    x: 600,
    y: 50,
    scale: 2,
  });
  act(() => vi.advanceTimersByTime(800));
  const currentView = mounted.session.getState().viewState!;
  act(() =>
    mounted.updateState({
      viewState: {
        ...currentView,
        activity: { ...currentView.activity, presenceOrdinal: 99 },
      },
    }),
  );
  expect(outlines()).toEqual(initialOutlines);
  act(() => vi.advanceTimersByTime(800));
  expect(outlines()).toEqual([]);
  expect(document.querySelector('[data-design-work-unit="hero"]')).toBeTruthy();
  const nextButton = {
    ...button,
    sequence: 3,
    bounds: { ...button.bounds, y: 260 },
  };
  const presentation = mounted.getSnapshot().checkpointPresentation;
  if (presentation?.status !== 'PROJECTED')
    throw new Error('Expected projected checkpoint');
  act(() =>
    mounted.updateSnapshot({
      checkpointPresentation: {
        ...presentation,
        checkpointId: 'checkpoint-3',
        activityTargets: {
          'hero-frame': nextButton,
          'hero-title': title,
          'hero-button': nextButton,
        },
      },
    }),
  );
  expect(outlines()).toHaveLength(1);
  expect(outlines()[0]?.getAttribute('y')).toBe('260');
  expect(cursor.style.transform).toBe('translate3d(444px, 280px, 0)');
  expect(useViewportStore.getState()).toMatchObject({
    x: 600,
    y: 50,
    scale: 2,
  });
});

it('anchors unscoped activity to a verified element and hides it when that geometry is unavailable', () => {
  vi.spyOn(useViewportStore.getState(), 'animateTo').mockImplementation(
    () => {},
  );
  const mounted = mount({
    state: state({
      viewState: view({
        status: 'GENERATING',
        activity: {
          fresh: true,
          stage: 'GENERATING',
          scope: 'Design',
          emittedAt: '2026-09-18T12:00:00.000Z',
        },
      }),
    }),
  });
  expect(document.querySelector('[data-design-run-presence]')).toBeNull();
  const presentation = {
    status: 'PROJECTED' as const,
    runId: 'run-1',
    checkpointId: 'checkpoint-2',
    checkpointHash: digest('k'),
    candidateId: 'candidate-2',
    candidateHash: digest('c'),
    bounds: { x: 400, y: 100, width: 400, height: 400 },
    activityTargets: {
      title: {
        nodeId: 'hero-title',
        sequence: 2,
        bounds: { x: 420, y: 160, width: 240, height: 32 },
      },
    },
  };
  act(() => mounted.updateSnapshot({ checkpointPresentation: presentation }));
  const cursor = document.querySelector<HTMLElement>(
    '[data-design-work-unit="design"]',
  )!;
  expect(cursor.dataset.designCheckpointNode).toBe('hero-title');
  expect(cursor.style.transform).toBe('translate3d(444px, 176px, 0)');
  const activeState = mounted.session.getState();
  for (const connectionStatus of [
    'CONNECTING',
    'CONNECTION_DEGRADED',
    'RECONCILING',
    'FATAL',
    'CLOSED',
  ] as const) {
    act(() => mounted.updateState({ connectionStatus }));
    expect(document.querySelector('[data-design-run-presence]')).toBeNull();
    act(() => mounted.updateState(activeState));
  }
  for (const viewState of [
    {
      ...activeState.viewState!,
      activity: {
        ...activeState.viewState!.activity,
        fresh: false,
        emittedAt: null,
      },
    },
    { ...activeState.viewState!, status: 'PAUSED' as const },
    { ...activeState.viewState!, status: 'PAUSE_REQUESTED' as const },
    view({ ...activeState.viewState!, outcome: { code: 'COMMITTED' } }),
  ]) {
    act(() => mounted.updateState({ viewState }));
    expect(document.querySelector('[data-design-run-presence]')).toBeNull();
    act(() => mounted.updateState(activeState));
  }
  act(() => mounted.updateState({ phase: 'TERMINAL' }));
  expect(document.querySelector('[data-design-run-presence]')).toBeNull();
  act(() => mounted.updateState(activeState));
  act(() =>
    mounted.updateSnapshot({
      checkpointPresentation: { ...presentation, status: 'STALE' },
    }),
  );
  expect(document.querySelector('[data-design-run-presence]')).toBeNull();
});

function pendingReview(
  status: 'READY' | 'PRESENTED' = 'READY',
  accepted = true,
  nativePresented = true,
) {
  const fixture = reviewFixture();
  const mounted = mount({
    accepted,
    availabilityFollowsPresentation: true,
    state: state({
      viewState: { ...fixture.view, allowedCommands: ['APPROVE', 'CANCEL'] },
    }),
    snapshot: {
      checkpointPresentation: {
        status: 'PROJECTED',
        nativePresented: false,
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
  if (nativePresented) act(() => mounted.completeNativePresentation());
  return mounted;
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
  it('Full approves once after verified canvas presentation without an Accept click', async () => {
    useDesignApprovalMode.getState().bind(reviewFixture().view.runId, 'full');
    const { dispatchCommand, completeNativePresentation } = pendingReview(
      'READY',
      true,
      false,
    );
    expect(dispatchCommand).not.toHaveBeenCalled();
    act(() => completeNativePresentation());
    await waitFor(() =>
      expect(dispatchCommand).toHaveBeenCalledWith({ kind: 'APPROVE' }),
    );
    expect(completeNativePresentation).toHaveBeenCalled();
    expect(dispatchCommand).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Accept design' })).toBeNull();
  });
  it('changing the next-run preference never auto-accepts an existing proposal', async () => {
    useDesignApprovalMode.getState().choose('full');
    const { dispatchCommand, completeNativePresentation } = pendingReview();
    await waitFor(() => expect(completeNativePresentation).toHaveBeenCalled());
    expect(dispatchCommand).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Accept design' })).toBeTruthy();
  });
  it('a rejected automatic approval shows the error and allows manual recovery without retrying itself', async () => {
    useDesignApprovalMode.getState().bind(reviewFixture().view.runId, 'full');
    const { dispatchCommand } = pendingReview('READY', false);
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    expect(dispatchCommand).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Accept design' })).toBeTruthy();
  });
  it('reviews the main canvas, reports presentation and accepts beside the proposal', async () => {
    const { dispatchCommand, completeNativePresentation } = pendingReview();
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
    expect(completeNativePresentation).toHaveBeenCalledOnce();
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
  it.each(['accept', 'full'] as const)(
    'requires exact review acknowledgements even in %s mode',
    async (mode) => {
      const fixture = reviewFixture();
      useDesignApprovalMode.getState().bind(fixture.view.runId, mode);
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
            nativePresented: true,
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
    },
  );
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

it('reveals the first progressive checkpoint once and leaves the camera alone afterwards', async () => {
  const animate = vi
    .spyOn(useViewportStore.getState(), 'animateTo')
    .mockImplementation(() => undefined);
  const presentation = {
    status: 'PROJECTED' as const,
    runId: 'run-1',
    checkpointId: 'checkpoint-1',
    checkpointHash: digest('k'),
    candidateId: 'candidate-1',
    candidateHash: digest('c'),
    bounds: { x: 0, y: 0, width: 400, height: 300 },
  };
  const mounted = mount({
    state: state({ viewState: view({ status: 'PLANNING' }) }),
    snapshot: { checkpointPresentation: presentation },
  });
  await waitFor(() => expect(animate).toHaveBeenCalledTimes(1));
  act(() =>
    mounted.updateSnapshot({
      checkpointPresentation: {
        ...presentation,
        checkpointId: 'checkpoint-2',
        checkpointHash: digest('j'),
        bounds: { x: 0, y: 0, width: 400, height: 900 },
      },
    }),
  );
  expect(animate).toHaveBeenCalledTimes(1);
  animate.mockRestore();
});

it('shows parallel work in conversation and native regions without duplicate run controls', async () => {
  // Keep autofocus animation independent from the cursor placement assertion.
  vi.spyOn(useViewportStore.getState(), 'animateTo').mockImplementation(
    () => {},
  );
  const progress = {
    stage: 'GENERATING',
    message: 'Creating page sections',
    completedWorkUnits: 1,
    totalWorkUnits: 3,
    waitingReason: null,
    observedAt: '2026-09-18T12:00:00.000Z',
    workUnits: [
      {
        workUnitId: 'hero',
        label: 'Hero',
        status: 'RUNNING',
        scope: 'Hero',
        branchId: 'branch',
        targetEntityIds: ['hero-frame'],
      },
      {
        workUnitId: 'footer',
        label: 'Footer',
        status: 'WAITING',
        scope: 'Footer',
        branchId: 'branch',
        targetEntityIds: ['footer-frame'],
      },
    ],
  };
  const mounted = mount({
    conversationId: 'conversation-1',
    state: state({
      viewState: view({
        status: 'GENERATING',
        activity: {
          stage: 'GENERATING',
          scope: 'Design',
          fresh: true,
          emittedAt: progress.observedAt,
          progress,
        },
      }),
    }),
    snapshot: {
      checkpointPresentation: {
        status: 'PROJECTED',
        nativePresented: true,
        runId: 'run-1',
        checkpointId: 'checkpoint-1',
        checkpointHash: digest('k'),
        candidateId: 'candidate-1',
        candidateHash: digest('c'),
        bounds: { x: 0, y: 0, width: 400, height: 800 },
        regionBounds: {
          'hero-frame': { x: 0, y: 0, width: 400, height: 400 },
          'footer-frame': { x: 0, y: 600, width: 400, height: 200 },
        },
      },
    },
  });
  expect(
    screen.queryByRole('region', { name: 'Design run activity' }),
  ).toBeNull();
  act(() =>
    bindDesignRunConversation(mounted.session, 'run-1', 'conversation-1'),
  );
  await waitFor(() =>
    expect(screen.getByRole('status').textContent).toBe(
      'Creating page sections',
    ),
  );
  expect(screen.getByText('1 of 3 tasks completed')).toBeTruthy();
  expect(document.querySelector('[data-design-work-unit="hero"]')).toBeTruthy();
  expect(
    document.querySelector('[data-design-work-unit="footer"]'),
  ).toBeTruthy();
  expect(screen.queryByRole('button', { name: /stop/i })).toBeNull();
  const heroCursor = document.querySelector<HTMLElement>(
    '[data-design-work-unit="hero"]',
  )!;
  const initialPosition = heroCursor.style.transform;
  act(() =>
    mounted.updateSnapshot({
      checkpointPresentation: {
        status: 'PROJECTED',
        nativePresented: true,
        runId: 'run-1',
        checkpointId: 'checkpoint-2',
        checkpointHash: digest('k'),
        candidateId: 'candidate-2',
        candidateHash: digest('c'),
        regionBounds: {
          'hero-frame': { x: 0, y: 0, width: 400, height: 400 },
          'footer-frame': { x: 0, y: 600, width: 400, height: 200 },
        },
        activityTargets: {
          'hero-frame': {
            nodeId: 'hero-title',
            sequence: 2,
            bounds: { x: 120, y: 160, width: 40, height: 20 },
          },
        },
      },
    }),
  );
  expect(heroCursor.style.transform).not.toBe(initialPosition);
  expect(heroCursor.style.transform).toBe('translate3d(140px, 170px, 0)');
  expect(heroCursor.dataset.designCheckpointNode).toBe('hero-title');
  expect(heroCursor.className).toContain('motion-reduce:transition-none');
  const currentView = mounted.session.getState().viewState!;
  act(() =>
    mounted.updateState({
      viewState: {
        ...currentView,
        activity: { ...currentView.activity, presenceOrdinal: 99 },
      },
    }),
  );
  expect(heroCursor.style.transform).toBe('translate3d(140px, 170px, 0)');
  act(() =>
    mounted.updateState({
      runId: 'run-2',
      viewState: { ...currentView, runId: 'run-2' },
    }),
  );
  expect(document.querySelector('[data-design-work-unit="hero"]')).toBeNull();
  expect(
    document.querySelector('[data-design-checkpoint-node="hero-title"]'),
  ).toBeNull();
  act(() =>
    bindDesignRunConversation(mounted.session, 'run-1', 'another-conversation'),
  );
  expect(
    screen.queryByRole('region', { name: 'Design run activity' }),
  ).toBeNull();
});

it('restores the conversation binding when the document session is recreated after reload', () => {
  const first = mount({
    state: state({ viewState: view({}) }),
    conversationId: 'owner-chat',
  });
  act(() => bindDesignRunConversation(first.session, 'run-1', 'owner-chat'));
  cleanup();
  const restored = mount({
    state: state({ viewState: view({}) }),
    conversationId: 'owner-chat',
  });
  expect(getDesignRunConversationOwner(restored.session, 'run-1')).toBe(
    'owner-chat',
  );
  expect(
    getDesignRunConversationOwner(restored.session, 'other-run'),
  ).toBeNull();
});

it('shows admitted planning and provider waits before any checkpoint as service progress in the owning conversation', () => {
  const planning = view({
    status: 'PLANNING',
    activeCheckpoint: null,
    activity: {
      fresh: true,
      stage: 'PLANNING',
      scope: 'Design',
      progress: {
        stage: 'PLANNING',
        message: 'Planning the page layout',
        workUnits: [
          {
            workUnitId: 'plan',
            label: 'Page layout',
            status: 'WAITING',
            scope: 'Design',
            branchId: null,
          },
        ],
        completedWorkUnits: 0,
        totalWorkUnits: null,
        waitingReason: 'Waiting for the layout plan',
        observedAt: '2026-09-18T12:00:00.000Z',
      },
    },
  });
  const mounted = mount({
    conversationId: 'conversation-progress',
    state: state({ viewState: planning }),
  });
  expect(
    within(screen.getByRole('log', { name: 'Conversation' })).queryByText(
      'Planning the page layout',
    ),
  ).toBeNull();
  act(() =>
    bindDesignRunConversation(
      mounted.session,
      'run-1',
      'conversation-progress',
    ),
  );
  const progress = screen.getByRole('region', { name: 'Design run activity' });
  expect(within(progress).getByText('Canvas design')).toBeTruthy();
  expect(
    within(progress).getByText('Waiting for the first canvas draft'),
  ).toBeTruthy();
  expect(
    within(progress).getByText('Waiting for the layout plan'),
  ).toBeTruthy();
  expect(within(progress).getByText('Waiting')).toBeTruthy();
  expect(within(progress).queryByText('Working')).toBeNull();
  expect(progress.closest('[data-message-role="assistant"]')).toBeNull();
  expect(within(progress).queryByRole('button', { name: /stop/i })).toBeNull();

  act(() =>
    mounted.updateState({
      viewState: {
        ...planning,
        activity: { ...planning.activity, fresh: false },
      },
    }),
  );
  expect(
    within(progress).getByText('Last reported progress · awaiting an update'),
  ).toBeTruthy();
  expect(
    within(progress).queryByText('Waiting for the layout plan'),
  ).toBeNull();
  expect(within(progress).getByText('Awaiting update')).toBeTruthy();
  expect(progress.querySelector('.animate-pulse')).toBeNull();
});

it('labels undispatched sections as not started even when progress is stale', () => {
  const mounted = mount({
    conversationId: 'conversation-skipped',
    state: state({
      viewState: view({
        status: 'GENERATING',
        activity: {
          fresh: false,
          stage: 'GENERATING',
          scope: 'Design',
          progress: {
            stage: 'GENERATING',
            message: 'Building design regions',
            workUnits: [
              {
                workUnitId: 'hero',
                label: 'Hero',
                status: 'FAILED',
                scope: 'Hero',
                branchId: 'branch',
              },
              {
                workUnitId: 'footer',
                label: 'Footer',
                status: 'SKIPPED',
                scope: 'Footer',
                branchId: 'branch',
              },
            ],
            completedWorkUnits: 0,
            totalWorkUnits: 2,
            waitingReason: null,
            observedAt: '2026-09-18T12:00:00.000Z',
          },
        },
      }),
    }),
  });
  act(() =>
    bindDesignRunConversation(mounted.session, 'run-1', 'conversation-skipped'),
  );
  const progress = screen.getByRole('region', { name: 'Design run activity' });
  expect(within(progress).getAllByText('Failed')).toHaveLength(1);
  expect(within(progress).getByText('Not started')).toBeTruthy();
  expect(within(progress).queryByText('Awaiting update')).toBeNull();
  expect(progress.querySelector('.animate-pulse')).toBeNull();
});

it('does not duplicate Pause and Stop controls even when the server grants them', () => {
  const { dispatchCommand } = mount({
    state: state({
      viewState: view({
        status: 'GENERATING',
        allowedCommands: ['PAUSE', 'CANCEL'],
      }),
    }),
  });
  expect(screen.queryByRole('button', { name: 'Pause' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull();
  expect(dispatchCommand).not.toHaveBeenCalled();
});
it('does not expose Stop when the server does not grant CANCEL', () => {
  mount({
    state: state({
      viewState: view({ status: 'GENERATING', allowedCommands: [] }),
    }),
  });
  expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull();
});

it.each([undefined, 'canvas'] as const)(
  'shows only the design progress card with native workKind %s and retains stopped sections',
  (workKind) => {
    const agentRun = runningAgentRun('root', {
      root: agentNode({
        id: 'root',
        parentId: null,
        label: 'Root',
        transcript: [
          {
            kind: 'delegation',
            id: 'delegate',
            childNodeIds: ['canvas'],
            label: 'Design',
            status: 'in-progress',
          },
        ],
      }),
      canvas: {
        ...agentNode({
          id: 'canvas',
          parentId: 'root',
          label: '/root/netflix_canvas',
        }),
        workKind,
      },
    });
    const progress = {
      stage: 'GENERATING',
      message: 'Building design regions',
      completedWorkUnits: 1,
      totalWorkUnits: 4,
      waitingReason: null,
      observedAt: '2026-09-20T20:42:00.000Z',
      workUnits: [
        {
          workUnitId: 'shell',
          label: 'Page structure',
          status: 'COMPLETED',
          scope: 'Design',
          branchId: 'branch',
        },
        {
          workUnitId: 'nav',
          label: 'Navigation',
          status: 'RUNNING',
          scope: 'Navigation',
          branchId: 'branch',
        },
        {
          workUnitId: 'hero',
          label: 'Cinematic hero',
          status: 'FAILED',
          scope: 'Hero',
          branchId: 'branch',
        },
        {
          workUnitId: 'content',
          label: 'Content rows',
          status: 'QUEUED',
          scope: 'Content',
          branchId: 'branch',
        },
      ],
    };
    const generating = view({
      status: 'GENERATING',
      activity: { fresh: true, stage: 'GENERATING', scope: 'Design', progress },
    });
    const mounted = mount({
      conversationId: 'chat',
      agentRun,
      state: state({ viewState: generating }),
    });
    act(() =>
      bindDesignRunConversation(mounted.session, 'run-1', 'chat', 'run-root'),
    );
    const card = screen.getByRole('region', { name: 'Design run activity' });
    expect(screen.queryByText('Canvas coordinator')).toBeNull();
    expect(screen.queryByText('/root/netflix_canvas')).toBeNull();
    expect(
      within(card).getByRole('list', { name: 'Section authors' }),
    ).toBeTruthy();
    expect(within(card).getByText('1 section author working')).toBeTruthy();
    expect(
      screen.queryByRole('status', { name: '1 agent working' }),
    ).toBeNull();
    expect(screen.getAllByText('Building design regions')).toHaveLength(1);

    act(() =>
      mounted.updateState({
        viewState: view({
          ...generating,
          outcome: {
            code: 'LIVE_APPLIED',
            payload: { stopReason: 'PROVIDER_DISPATCH_RUN_BUDGET_UNAVAILABLE' },
          },
        }),
      }),
    );
    const result = screen.getByRole('region', {
      name: 'Design run result',
    });
    expect(
      within(result).getByText('Work stopped · saved layers retained'),
    ).toBeTruthy();
    expect(within(result).getByText('Stopped')).toBeTruthy();
    expect(within(result).getByText('Failed')).toBeTruthy();
    expect(within(result).getByText('Not started')).toBeTruthy();
    expect(within(result).queryByText('Working')).toBeNull();
    expect(result.querySelector('.animate-spin')).toBeNull();
    expect(
      within(result).queryByRole('button', { name: 'Dismiss' }),
    ).toBeNull();
    expect(
      within(result).getByText('Canvas design').closest('details')?.open,
    ).toBe(false);
  },
);

it('restores the exact native run binding after reload and removes it when the durable run changes', () => {
  const agentRun = runningAgentRun('root', {
    root: agentNode({
      id: 'root',
      parentId: null,
      label: 'Root',
      transcript: [
        {
          kind: 'delegation',
          id: 'delegate',
          childNodeIds: ['canvas'],
          label: 'Design',
          status: 'in-progress',
        },
      ],
    }),
    canvas: {
      ...agentNode({
        id: 'canvas',
        parentId: 'root',
        label: '/root/netflix_canvas',
      }),
      workKind: 'canvas',
    },
  });
  const input = {
    conversationId: 'chat',
    agentRun,
    state: state({ viewState: view({ status: 'GENERATING' }) }),
  };
  const original = mount(input);
  act(() =>
    bindDesignRunConversation(original.session, 'run-1', 'chat', 'run-root'),
  );
  cleanup();
  const restored = mount(input);
  expect(
    screen.getByRole('region', { name: 'Design run activity' }),
  ).toBeTruthy();
  act(() =>
    restored.updateState({
      runId: 'run-other',
      viewState: view({ runId: 'run-other', status: 'GENERATING' }),
    }),
  );
  expect(screen.queryByText('Canvas coordinator')).toBeNull();
  expect(
    screen.queryByRole('region', { name: 'Design run activity' }),
  ).toBeNull();
  expect(screen.getByRole('status', { name: '1 agent working' })).toBeTruthy();
});

describe('DesignRunConversationReview for a crystal run', () => {
  let doc: WorkspaceDoc;
  let detachScene: () => void;

  const frame = (id: string, name: string) => ({
    ...createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    }),
    id,
    name,
  });

  const crystalView = (overrides: Parameters<typeof runSnapshot>[0] = {}) => ({
    ...createDesignRunViewState(
      runSnapshot({
        status: 'GENERATING',
        authoring: 'crystal',
        ownedRootIds: ['hero'],
        allowedCommands: ['PAUSE', 'CANCEL', 'GRANT_OWNERSHIP'],
        ...overrides,
      }),
    ),
    steps: [
      {
        sequence: 2,
        stepId: 'step-1',
        tool: 'insert' as const,
        label: 'Agent: insert Hero',
        affectedIds: ['hero'],
        createdRootIds: [],
        serverSequence: 8,
        overriddenByUser: [],
      },
    ],
  });

  beforeEach(async () => {
    doc = await WorkspaceTesting.open({ workspaceId: 'document-1' });
    const graph = doc.getPages()[0]!.sceneGraph;
    graph.addNode(frame('hero', 'Hero'), null);
    graph.addNode(frame('pricing', 'Pricing'), null);
    setCurrentDoc(doc);
    detachScene = attachSceneGraph(graph);
    // One of the run's steps, on this document's undo stack.
    const origin = agentOriginFor(doc, 'run-1', 'Agent: insert Hero');
    doc.undo.stopCapturing();
    doc.ydoc.transact(
      () => graph.addNode(frame('card', 'Card'), 'hero'),
      origin,
    );
    doc.undo.stopCapturing();
  });

  afterEach(async () => {
    cleanup();
    detachScene();
    useSelectionStore.setState(useSelectionStore.getInitialState());
    setCurrentDoc(null);
    releaseAgentOrigins(doc);
    await doc.destroy();
  });

  it('shows the timeline, grants the selected frame and undoes the run from the conversation', async () => {
    const user = userEvent.setup();
    useSelectionStore.getState().select({ kind: 'node', nodeId: 'pricing' });
    const { dispatchCommand } = mount({
      state: state({ viewState: crystalView() }),
    });

    const timeline = screen.getByRole('region', { name: 'Run timeline' });
    expect(
      within(timeline).getByRole('list', { name: 'Run steps' }).textContent,
    ).toBe('Agent: insert Hero');
    expect(screen.getByRole('list', { name: 'Owned frames' }).textContent).toBe(
      'Hero',
    );

    await user.click(
      screen.getByRole('button', { name: 'Give the agent this frame' }),
    );
    expect(dispatchCommand).toHaveBeenCalledWith({
      kind: 'GRANT_OWNERSHIP',
      rootIds: ['pricing'],
    });

    await user.click(screen.getByRole('button', { name: 'Undo run' }));
    expect(doc.getPages()[0]!.sceneGraph.getNode('card')).toBeUndefined();
  });

  it('keeps the timeline and Undo run once the run has ended', () => {
    mount({
      state: state({
        phase: 'TERMINAL',
        viewState: {
          ...crystalView({ allowedCommands: [] }),
          outcome: {
            code: 'CRYSTAL_APPLIED',
            payload: {
              kind: 'CRYSTAL_APPLICATION',
              createdRootIds: [],
              steps: 1,
              lastAppliedServerSequence: 8,
              stateHash: digest('8'),
              stopReason: 'completed',
            },
          },
        } as unknown as NonNullable<DesignRunSessionStateV2['viewState']>,
      }),
    });

    expect(screen.getByRole('region', { name: 'Run timeline' })).toBeTruthy();
    expect(
      (screen.getByRole('button', { name: 'Undo run' }) as HTMLButtonElement)
        .disabled,
    ).toBe(false);
    expect(
      (
        screen.getByRole('button', {
          name: 'Give the agent this frame',
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });

  it('shows none of it for a candidate run', () => {
    mount({ state: state({ viewState: view({ status: 'GENERATING' }) }) });
    expect(screen.queryByRole('region', { name: 'Run timeline' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Run ownership' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Undo run' })).toBeNull();
  });
});
