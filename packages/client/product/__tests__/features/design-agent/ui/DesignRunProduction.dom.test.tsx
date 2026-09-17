import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RunAcceptedV1 } from '@repo/api-contracts';
import {
  createDesignRunProductRuntime,
  type DesignRunRuntimeInputV2,
} from '@/features/design-agent/designRunRuntime';
import type { DesignRunGatewayV2 } from '@/features/design-agent/designRunGateway';
import {
  DesignRunApplicationProvider,
  DesignRunWorkspaceProvider,
} from '@/features/design-agent/DesignRunWorkspaceProvider';
import { DesignAgentSpace } from '@/features/editor/templates/primary/DesignAgentSpace';
import { PrimaryToolbar } from '@/features/editor/templates/primary/Toolbar';
import { useWorkSpace } from '@/features/editor/templates/primary/WorkSpaceContext';
import { createWorkspaceHeadController } from '@/features/editor/core/workspace/workspaceHead';
import { WorkSpaceHarness } from '../../../editor/templates/primary/_workSpaceHarness';
import { reviewFixture } from '../_reviewFixtures';
import { digest, snapshot } from '../_eventFixtures';

const sessions: Array<ReturnType<typeof createDesignRunProductRuntime>> = [];
const scope = { workspaceId: 'workspace-1', documentId: 'document-1' };

function Editor() {
  const workspace = useWorkSpace();
  return (
    <>
      <PrimaryToolbar forceAiOpen />
      {workspace.open && workspace.view.kind === 'design-agent' ? (
        <DesignAgentSpace />
      ) : null}
      <button onClick={workspace.showDesignAgent}>Open AI</button>
      <button onClick={workspace.showTokens}>Tokens</button>
    </>
  );
}

function mount(
  options: {
    start?: DesignRunGatewayV2['start'];
    restore?: DesignRunGatewayV2['locateResumable'];
    command?: DesignRunGatewayV2['command'];
    readRunArtifact?: DesignRunGatewayV2['readRunArtifact'];
    renderPreview?: import('@/features/design-agent/decisionPreview').DesignRunPreviewRendererV2;
  } = {},
) {
  const head = createWorkspaceHeadController(scope.documentId);
  head.publishApplied({
    generation: 1,
    serverSequence: 0,
    stateHash: digest('a'),
    lastDesignAgentReceipt: null,
  });
  head.setConnectivity('online');
  const gateway = {
    readStartPolicy: vi.fn(async () => ({
      schemaVersion: 1,
      policyVersion: 1,
      policyHash: digest('b'),
      policyDefaultsHash: digest('c'),
      budget: {
        wallClockMs: 60_000,
        providerAttempts: 3,
        generatedCandidates: 1,
        outputBytes: 1_000_000,
      },
      autonomyOptions: ['DRAFT'],
      latencyOptions: ['INTERACTIVE'],
      diversityOptions: ['NONE'],
      explanationOptions: ['BASIC'],
      maxEvidenceCount: 4,
    })),
    locateResumable: vi.fn(
      options.restore ?? (async () => ({ schemaVersion: 1, kind: 'NONE' })),
    ),
    start: vi.fn(options.start ?? (() => new Promise<RunAcceptedV1>(() => {}))),
    command: vi.fn(
      options.command ??
        (async (input) => ({
          schemaVersion: 1,
          runId: input.runId,
          commandId: input.command.commandId,
          accepted: true,
          eventId: 'command-event-1',
          rejection: null,
          linkedRunId: null,
          fences: snapshot().fences,
        })),
    ),
    readRunArtifact: vi.fn(options.readRunArtifact),
    async *events(_input: unknown, signal: AbortSignal) {
      await new Promise<void>((resolve) =>
        signal.addEventListener('abort', () => resolve(), { once: true }),
      );
      yield* [];
    },
  } as unknown as DesignRunGatewayV2;
  const runtime = createDesignRunProductRuntime({
    gateway,
    renderPreview: options.renderPreview,
    authority: { isAuthenticated: () => true },
    workspaceHead: { forDocument: () => head.store },
    checkpointProjection: {
      forDocument: () => ({
        applyReplayableEvent: vi.fn(async () => undefined),
        reconcileSnapshot: vi.fn(async () => undefined),
        reprojectLastGood: vi.fn(async () => undefined),
        releaseViews: vi.fn(),
        publishCheckpoint: vi.fn(),
        getSnapshot: vi.fn(),
        subscribe: () => () => undefined,
        currentCheckpointId: () => null,
        markLastGoodStale: vi.fn(),
        clearAfterCanonicalHandoff: () => false,
        dispose: vi.fn(),
      }),
    },
    canonicalHandoff: { forDocument: () => ({ wait: vi.fn() }) },
    documentObserver: {
      getSnapshot: () => ({
        requestedScope: { mode: 'GREENFIELD', entityIds: [] },
        selectedEntityIds: [],
        gestureInputs: [],
        references: [],
        protectedEntityIds: [],
        explicitConstraints: [],
        destinations: [
          {
            optionId: 'new',
            label: 'New artboard on this page',
            destination: { kind: 'NEW_ARTBOARD', parentId: null },
          },
        ],
      }),
      subscribe: () => () => undefined,
    },
    evidence: {
      getSnapshot: () => ({
        requestId: 'request-1',
        selected: [],
        available: [],
        refs: [],
      }),
      subscribe: () => () => undefined,
      select: vi.fn(),
      remove: vi.fn(),
      rotateRequest: vi.fn(),
    },
    clientCapabilities: {
      checkpointSchemaVersions: [1],
      maxCheckpointBytes: 10_000_000,
      supportsAtomicProjection: true,
    },
    createRequestId: () => 'request-1',
    createConnectionId: () => 'connection-1',
    createCommandId: () => 'command-1',
    createSteeredIntentIdentity: async () => ({
      intentRevisionId: 'intent-2',
      intentHash: digest('9'),
    }),
    resolveApprovalGrantId: () => null,
  } as DesignRunRuntimeInputV2);
  sessions.push(runtime);
  render(
    <DesignRunApplicationProvider runtime={runtime}>
      <DesignRunWorkspaceProvider {...scope}>
        <WorkSpaceHarness>
          <Editor />
        </WorkSpaceHarness>
      </DesignRunWorkspaceProvider>
    </DesignRunApplicationProvider>,
  );
  return { gateway, runtime, head };
}

afterEach(() => {
  cleanup();
  for (const runtime of sessions.splice(0))
    runtime.registry.forDocument(scope).disposeApplication();
});

describe('Production design composer with the real document runtime', () => {
  it('submits once from the toolbar and shows the actual pending network start across panel switches', async () => {
    const user = userEvent.setup();
    const { gateway } = mount();
    await user.type(
      screen.getByRole('textbox', { name: 'Ask AI' }),
      'Create a rectangle',
    );
    await user.keyboard('{Enter}');
    await waitFor(() => expect(gateway.start).toHaveBeenCalledOnce());
    expect(
      screen.getByRole('status', { name: 'Design run activity' }).textContent,
    ).toContain('Connecting');
    expect(screen.queryByText('No active design run.')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Tokens' }));
    await user.click(screen.getByRole('button', { name: 'Open AI' }));
    expect(
      screen.getByRole('status', { name: 'Design run activity' }).textContent,
    ).toContain('Connecting');
    expect(gateway.start).toHaveBeenCalledOnce();
  });

  it('preserves a multiline request after rejection and retries through the same controller', async () => {
    const user = userEvent.setup();
    const { gateway } = mount({
      start: async () => {
        throw new Error('The service is temporarily unavailable');
      },
    });
    await user.click(screen.getByRole('button', { name: 'Open AI' }));
    const input = await screen.findByRole('textbox', {
      name: 'Design request',
    });
    await user.type(input, 'Design a billing dashboard');
    await user.keyboard('{Shift>}{Enter}{/Shift}');
    await user.type(input, 'Include usage, invoices, and a mobile layout.');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(gateway.start).toHaveBeenCalledOnce());
    expect(
      (
        screen.getByRole('textbox', {
          name: 'Design request',
        }) as HTMLTextAreaElement
      ).value,
    ).toBe(
      'Design a billing dashboard\nInclude usage, invoices, and a mobile layout.',
    );
    expect(
      screen
        .getAllByRole('alert')
        .some((item) => item.textContent?.includes('temporarily unavailable')),
    ).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Start design run' }));
    await waitFor(() => expect(gateway.start).toHaveBeenCalledTimes(2));
  });

  it('keeps prompt editing available while the document is offline but blocks submission', async () => {
    const user = userEvent.setup();
    const { gateway, head } = mount();
    await user.click(screen.getByRole('button', { name: 'Open AI' }));
    act(() => head.setConnectivity('offline'));
    const input = await screen.findByRole('textbox', {
      name: 'Design request',
    });
    await user.type(input, 'Create a settings screen');
    expect((input as HTMLTextAreaElement).value).toBe(
      'Create a settings screen',
    );
    expect(
      (
        screen.getByRole('button', {
          name: 'Start design run',
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    expect(gateway.start).not.toHaveBeenCalled();
    expect(
      screen.queryByRole('combobox', { name: 'Add request evidence' }),
    ).toBeNull();
  });

  it('shows recovery failure rather than an idle placeholder when restore fails', async () => {
    const user = userEvent.setup();
    mount({
      restore: async () => {
        throw new Error('Unable to restore this run');
      },
    });
    await user.click(screen.getByRole('button', { name: 'Open AI' }));
    await waitFor(() =>
      expect(
        screen
          .getAllByRole('alert')
          .some((item) =>
            item.textContent?.includes('Unable to restore this run'),
          ),
      ).toBe(true),
    );
    expect(screen.queryByText('No active design run.')).toBeNull();
  });
  it('retains uncertain steering across panel switches and retries the original command identity', async () => {
    const user = userEvent.setup();
    let attempts = 0;
    const { gateway } = mount({
      start: async () => ({
        schemaVersion: 1,
        requestId: 'request-1',
        runId: 'run-1',
        acceptedAt: '2026-08-31T12:00:00.000Z',
        snapshot: snapshot({
          status: 'GENERATING',
          allowedCommands: ['STEER'],
        }),
      }),
      command: async (input) => {
        if (++attempts === 1) throw new Error('Response lost');
        return {
          schemaVersion: 1,
          runId: input.runId,
          commandId: input.command.commandId,
          accepted: true,
          eventId: 'command-event-1',
          rejection: null,
          linkedRunId: null,
          fences: snapshot().fences,
        };
      },
    });
    await user.type(
      screen.getByRole('textbox', { name: 'Ask AI' }),
      'Create a rectangle',
    );
    await user.keyboard('{Enter}');
    await user.type(
      await screen.findByRole('textbox', { name: 'Steering instruction' }),
      'Make it wider',
    );
    await user.click(
      screen.getByRole('button', { name: 'Send steering instruction' }),
    );
    expect(
      gateway.command,
      screen.getByRole('region', { name: 'Design run' }).textContent ?? '',
    ).toHaveBeenCalledOnce();
    await screen.findByRole('button', { name: 'Retry pending request' });
    await user.click(screen.getByRole('button', { name: 'Tokens' }));
    await user.click(screen.getByRole('button', { name: 'Open AI' }));
    expect(
      screen.getByRole<HTMLTextAreaElement>('textbox', {
        name: 'Steering instruction',
      }).value,
    ).toBe('Make it wider');
    await user.click(
      screen.getByRole('button', { name: 'Retry pending request' }),
    );
    await waitFor(() => expect(gateway.command).toHaveBeenCalledTimes(2));
    const calls = vi.mocked(gateway.command).mock.calls;
    expect(calls[1][0]).toEqual(calls[0][0]);
  });

  it('keeps approval disabled until the actual bound review bytes are loaded and verified', async () => {
    const user = userEvent.setup();
    const { view, response, sceneResponse } = reviewFixture(
      'server-issued-grant-1',
    );
    let resolveReview: ((value: typeof response) => void) | undefined;
    const reviewBytes = new Promise<typeof response>((resolve) => {
      resolveReview = resolve;
    });
    const { gateway } = mount({
      start: async () => ({
        schemaVersion: 1,
        requestId: 'request-1',
        runId: 'run-1',
        acceptedAt: '2026-08-31T12:00:00.000Z',
        snapshot: snapshot({
          status: 'VALIDATING',
          fences: view.fences,
          activeCheckpoint: {
            checkpointId: 'checkpoint-1',
            checkpointHash: digest('3'),
            candidateId: 'candidate-1',
            candidateHash: digest('5'),
            branchId: 'branch-1',
            artifactId: 'checkpoint-artifact-1',
            placementHash: digest('2'),
            rendererCapabilityId: 'native-scene-v4',
          },
          snapshotSequence: 1,
          durableEventHeadSequence: 1,
          acknowledgedSequence: 1,
          lastCheckpointSequence: 1,
          pendingInteraction: view.pendingInteraction,
          reviewArtifacts: view.reviewArtifacts,
          allowedCommands: ['APPROVE'],
        }),
      }),
      readRunArtifact: async (input) =>
        input.artifactId === response.artifactId ? reviewBytes : sceneResponse,
      renderPreview: async (scene) => {
        expect(
          scene.snapshot.nodes.some((node) => node.id === 'rectangle-1'),
        ).toBe(true);
        return {
          src: 'data:image/jpeg;base64,/9j/2Q==',
          width: 960,
          height: 600,
        };
      },
    });
    await user.type(
      screen.getByRole('textbox', { name: 'Ask AI' }),
      'Create a rectangle',
    );
    await user.keyboard('{Enter}');
    const approve = await screen.findByRole<HTMLButtonElement>('button', {
      name: 'Approve exact transaction',
    });
    expect(approve.disabled).toBe(true);
    expect(screen.queryByText('Ready for review')).toBeNull();
    await act(async () => resolveReview?.(response));
    const preview = await screen.findByRole('img', {
      name: 'Proposed design before approval',
    });
    expect(approve.disabled).toBe(true);
    await act(async () => {
      preview.dispatchEvent(new Event('load'));
    });
    await waitFor(() =>
      expect(
        screen.getByRole<HTMLButtonElement>('button', {
          name: 'Approve exact transaction',
        }).disabled,
      ).toBe(false),
    );
    expect(
      screen.getByText('Add a rectangle to the current page.'),
    ).toBeTruthy();
    expect(
      screen.getByRole('status', { name: 'Design run activity' }).textContent,
    ).toContain('Ready for review');
    expect(
      screen.getByRole('status', { name: 'Design run activity' }).textContent,
    ).not.toContain('Validating');
    await user.click(approve);
    await waitFor(() => expect(gateway.command).toHaveBeenCalledOnce());
    expect(vi.mocked(gateway.command).mock.calls[0][0].command).toHaveProperty(
      'grantId',
      'server-issued-grant-1',
    );
  });
});
