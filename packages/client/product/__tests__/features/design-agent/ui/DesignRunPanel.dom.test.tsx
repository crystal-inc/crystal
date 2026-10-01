import type {
  CommandReceiptV1,
  ReviewArtifactRefsV1,
  RunCommandKindV1,
} from '@repo/api-contracts';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDesignRunViewState } from '@/features/design-agent/runtime/designRunReducer';
import {
  createDesignRunSessionRegistry,
  type DesignRunCommandIntentV2,
  type DesignRunSessionStateV2,
  type DesignRunSessionV2,
} from '@/features/design-agent/runtime/designRunSession';
import {
  type DesignRunPanelProps,
  DesignRunPanel,
} from '@/features/design-agent/ui/DesignRunPanel';
import type {
  DesignRunReviewDataV2,
  DesignRunReviewStateV2,
  DesignRunStartOptionsV2,
} from '@/features/design-agent/ui/types';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { createNode } from '@repo/engine/nodes';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import {
  agentOriginFor,
  releaseAgentOrigins,
} from '@/features/editor/core/workspace/agentOrigins';
import { reviewFixture } from '../_reviewFixtures';
import { useDesignAuthoringMode } from '@/features/design-agent/ui/designAuthoringMode';
import { digest, snapshot, terminalEvent } from '../_eventFixtures';
import {
  accepted,
  dependencies,
  fakeStreamFactory,
  gateway,
  request,
} from '../_sessionFixtures';

function sessionState(
  override: Partial<DesignRunSessionStateV2> = {},
): DesignRunSessionStateV2 {
  return {
    scope: { workspaceId: 'workspace-1', documentId: 'document-1' },
    phase: 'ACTIVE',
    requestId: 'request-1',
    runId: 'run-1',
    viewState: createDesignRunViewState(snapshot({ status: 'GENERATING' })),
    connectionStatus: 'STREAMING',
    pendingCommandIds: [],
    retryableCommandIds: [],
    lastCommandReceipt: null,
    viewCount: 1,
    viewReady: true,
    failure: null,
    ...override,
  };
}

function acceptedReceipt(kind = 'command-1'): CommandReceiptV1 {
  return {
    schemaVersion: 1,
    runId: 'run-1',
    commandId: kind,
    accepted: true,
    eventId: 'event-1',
    rejection: null,
    linkedRunId: null,
    fences: snapshot().fences,
  };
}

function fakeSession(
  state: DesignRunSessionStateV2,
  dispatchCommand: DesignRunSessionV2['dispatchCommand'] = vi.fn(async () =>
    acceptedReceipt(),
  ),
  commandAvailability: DesignRunSessionV2['commandAvailability'] = () => ({
    enabled: true,
    reason: null,
  }),
): DesignRunSessionV2 {
  let current = state;
  const listeners = new Set<() => void>();
  const publish = (patch: Partial<DesignRunSessionStateV2>) => {
    current = { ...current, ...patch };
    for (const listener of listeners) listener();
  };
  return {
    getState: () => current,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    start: vi.fn(),
    restore: vi.fn(),
    commandAvailability,
    dispatchCommand: async (intent) => {
      publish({ pendingCommandIds: ['command-1'] });
      try {
        const receipt = await dispatchCommand(intent);
        publish({ pendingCommandIds: [], lastCommandReceipt: receipt });
        return receipt;
      } catch (error) {
        publish({ pendingCommandIds: [], retryableCommandIds: ['command-1'] });
        throw error;
      }
    },
    retryCommand: vi.fn(),
    acquireView: vi.fn(),
    disposeView: vi.fn(),
    disposeApplication: vi.fn(),
  };
}

function publishedStartOptions(
  override: Partial<DesignRunStartOptionsV2> = {},
): DesignRunStartOptionsV2 {
  return {
    policy: {
      schemaVersion: 1,
      policyVersion: 4,
      policyHash: digest('b'),
      policyDefaultsHash: digest('c'),
      budget: {
        wallClockMs: 60_000,
        providerAttempts: 3,
        generatedCandidates: 2,
        outputBytes: 1_000_000,
      },
      autonomyOptions: ['SUGGEST', 'DRAFT'],
      latencyOptions: ['BALANCED'],
      diversityOptions: ['MEDIUM'],
      explanationOptions: ['EXPANDED'],
      maxEvidenceCount: 4,
      recommendedPreferences: {
        autonomy: 'DRAFT',
        latencyPriority: 'BALANCED',
        requestedDiversity: 'MEDIUM',
        explanationDepth: 'EXPANDED',
      },
    },
    destinations: [
      {
        optionId: 'artboard-1',
        label: 'New artboard',
        destination: { kind: 'NEW_ARTBOARD', parentId: null },
      },
    ],
    ...override,
  };
}

function publishedReviewArtifacts(
  override: Partial<Omit<ReviewArtifactRefsV1, 'schemaVersion'>> = {},
): ReviewArtifactRefsV1 {
  const ref = (artifactId: string) => ({
    artifactId,
    artifactHash: digest('b'),
    schemaId: 'review.v1',
  });
  return {
    schemaVersion: 1,
    directionsRef: ref('directions'),
    semanticDiffRef: ref('semantic-diff'),
    dependencyClosureRef: ref('dependency-closure'),
    validationVectorRef: ref('validation-vector'),
    affectedScopeRef: ref('affected-scope'),
    provenanceRef: ref('provenance'),
    budgetRef: ref('budget'),
    ...override,
  };
}

const emptyEvidence = {
  selected: [],
  available: [],
  onSelect: vi.fn(),
  onRemove: vi.fn(),
} as const;

function renderPanel(
  options: Readonly<{
    state?: DesignRunSessionStateV2;
    allowedCommands?: readonly RunCommandKindV1[];
    dispatchCommand?: (
      intent: DesignRunCommandIntentV2,
    ) => Promise<CommandReceiptV1>;
    commandAvailability?: DesignRunSessionV2['commandAvailability'];
    review?: DesignRunReviewDataV2 | null;
    reviewState?: DesignRunReviewStateV2;
    previewState?: DesignRunPanelProps['previewState'];
    reviewArtifacts?: ReviewArtifactRefsV1 | null;
    startOptions?: DesignRunStartOptionsV2 | null;
    startReadiness?: DesignRunPanelProps['startReadiness'];
    onRetryStartPolicy?: () => void;
    onStart?: (input: {
      prompt: string;
      evidenceIds: readonly string[];
    }) => boolean | Promise<boolean>;
  }> = {},
) {
  const dispatchCommand = vi.fn(
    options.dispatchCommand ?? (async () => acceptedReceipt()),
  );
  const onStart = vi.fn(options.onStart ?? (() => true));
  render(
    <DesignRunPanel
      startReadiness={
        options.startReadiness ?? { status: 'READY', message: null }
      }
      onRetryStartPolicy={options.onRetryStartPolicy ?? (() => undefined)}
      session={fakeSession(
        options.state ?? sessionState(),
        dispatchCommand,
        options.commandAvailability,
      )}
      allowedCommands={options.allowedCommands ?? []}
      evidence={emptyEvidence}
      review={options.review ?? null}
      reviewState={options.reviewState}
      previewState={options.previewState}
      reviewArtifacts={options.reviewArtifacts ?? null}
      startOptions={
        options.startOptions === undefined
          ? publishedStartOptions()
          : options.startOptions
      }
      canonicalSyncStatus='UNKNOWN'
      onStart={onStart}
    />,
  );
  return { dispatchCommand, onStart };
}

afterEach(() => {
  cleanup();
  useDesignAuthoringMode.getState().choose('AUTO');
});

describe('DesignRunPanel', () => {
  it('offers one author and keeps its direction count at one', async () => {
    const user = userEvent.setup();
    renderPanel({ state: sessionState({ phase: 'IDLE' }) });
    await user.click(screen.getByRole('button', { name: 'Advanced' }));
    await user.selectOptions(
      screen.getByRole('combobox', { name: 'Design run authors' }),
      'SINGLE',
    );
    expect(useDesignAuthoringMode.getState().preferred).toBe('SINGLE');
    expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'Diversity' }).value).toBe('NONE');
    expect(screen.queryByRole('option', { name: 'Several variations', hidden: true })).toBeNull();
  });

  it('starts from prompt plus selected evidence and immediately tells the truth while connecting', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    const onStart = vi.fn(() => true);
    const idle = sessionState({
      phase: 'IDLE',
      requestId: null,
      runId: null,
      viewState: null,
      connectionStatus: null,
    });

    render(
      <DesignRunPanel
        startReadiness={{ status: 'READY', message: null }}
        onRetryStartPolicy={() => undefined}
        session={fakeSession(idle)}
        allowedCommands={[]}
        evidence={{
          selected: [
            {
              evidenceId: 'evidence-1',
              label: 'Pricing screenshot',
              status: 'READY',
            },
          ],
          available: [
            { evidenceId: 'evidence-2', label: 'Brand notes', status: 'READY' },
          ],
          onSelect,
          onRemove: vi.fn(),
        }}
        review={null}
        reviewArtifacts={null}
        startOptions={publishedStartOptions()}
        canonicalSyncStatus='UNKNOWN'
        onStart={onStart}
      />,
    );

    await user.selectOptions(
      screen.getByRole('combobox', { name: 'Add request evidence' }),
      'evidence-2',
    );
    expect(onSelect).toHaveBeenCalledWith('evidence-2');

    await user.click(screen.getByRole('button', { name: 'Advanced' }));
    await user.selectOptions(
      screen.getByRole('combobox', { name: 'Destination' }),
      'artboard-1',
    );
    await user.selectOptions(
      screen.getByRole('combobox', { name: 'Autonomy' }),
      'DRAFT',
    );
    await user.selectOptions(
      screen.getByRole('combobox', { name: 'Latency priority' }),
      'BALANCED',
    );
    await user.selectOptions(
      screen.getByRole('combobox', { name: 'Diversity' }),
      'MEDIUM',
    );
    await user.selectOptions(
      screen.getByRole('combobox', { name: 'Explanation depth' }),
      'EXPANDED',
    );

    await user.type(
      screen.getByRole('textbox', { name: 'Design request' }),
      'Create a calm pricing page',
    );
    await user.keyboard('{Enter}');

    expect(onStart).toHaveBeenCalledWith({
      prompt: 'Create a calm pricing page',
      evidenceIds: ['evidence-1'],
      destination: { kind: 'NEW_ARTBOARD', parentId: null },
      autonomy: 'DRAFT',
      latencyPriority: 'BALANCED',
      requestedDiversity: 'MEDIUM',
      explanationDepth: 'EXPANDED',
    });
    expect(
      screen.getByRole<HTMLTextAreaElement>('textbox', {
        name: 'Design request',
      }).value,
    ).toBe('');
  });

  it('offers a new start once the run has terminated', () => {
    const terminal = terminalEvent(5);
    renderPanel({
      state: sessionState({
        phase: 'TERMINAL',
        viewState: createDesignRunViewState(
          snapshot({
            status: 'RECONCILING',
            fences: terminal.fences,
            terminalSequence: 5,
            outcome:
              terminal.payload.kind === 'RUN_TERMINATED'
                ? terminal.payload.outcome
                : null,
          }),
        ),
      }),
    });

    expect(
      screen.getByRole('textbox', { name: 'Design request' }),
    ).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Start design run' }),
    ).toBeTruthy();
  });

  it('omits stale command waiting, unfinished review and internal activity codes after a terminal result', () => {
    const terminal = terminalEvent(5);
    if (terminal.payload.kind !== 'RUN_TERMINATED')
      throw new Error('Expected terminal fixture');
    const base = createDesignRunViewState(
      snapshot({
        status: 'RECONCILING',
        fences: terminal.fences,
        terminalSequence: 5,
        outcome: terminal.payload.outcome,
      }),
    );
    renderPanel({
      review: reviewFixture().artifact.review,
      state: sessionState({
        phase: 'TERMINAL',
        lastCommandReceipt: acceptedReceipt(),
        viewState: {
          ...base,
          activity: { ...base.activity, fresh: true, scope: 'DESIGN_RUN' },
        },
      }),
    });
    expect(screen.queryByText('DESIGN_RUN')).toBeNull();
    expect(
      screen.queryByText('Request received. Waiting for the updated design.'),
    ).toBeNull();
    expect(
      screen.queryByRole('region', { name: 'Candidate and decision review' }),
    ).toBeNull();
    expect(screen.queryByText(/The review is not ready yet/)).toBeNull();
  });
  it('withdraws command acknowledgement once a later durable update arrives', () => {
    const base = createDesignRunViewState(
      snapshot({
        status: 'VALIDATING',
        snapshotSequence: 4,
        durableEventHeadSequence: 4,
      }),
    );
    renderPanel({
      state: sessionState({
        lastCommandReceipt: acceptedReceipt(),
        viewState: {
          ...base,
          commands: [
            {
              sequence: 2,
              commandId: 'command-1',
              commandKind: 'APPROVE',
              accepted: true,
              reason: null,
            },
          ],
        },
      }),
    });
    expect(
      screen.queryByText('Request received. Waiting for the updated design.'),
    ).toBeNull();
  });

  it('requires an explicit choice when the server has no recommendation for multiple allowed modes', async () => {
    const user = userEvent.setup();
    const options = publishedStartOptions();
    const { onStart } = renderPanel({
      state: sessionState({ phase: 'IDLE', viewState: null }),
      startOptions: {
        ...options,
        policy: { ...options.policy, recommendedPreferences: undefined },
      },
    });
    expect(
      screen.getByRole('alert', { name: 'Start requirements' }).textContent,
    ).toContain('Autonomy');
    await user.type(
      screen.getByRole('textbox', { name: 'Design request' }),
      'Create a calm pricing page',
    );
    expect(
      screen.getByRole<HTMLButtonElement>('button', {
        name: 'Start design run',
      }).disabled,
    ).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Advanced' }));
    await user.selectOptions(
      screen.getByRole('combobox', { name: 'Autonomy' }),
      'DRAFT',
    );
    await user.click(screen.getByRole('button', { name: 'Start design run' }));
    expect(onStart).toHaveBeenCalledWith(
      expect.objectContaining({
        autonomy: 'DRAFT',
        prompt: 'Create a calm pricing page',
      }),
    );
  });

  it('shows a failed connection with a retry action and prevents starting while the document is unavailable', async () => {
    const user = userEvent.setup();
    const retry = vi.fn();
    const { onStart } = renderPanel({
      state: sessionState({ phase: 'IDLE', viewState: null }),
      startReadiness: {
        status: 'POLICY_FAILED',
        message: 'AI cannot access this document on the server.',
      },
      onRetryStartPolicy: retry,
    });
    expect(
      screen.getByText('AI cannot access this document on the server.'),
    ).toBeTruthy();
    expect(
      screen.getByRole<HTMLButtonElement>('button', {
        name: 'Start design run',
      }).disabled,
    ).toBe(true);
    await user.click(
      screen.getByRole('button', { name: 'Retry AI connection' }),
    );
    expect(retry).toHaveBeenCalledOnce();
    expect(onStart).not.toHaveBeenCalled();
  });

  it('requires a new choice when the published policy no longer permits a saved draft value', () => {
    const onStart = vi.fn(() => true);
    const options = publishedStartOptions();
    render(
      <DesignRunPanel
        session={fakeSession(sessionState({ phase: 'IDLE', viewState: null }))}
        allowedCommands={[]}
        evidence={emptyEvidence}
        review={null}
        reviewArtifacts={null}
        canonicalSyncStatus='UNKNOWN'
        startReadiness={{ status: 'READY', message: null }}
        onRetryStartPolicy={() => undefined}
        startOptions={{
          ...options,
          policy: { ...options.policy, autonomyOptions: ['SUGGEST'] },
        }}
        draft={{
          value: {
            prompt: 'Design a settings screen',
            destinationId: 'artboard-1',
            autonomy: 'DRAFT',
            latencyPriority: 'BALANCED',
            requestedDiversity: 'MEDIUM',
            explanationDepth: 'EXPANDED',
          },
          onChange: () => undefined,
        }}
        onStart={onStart}
      />,
    );
    expect(
      screen.getByRole<HTMLButtonElement>('button', {
        name: 'Start design run',
      }).disabled,
    ).toBe(true);
    expect(
      screen.getByRole('alert', { name: 'Start requirements' }).textContent,
    ).toContain('Autonomy');
    expect(onStart).not.toHaveBeenCalled();
  });

  it('states a missing server start policy instead of assembling a local budget', () => {
    const idle = sessionState({
      phase: 'IDLE',
      requestId: null,
      runId: null,
      viewState: null,
      connectionStatus: null,
    });
    renderPanel({ state: idle, startOptions: null });

    expect(
      screen.getByRole('alert', { name: 'Start policy' }).textContent,
    ).toContain('AI settings are unavailable');
    expect(screen.queryByRole('combobox', { name: 'Autonomy' })).toBeNull();
    expect(
      screen.getByRole<HTMLTextAreaElement>('textbox', {
        name: 'Design request',
      }).disabled,
    ).toBe(false);
  });

  it('states that a document publishing no destination cannot start a run', () => {
    const idle = sessionState({
      phase: 'IDLE',
      requestId: null,
      runId: null,
      viewState: null,
      connectionStatus: null,
    });
    renderPanel({
      state: idle,
      startOptions: { ...publishedStartOptions(), destinations: [] },
    });

    expect(
      screen.getByRole('alert', { name: 'Destination' }).textContent,
    ).toContain('accept a new design');
    expect(
      screen.getByRole('alert', { name: 'Start requirements' }).textContent,
    ).toContain('Destination');
  });

  it('keeps policy hashes and internal budgets out of the prompt surface', async () => {
    const user = userEvent.setup();
    renderPanel({ state: sessionState({ phase: 'IDLE', viewState: null }) });
    expect(screen.queryByText(digest('c'))).toBeNull();
    expect(screen.queryByText('Provider attempts')).toBeNull();
    expect(screen.queryByRole('combobox')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Advanced' }));
    expect(screen.getByRole('combobox', { name: 'Autonomy' })).toBeTruthy();
  });

  it('renders only server-advertised commands and never infers authority from status', () => {
    const approvalState = sessionState({
      viewState: createDesignRunViewState(
        snapshot({ status: 'AWAITING_APPROVAL' }),
      ),
    });
    renderPanel({ state: approvalState, allowedCommands: ['APPROVE'] });

    expect(
      screen.getByRole('button', { name: 'Approve exact transaction' }),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: /cancel/i })).toBeNull();
    expect(
      screen.queryByRole('button', { name: /approve with limits/i }),
    ).toBeNull();
  });

  it('covers every frozen user command without exposing the system dependency command', () => {
    const view = createDesignRunViewState(
      snapshot({
        status: 'CONFLICT',
        activeCheckpoint: {
          checkpointId: 'checkpoint-1',
          checkpointHash: digest('5'),
          candidateId: 'candidate-1',
          candidateHash: digest('6'),
          branchId: 'branch-1',
          artifactId: 'artifact-1',
          placementHash: digest('a'),
          rendererCapabilityId: 'native-scene-v4',
        },
        lastCheckpointSequence: 2,
        candidateIds: ['candidate-1'],
      }),
    );
    renderPanel({
      state: sessionState({ viewState: view }),
      allowedCommands: [
        'STEER',
        'PAUSE',
        'RESUME',
        'CANCEL',
        'RECONNECT',
        'TAKE_OVER',
        'CANONICAL_DEPENDENCY_CHANGED',
        'SELECT_CANDIDATE',
        'ACCEPT_ALL',
        'ACCEPT_PARTIAL',
        'REJECT',
        'APPROVE',
        'APPROVE_WITH_LIMITS',
        'REAUTHORIZE',
        'RESOLVE_CONFLICT',
        'REQUEST_ROLLBACK',
      ],
      review: {
        approval: {
          approvalId: 'approval-1',
          approvalHash: digest('1'),
          evaluationId: 'evaluation-1',
          evaluationHash: digest('2'),
          transactionHash: digest('3'),
          expiresAt: '2026-08-31T13:00:00.000Z',
          authority: 'CURRENT',
          limitOptions: [
            {
              label: 'Hero only',
              limitedTransactionHash: digest('4'),
              allowedEntityIds: ['hero'],
              deniedOperationKinds: ['DELETE'],
            },
          ],
        },
        partialAcceptance: {
          operations: [
            { operationId: 'op-1', label: 'Hero update', dependencyIds: [] },
          ],
          exactPatches: [
            { operationIds: ['op-1'], acceptedPatchHash: digest('5') },
          ],
        },
        conflict: {
          classification: 'SEMANTIC_OVERLAP',
          liveEntityIds: ['hero'],
          candidateEntityIds: ['hero'],
          overlappingEntityIds: ['hero'],
          preservedChangeSummaries: [],
          allowedResolutions: ['KEEP_CANONICAL'],
        },
        rollbackEligibleEntityIds: ['hero'],
      },
    });

    for (const name of [
      'Send steering instruction',
      'Pause design run',
      'Resume design run',
      'Cancel design run',
      'Reconnect design run',
      'Take over design run',
      'Select option 1',
      'Accept all candidate operations',
      'Accept selected operations',
      'Reject candidate',
      'Approve exact transaction',
      'Approve with limits: Hero only',
      'Reauthorize exact transaction',
      'Keep canonical changes',
      'Request rollback review',
    ]) {
      expect(screen.getByRole('button', { name })).toBeTruthy();
    }
    expect(screen.queryByText(/canonical dependency changed/i)).toBeNull();
  });

  it('disables an advertised command when its exact local binding is unavailable', () => {
    const { artifact, view, response, presentedPreview } = reviewFixture();
    renderPanel({
      state: sessionState({ viewState: view }),
      review: artifact.review,
      previewState: presentedPreview,
      reviewState: {
        status: 'READY',
        artifact,
        artifactHash: response.artifactHash,
      },
      allowedCommands: ['APPROVE'],
      // Every review fact published, so the only remaining obstacle is the
      // local binding this case is about.
      reviewArtifacts: view.reviewArtifacts,
      commandAvailability: () => ({
        enabled: false,
        reason: 'APPROVAL_BINDING_UNAVAILABLE',
      }),
    });

    const approve = screen.getByRole<HTMLButtonElement>('button', {
      name: 'Approve exact transaction',
    });
    expect(approve.disabled).toBe(true);
    expect(approve.title).toBe('This design is not ready to be accepted yet.');
  });

  it('shows pending receipt and exact stale rejection without pretending the command applied', async () => {
    const user = userEvent.setup();
    let resolveReceipt: ((receipt: CommandReceiptV1) => void) | undefined;
    const receipt = new Promise<CommandReceiptV1>((resolve) => {
      resolveReceipt = resolve;
    });
    renderPanel({
      allowedCommands: ['PAUSE'],
      dispatchCommand: async () => receipt,
    });

    await user.click(screen.getByRole('button', { name: 'Pause design run' }));
    expect(
      screen.getByRole('status', { name: 'Command receipt' }).textContent,
    ).toContain('Sending your request');

    resolveReceipt?.({
      ...acceptedReceipt(),
      accepted: false,
      eventId: null,
      rejection: { code: 'STALE_FENCE', message: 'Checkpoint moved' },
    });

    expect(
      (await screen.findByRole('alert', { name: 'Command rejected' }))
        .textContent,
    ).toContain('Checkpoint moved');
  });

  it('shows progress without empty review or diagnostic cards during generation', () => {
    renderPanel({ review: null });
    expect(
      screen.queryByRole('region', { name: 'Candidate and decision review' }),
    ).toBeNull();
    expect(screen.queryByText('UNKNOWN · not provided by server')).toBeNull();
    expect(
      screen.getByRole('status', { name: 'Design run activity' }).textContent,
    ).toContain('Generating');
  });

  it('blocks approval by name while any review fact is unknown', () => {
    renderPanel({
      allowedCommands: ['APPROVE'],
      reviewArtifacts: publishedReviewArtifacts({ validationVectorRef: null }),
    });

    const approve = screen.getByRole<HTMLButtonElement>('button', {
      name: 'Approve exact transaction',
    });
    expect(approve.disabled).toBe(true);
    expect(approve.title).toContain('verified changes');
    expect(screen.getByRole('alert').textContent).toContain('Approval blocked');
  });

  it('allows approval only with verified review content bound to the current proposal', () => {
    const { artifact, view, response, presentedPreview } = reviewFixture();
    renderPanel({
      state: sessionState({ viewState: view }),
      allowedCommands: ['APPROVE'],
      review: artifact.review,
      reviewArtifacts: view.reviewArtifacts,
      previewState: presentedPreview,
      reviewState: {
        status: 'READY',
        artifact,
        artifactHash: response.artifactHash,
      },
    });
    expect(
      screen.getByRole<HTMLButtonElement>('button', {
        name: 'Approve exact transaction',
      }).disabled,
    ).toBe(false);
    expect(
      screen.getByText('Add a rectangle to the current page.'),
    ).toBeTruthy();
  });

  it('requires explicit acknowledgement of actual obligations bound to the verified review', async () => {
    const user = userEvent.setup();
    const { artifact, view, response, presentedPreview } = reviewFixture();
    const reviewedArtifact = {
      ...artifact,
      review: {
        ...artifact.review,
        manualRequirements: [
          {
            requirementId: 'must-contrast',
            description: 'Confirm the text is readable in this design.',
          },
        ],
      },
    };
    const { dispatchCommand } = renderPanel({
      state: sessionState({ viewState: view }),
      allowedCommands: ['APPROVE'],
      review: reviewedArtifact.review,
      reviewArtifacts: view.reviewArtifacts,
      previewState: presentedPreview,
      reviewState: {
        status: 'READY',
        artifact: reviewedArtifact,
        artifactHash: response.artifactHash,
      },
    });
    const approve = screen.getByRole<HTMLButtonElement>('button', {
      name: 'Approve exact transaction',
    });
    expect(approve.disabled).toBe(true);
    await user.click(
      screen.getByRole('checkbox', {
        name: 'Confirm the text is readable in this design.',
      }),
    );
    expect(approve.disabled).toBe(false);
    await user.click(approve);
    expect(dispatchCommand).toHaveBeenCalledWith({
      kind: 'APPROVE',
      reviewedRequirementIds: ['must-contrast'],
      completeReviewHash: response.artifactHash,
    });
  });

  it('labels aesthetic evidence uncertain and does not render it as a pass badge', () => {
    const { artifact, response } = reviewFixture();
    artifact.review.advisoryAestheticEvidence = [
      {
        evidenceId: 'aesthetic-1',
        label: 'Visual balance heuristic',
        status: 'UNCERTAIN',
        detail: 'Requires human judgment',
      },
    ];
    renderPanel({
      reviewState: {
        status: 'READY',
        artifact,
        artifactHash: response.artifactHash,
      },
      review: {
        advisoryAestheticEvidence: [
          {
            evidenceId: 'aesthetic-1',
            label: 'Visual balance heuristic',
            status: 'UNCERTAIN',
            detail: 'Requires human judgment',
          },
        ],
      },
    });

    const item = screen.getByText(/Visual balance heuristic/).closest('li');
    expect(item?.textContent).toContain('Advisory');
    expect(item?.textContent).not.toContain('PASS');
  });

  it('computes dependency closure but dispatches only an exact server-provided partial hash', async () => {
    const user = userEvent.setup();
    const view = createDesignRunViewState(
      snapshot({
        status: 'AWAITING_SELECTION',
        activeCheckpoint: {
          checkpointId: 'checkpoint-1',
          checkpointHash: digest('5'),
          candidateId: 'candidate-1',
          candidateHash: digest('6'),
          branchId: 'branch-1',
          artifactId: 'artifact-1',
          placementHash: digest('a'),
          rendererCapabilityId: 'native-scene-v4',
        },
        lastCheckpointSequence: 2,
        candidateIds: ['candidate-1'],
      }),
    );
    const { dispatchCommand } = renderPanel({
      state: sessionState({ viewState: view }),
      allowedCommands: ['ACCEPT_PARTIAL'],
      review: {
        partialAcceptance: {
          operations: [
            {
              operationId: 'op-layout',
              label: 'Update layout',
              dependencyIds: [],
            },
            {
              operationId: 'op-button',
              label: 'Update button',
              dependencyIds: ['op-layout'],
            },
            {
              operationId: 'op-footer',
              label: 'Update footer',
              dependencyIds: [],
            },
          ],
          exactPatches: [
            {
              operationIds: ['op-button', 'op-layout'],
              acceptedPatchHash: digest('4'),
            },
          ],
        },
      },
    });

    await user.click(screen.getByRole('checkbox', { name: 'Update button' }));
    expect(screen.getByText('Closure additions: Update layout')).toBeTruthy();
    expect(screen.getByText('Excluded: Update footer')).toBeTruthy();
    await user.click(
      screen.getByRole('button', { name: 'Accept selected operations' }),
    );

    expect(dispatchCommand).toHaveBeenCalledWith({
      kind: 'ACCEPT_PARTIAL',
      acceptedOperationIds: ['op-button', 'op-layout'],
      acceptedPatchHash: digest('4'),
    });
  });

  it('shows only server-classified conflict resolutions and no force overwrite shortcut', async () => {
    const user = userEvent.setup();
    const conflictView = createDesignRunViewState(
      snapshot({ status: 'CONFLICT' }),
    );
    const { dispatchCommand } = renderPanel({
      state: sessionState({ viewState: conflictView }),
      allowedCommands: ['RESOLVE_CONFLICT'],
      review: {
        conflict: {
          classification: 'SEMANTIC_OVERLAP',
          liveEntityIds: ['live-1'],
          candidateEntityIds: ['candidate-entity-1'],
          overlappingEntityIds: ['shared-1'],
          preservedChangeSummaries: ['Human-edited headline remains'],
          allowedResolutions: ['KEEP_CANONICAL'],
        },
      },
    });

    expect(screen.getByText('SEMANTIC_OVERLAP')).toBeTruthy();
    expect(screen.getByText('Human-edited headline remains')).toBeTruthy();
    expect(screen.queryByText(/force overwrite/i)).toBeNull();
    await user.click(
      screen.getByRole('button', { name: 'Keep canonical changes' }),
    );
    expect(dispatchCommand).toHaveBeenCalledWith({
      kind: 'RESOLVE_CONFLICT',
      resolution: 'KEEP_CANONICAL',
    });
  });

  it('requires an explicit second action for destructive cancellation', async () => {
    const user = userEvent.setup();
    const { dispatchCommand } = renderPanel({ allowedCommands: ['CANCEL'] });

    await user.click(screen.getByRole('button', { name: 'Cancel design run' }));
    expect(dispatchCommand).not.toHaveBeenCalled();
    const dialog = screen.getByRole('alertdialog', {
      name: 'Confirm cancellation',
    });
    await user.click(
      within(dialog).getByRole('button', { name: 'Confirm cancel design run' }),
    );
    expect(dispatchCommand).toHaveBeenCalledWith({
      kind: 'CANCEL',
      reason: 'Cancelled by the user',
    });
  });

  it('keeps partial rollback receipts and residual effects inspectable', () => {
    const view = createDesignRunViewState(
      snapshot({
        status: 'RECONCILING',
        rollback: {
          kind: 'RESULT',
          originalTransactionId: 'transaction-1',
          rollbackRunId: 'rollback-run-1',
          result: {
            kind: 'PARTIAL_COMPENSATION',
            compensationReceiptIds: ['compensation-1'],
            residualEffectIds: ['residual-1'],
            revertedEffectIds: ['reverted-1'],
            preservedHumanEditIds: [],
            unresolvedConflictIds: [],
            rollbackTransactionId: 'rollback-1',
            canonicalDocumentVersion: 9,
            canonicalDocumentHash: digest('1'),
          },
        },
      }),
    );
    renderPanel({ state: sessionState({ viewState: view }) });

    expect(
      screen.getByText(/Compensation receipts: compensation-1/),
    ).toBeTruthy();
    expect(screen.getByText(/Residual effects: residual-1/)).toBeTruthy();
  });
});

describe('DesignRunPanel for a crystal run', () => {
  let doc: WorkspaceDoc;
  let detachScene: () => void;

  function frame(id: string, name: string) {
    return {
      ...createNode('frame', {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      }),
      id,
      name,
    };
  }

  /** One agent step, applied the way the realtime client applies it. */
  function agentStep(nodeId: string) {
    const origin = agentOriginFor(doc, 'run-1', `Agent: ${nodeId}`);
    doc.undo.stopCapturing();
    doc.ydoc.transact(
      () => doc.getPages()[0]!.sceneGraph.addNode(frame(nodeId, nodeId), null),
      origin,
    );
    doc.undo.stopCapturing();
  }

  const crystalState = () =>
    sessionState({
      viewState: createDesignRunViewState(
        snapshot({
          status: 'GENERATING',
          authoring: 'crystal',
          ownedRootIds: ['hero'],
        }),
      ),
    });

  beforeEach(async () => {
    // The run's document: the one the view names, opened as the current one.
    doc = await WorkspaceTesting.open({ workspaceId: 'document-1' });
    const graph = doc.getPages()[0]!.sceneGraph;
    graph.addNode(frame('hero', 'Hero'), null);
    graph.addNode(frame('pricing', 'Pricing'), null);
    graph.addNode(
      { ...frame('title', 'Title'), parentId: 'pricing' },
      'pricing',
    );
    setCurrentDoc(doc);
    detachScene = attachSceneGraph(graph);
  });

  afterEach(async () => {
    cleanup();
    detachScene();
    useSelectionStore.setState(useSelectionStore.getInitialState());
    setCurrentDoc(null);
    releaseAgentOrigins(doc);
    await doc.destroy();
  });

  it('offers ownership and the timeline in place of candidates and review', () => {
    renderPanel({
      state: crystalState(),
      allowedCommands: ['APPROVE', 'REJECT', 'CANCEL', 'GRANT_OWNERSHIP'],
    });

    expect(screen.getByRole('list', { name: 'Owned frames' }).textContent).toBe(
      'Hero',
    );
    expect(screen.getByRole('region', { name: 'Run timeline' })).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: 'Approve exact transaction' }),
    ).toBeNull();
    expect(
      screen.queryByRole('button', { name: 'Reject candidate' }),
    ).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Cancel design run' }),
    ).toBeTruthy();
  });

  it('grants the frame the selection sits in', async () => {
    const user = userEvent.setup();
    useSelectionStore.getState().select({ kind: 'node', nodeId: 'title' });
    const { dispatchCommand } = renderPanel({
      state: crystalState(),
      allowedCommands: ['GRANT_OWNERSHIP'],
    });

    await user.click(
      screen.getByRole('button', { name: 'Give the agent this frame' }),
    );
    expect(dispatchCommand).toHaveBeenCalledWith({
      kind: 'GRANT_OWNERSHIP',
      rootIds: ['pricing'],
    });
  });

  it('refuses to hand over frames past the ownership bound, and says why', async () => {
    const user = userEvent.setup();
    useSelectionStore.getState().select({ kind: 'node', nodeId: 'title' });
    const { dispatchCommand } = renderPanel({
      state: crystalState(),
      allowedCommands: ['GRANT_OWNERSHIP'],
      commandAvailability: (intent) =>
        intent.kind === 'GRANT_OWNERSHIP'
          ? { enabled: false, reason: 'OWNERSHIP_LIMIT_REACHED' }
          : { enabled: true, reason: null },
    });

    const grant = screen.getByRole('button', {
      name: 'Give the agent this frame',
    }) as HTMLButtonElement;
    expect(grant.disabled).toBe(true);
    expect(
      screen.getByText(/can own at most 256 frames/).textContent,
    ).toContain('Select fewer frames');
    expect(grant.getAttribute('aria-describedby')).toBe(
      screen.getByText(/can own at most 256 frames/).id,
    );
    await user.click(grant);
    expect(dispatchCommand).not.toHaveBeenCalled();
  });

  it('undoes the run down to the first edit of yours and says what it kept', async () => {
    const user = userEvent.setup();
    agentStep('a');
    await doc.atomic('User edit', () =>
      doc.getPages()[0]!.sceneGraph.updateComponent('a', 'transform', { x: 5 }),
    );
    agentStep('b');
    renderPanel({ state: crystalState() });

    await user.click(screen.getByRole('button', { name: 'Undo run' }));

    const graph = doc.getPages()[0]!.sceneGraph;
    expect(graph.getNode('b')).toBeUndefined();
    expect(graph.getNode('a')?.components.transform.x).toBe(5);
    expect(
      (await screen.findByText(/Kept 1 of this run/)).textContent,
    ).toContain('under your later edits');
  });

  describe('while paused', () => {
    /** The real session's availability, so the button reflects its binding rule. */
    async function pausedRun(authoring: 'crystal' | 'candidate') {
      const paused = snapshot({
        status: 'PAUSED',
        authoring,
        ownedRootIds: authoring === 'crystal' ? ['hero'] : [],
        allowedCommands: ['RESUME', 'CANCEL'],
      });
      const session = createDesignRunSessionRegistry(
        dependencies(
          gateway({ start: vi.fn(async () => accepted(paused)) }),
          fakeStreamFactory(),
        ),
      ).forDocument({ workspaceId: 'workspace-1', documentId: 'document-1' });
      await session.start(request());
      const rendered = renderPanel({
        state: sessionState({ viewState: createDesignRunViewState(paused) }),
        allowedCommands: ['RESUME', 'CANCEL'],
        commandAvailability: session.commandAvailability,
      });
      return { ...rendered, session };
    }

    it('offers an enabled Resume on a crystal run, which has no checkpoint, and dispatches it', async () => {
      const user = userEvent.setup();
      const { dispatchCommand, session } = await pausedRun('crystal');
      try {
        const resume = screen.getByRole('button', {
          name: 'Resume design run',
        }) as HTMLButtonElement;
        expect(resume.disabled).toBe(false);
        await user.click(resume);
        expect(dispatchCommand).toHaveBeenCalledWith({ kind: 'RESUME' });
      } finally {
        await session.disposeApplication();
      }
    });

    it('keeps Resume unavailable on a candidate run with no checkpoint to resume from', async () => {
      const { session } = await pausedRun('candidate');
      try {
        const resume = screen.getByRole('button', {
          name: 'Resume design run',
        }) as HTMLButtonElement;
        expect(resume.disabled).toBe(true);
        expect(resume.title).toBe('Wait for the design to finish updating.');
      } finally {
        await session.disposeApplication();
      }
    });
  });

  it('cannot undo a run that left nothing on the undo stack', () => {
    renderPanel({ state: crystalState() });
    expect(
      (screen.getByRole('button', { name: 'Undo run' }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });
});
