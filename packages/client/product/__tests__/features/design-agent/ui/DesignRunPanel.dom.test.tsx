import type {
  CommandReceiptV1,
  ReviewArtifactRefsV1,
  RunCommandKindV1,
} from '@repo/api-contracts';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDesignRunViewState } from '@/features/design-agent/designRunReducer';
import type {
  DesignRunCommandIntentV2,
  DesignRunSessionStateV2,
  DesignRunSessionV2,
} from '@/features/design-agent/designRunSession';
import { DesignRunPanel } from '@/features/design-agent/ui/DesignRunPanel';
import type {
  DesignRunReviewDataV2,
  DesignRunStartOptionsV2,
} from '@/features/design-agent/ui/types';
import { digest, snapshot } from '../_eventFixtures';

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
  dispatchCommand = vi.fn(async () => acceptedReceipt()),
  commandAvailability: DesignRunSessionV2['commandAvailability'] = () => ({
    enabled: true,
    reason: null,
  }),
): DesignRunSessionV2 {
  return {
    getState: () => state,
    subscribe: () => () => undefined,
    start: vi.fn(),
    restore: vi.fn(),
    commandAvailability,
    dispatchCommand,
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
    reviewArtifacts?: ReviewArtifactRefsV1 | null;
    startOptions?: DesignRunStartOptionsV2 | null;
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
      session={fakeSession(
        options.state ?? sessionState(),
        dispatchCommand,
        options.commandAvailability,
      )}
      allowedCommands={options.allowedCommands ?? []}
      evidence={emptyEvidence}
      review={options.review ?? null}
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

afterEach(cleanup);

describe('DesignRunPanel', () => {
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
      screen.getByRole('status', { name: 'Design run activity' }).textContent,
    ).toContain('Connecting · Understanding request');
  });

  it('keeps every unstated request value visibly required and refuses to start', async () => {
    const user = userEvent.setup();
    const idle = sessionState({
      phase: 'IDLE',
      requestId: null,
      runId: null,
      viewState: null,
      connectionStatus: null,
    });
    const { onStart } = renderPanel({ state: idle });

    const requirements = screen.getByRole('alert', {
      name: 'Start requirements',
    });
    for (const required of [
      'Destination',
      'Autonomy',
      'Latency priority',
      'Diversity',
      'Explanation depth',
    ]) {
      expect(requirements.textContent).toContain(required);
    }
    expect(
      screen.getByRole<HTMLTextAreaElement>('textbox', {
        name: 'Design request',
      }).disabled,
    ).toBe(true);

    await user.selectOptions(
      screen.getByRole('combobox', { name: 'Autonomy' }),
      'DRAFT',
    );
    expect(
      screen.getByRole('alert', { name: 'Start requirements' }).textContent,
    ).not.toContain('Autonomy');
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
    ).toContain('UNKNOWN');
    expect(screen.queryByRole('combobox', { name: 'Autonomy' })).toBeNull();
    expect(
      screen.getByRole<HTMLTextAreaElement>('textbox', {
        name: 'Design request',
      }).disabled,
    ).toBe(true);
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
    ).toContain('UNKNOWN');
    expect(
      screen.getByRole('alert', { name: 'Start requirements' }).textContent,
    ).toContain('An accepting destination in this document');
  });

  it('publishes the server budget rather than a locally chosen one', () => {
    const idle = sessionState({
      phase: 'IDLE',
      requestId: null,
      runId: null,
      viewState: null,
      connectionStatus: null,
    });
    renderPanel({ state: idle });

    const budget = screen.getByLabelText('Server budget');
    expect(budget.textContent).toContain('60000 ms');
    expect(budget.textContent).toContain('Provider attempts');
    expect(budget.textContent).toContain(digest('c'));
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
      'Select candidate candidate-1',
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
    renderPanel({
      allowedCommands: ['APPROVE'],
      // Every review fact published, so the only remaining obstacle is the
      // local binding this case is about.
      reviewArtifacts: publishedReviewArtifacts(),
      commandAvailability: () => ({
        enabled: false,
        reason: 'APPROVAL_BINDING_UNAVAILABLE',
      }),
    });

    const approve = screen.getByRole<HTMLButtonElement>('button', {
      name: 'Approve exact transaction',
    });
    expect(approve.disabled).toBe(true);
    expect(approve.title).toContain('APPROVAL_BINDING_UNAVAILABLE');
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
    ).toContain('Pause awaiting server receipt');

    resolveReceipt?.({
      ...acceptedReceipt(),
      accepted: false,
      eventId: null,
      rejection: { code: 'STALE_FENCE', message: 'Checkpoint moved' },
    });

    expect(
      (await screen.findByRole('alert', { name: 'Command rejected' }))
        .textContent,
    ).toContain('STALE_FENCE · Checkpoint moved');
  });

  it('keeps every missing review category explicitly UNKNOWN and never fabricates a score', () => {
    renderPanel({ review: null });

    const review = screen.getByRole('region', {
      name: 'Candidate and decision review',
    });
    for (const category of [
      'Direction axes',
      'Candidate differences',
      'Semantic diff',
      'Affected and protected scope',
      'Validation vector',
      'Provenance and reference use',
      'Budget and cost',
      'Approval bindings',
    ]) {
      expect(
        within(review).getByRole('heading', { name: category }),
      ).toBeTruthy();
    }
    const artifacts = within(review).getByRole('list', {
      name: 'Server review artifacts',
    });
    for (const fact of [
      'Directions',
      'Semantic diff',
      'Dependency closure',
      'Validation vector',
      'Affected scope',
      'Provenance',
      'Budget and cost',
    ]) {
      expect(within(artifacts).getByText(fact)).toBeTruthy();
    }
    // The seven server-published facts plus the eight materialized categories.
    expect(
      within(artifacts).getAllByText('UNKNOWN · not provided by server').length,
    ).toBe(7);
    expect(
      within(review).getAllByText('UNKNOWN · not provided by server').length,
    ).toBe(15);
    expect(review.textContent).not.toMatch(/overall score/i);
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
    expect(approve.title).toContain('UNKNOWN · not provided by server');
    expect(approve.title).toContain('Validation vector');
    expect(screen.getByRole('alert').textContent).toContain(
      'Approval blocked',
    );
  });

  it('allows approval once every review fact is published', () => {
    renderPanel({
      allowedCommands: ['APPROVE'],
      reviewArtifacts: publishedReviewArtifacts(),
    });

    expect(
      screen.getByRole<HTMLButtonElement>('button', {
        name: 'Approve exact transaction',
      }).disabled,
    ).toBe(false);
  });

  it('labels aesthetic evidence uncertain and does not render it as a pass badge', () => {
    renderPanel({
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

    const item = screen.getByText('Visual balance heuristic').closest('li');
    expect(item?.textContent).toContain('UNCERTAIN');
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
