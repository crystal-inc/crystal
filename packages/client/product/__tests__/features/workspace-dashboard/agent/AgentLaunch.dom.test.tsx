import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RunAcceptedV1 } from '@repo/api-contracts';
import {
  createDesignRunProductRuntime,
  type DesignRunRuntimeInputV2,
} from '@/features/design-agent/designRunRuntime';
import type { DesignRunGatewayV2 } from '@/features/design-agent/designRunGateway';
import { DesignRunWorkspaceProvider } from '@/features/design-agent/DesignRunWorkspaceProvider';
import { DesignAgentLaunch } from '@/features/editor/templates/primary/DesignAgentLaunch';
import { useWorkSpace } from '@/features/editor/templates/primary/WorkSpaceContext';
import { WorkSpaceHarness } from '../../../editor/templates/primary/_workSpaceHarness';
import { DesignAgentSpace } from '@/features/editor/templates/primary/DesignAgentSpace';
import { createWorkspaceHeadController } from '@/features/editor/core/workspace/workspaceHead';
import { digest, snapshot } from '../../design-agent/_eventFixtures';
import { ProductApp } from '@/ProductApp';
import { testProductRuntimeServices } from '../../auth/_testProductRuntime';
import { createLocalProductServices } from '@/createLocalProductServices';
import { createFakeWorkspaceCatalog } from '../../workspace-catalog/_fakeCatalog';
const runtimes: Array<ReturnType<typeof createDesignRunProductRuntime>> = [];
const scope = { workspaceId: 'workspace-1', documentId: 'workspace-1' };
vi.mock('@/features/editor/templates/primary', () => ({
  PrimaryLayout: () => null,
}));
function Editor({ workspaceId }: { workspaceId: string }) {
  return (
    <DesignRunWorkspaceProvider
      workspaceId={workspaceId}
      documentId={workspaceId}
    >
      <WorkSpaceHarness>
        <EditorPanel />
      </WorkSpaceHarness>
    </DesignRunWorkspaceProvider>
  );
}
function EditorPanel() {
  const workspace = useWorkSpace();
  return (
    <>
      <DesignAgentLaunch />
      {workspace.open && workspace.view.kind === 'design-agent' ? (
        <DesignAgentSpace />
      ) : null}
    </>
  );
}
function createRuntimeFixture(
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
  runtimes.push(runtime);
  return { gateway, runtime, head };
}

function mount(options: Parameters<typeof createRuntimeFixture>[0] = {}) {
  window.history.replaceState(null, '', '/');
  const { catalog } = createFakeWorkspaceCatalog();
  const create = catalog.createWorkspace;
  catalog.createWorkspace = vi.fn((input) =>
    create({ ...input, id: scope.workspaceId as typeof input.id }),
  );
  const fixture = createRuntimeFixture(options),
    local = createLocalProductServices();
  const view = render(
    <ProductApp
      composition={{
        screens: { editor: Editor },
        services: {
          ...testProductRuntimeServices,
          designAgent: fixture.runtime,
          workspaceCatalog: {
            ...local.workspaceCatalog,
            createWorkspaceCatalog: async () => catalog,
          },
          workspacePreview: local.workspacePreview,
        },
      }}
    />,
  );
  return { ...view, ...fixture, catalog };
}
afterEach(async () => {
  cleanup();
  for (const runtime of runtimes.splice(0)) await runtime.disposeApplication();
  window.history.replaceState(null, '', '/');
  localStorage.clear();
});
describe('Dashboard launch through the real document AI controller', () => {
  it('transfers a multiline prompt into the created document and starts once under actual server policy', async () => {
    const user = userEvent.setup();
    const { gateway, catalog } = mount();
    const prompt = await screen.findByRole('textbox', { name: 'Ask Crystal' });
    fireEvent.change(prompt, {
      target: {
        value: 'Create a billing dashboard\nInclude usage and invoices.',
      },
    });
    await user.click(screen.getByRole('button', { name: 'Generate design' }));
    await waitFor(() => expect(gateway.start).toHaveBeenCalledOnce());
    expect(catalog.createWorkspace).toHaveBeenCalledOnce();
    const request = vi.mocked(gateway.start).mock.calls[0][0];
    expect(request.documentId).toBe(scope.documentId);
    expect(request.userText).toBe(
      'Create a billing dashboard\nInclude usage and invoices.',
    );
    expect(request.autonomy).toBe('DRAFT');
    expect(gateway.command).not.toHaveBeenCalled();
    expect(
      screen.getByRole('status', { name: 'Design run activity' }).textContent,
    ).toContain('Connecting');
  });
  it('opens the actual preserved draft while restore is pending and waits before starting', async () => {
    let finish!: (
      value: Awaited<ReturnType<DesignRunGatewayV2['locateResumable']>>,
    ) => void;
    const { gateway } = mount({
      restore: () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    });
    const user = userEvent.setup();
    await user.type(
      await screen.findByRole('textbox', { name: 'Ask Crystal' }),
      'Create a rectangle',
    );
    await user.click(screen.getByRole('button', { name: 'Generate design' }));
    const draft = await screen.findByRole<HTMLTextAreaElement>('textbox', {
      name: 'Design request',
    });
    await waitFor(() => expect(draft.value).toBe('Create a rectangle'));
    expect(gateway.start).not.toHaveBeenCalled();
    await act(async () => finish({ schemaVersion: 1, kind: 'NONE' }));
    await waitFor(() => expect(gateway.start).toHaveBeenCalledOnce());
  });
  it('keeps a rejected start editable and never automatically retries the same launch', async () => {
    const user = userEvent.setup();
    const { gateway } = mount({
      start: async () => {
        throw new Error('Design service unavailable');
      },
    });
    await user.type(
      await screen.findByRole('textbox', { name: 'Ask Crystal' }),
      'Create a rectangle',
    );
    await user.click(screen.getByRole('button', { name: 'Generate design' }));
    await waitFor(() => expect(gateway.start).toHaveBeenCalledOnce());
    await waitFor(() =>
      expect(
        screen
          .getAllByRole('alert')
          .some((item) =>
            item.textContent?.includes('Design service unavailable'),
          ),
      ).toBe(true),
    );
    expect(
      screen.getByRole<HTMLTextAreaElement>('textbox', {
        name: 'Design request',
      }).value,
    ).toBe('Create a rectangle');
    expect(gateway.start).toHaveBeenCalledOnce();
  });
  it('keeps edits made during restore and does not auto-submit a different prompt', async () => {
    let finish!: (
      value: Awaited<ReturnType<DesignRunGatewayV2['locateResumable']>>,
    ) => void;
    const { gateway } = mount({
      restore: () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    });
    const user = userEvent.setup();
    await user.type(
      await screen.findByRole('textbox', { name: 'Ask Crystal' }),
      'Create a rectangle',
    );
    await user.click(screen.getByRole('button', { name: 'Generate design' }));
    const draft = await screen.findByRole<HTMLTextAreaElement>('textbox', {
      name: 'Design request',
    });
    await waitFor(() => expect(gateway.locateResumable).toHaveBeenCalledOnce());
    expect(draft.isConnected).toBe(true);
    await user.clear(draft);
    await user.type(draft, 'Create a settings screen instead');
    await act(async () => finish({ schemaVersion: 1, kind: 'NONE' }));
    expect(draft.value).toBe('Create a settings screen instead');
    expect(gateway.start).not.toHaveBeenCalled();
  });
});
