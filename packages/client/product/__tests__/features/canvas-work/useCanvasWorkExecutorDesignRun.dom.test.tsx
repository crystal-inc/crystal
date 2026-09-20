import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import {
  SpecializedWorkExecutorCapabilitySchema,
  type SpecializedWorkExecutorEvent,
  type SpecializedWorkScopeOpenedEvent,
} from '@repo/api-contracts/specialized-work';
import type { CanvasGenerationDependencies } from '@/features/canvas-work/canvasGenerationRun';
import { useCanvasWorkExecutor } from '@/features/canvas-work/useCanvasWorkExecutor';
import {
  createDesignRunCanvasGeneration,
  type DesignRunCanvasGenerationSourceV2,
} from '@/features/design-agent/canvas-work/designRunCanvasGeneration';
import { createDesignRunViewState } from '@/features/design-agent/designRunReducer';
import type {
  DesignRunSessionStateV2,
  DesignRunSessionV2,
} from '@/features/design-agent/designRunSession';
import { digest, snapshot } from '../design-agent/_eventFixtures';

const api = vi.hoisted(() => ({
  observe: vi.fn<() => Promise<AsyncIterable<SpecializedWorkExecutorEvent>>>(),
  settle: vi.fn(async (_input: unknown) => true),
}));

vi.mock('@/shared/api/client', () => ({
  apiClient: { specializedWork: api },
}));

function designSource() {
  let state: DesignRunSessionStateV2 = {
    scope: { workspaceId: 'workspace-1', documentId: 'document-1' },
    phase: 'IDLE',
    requestId: null,
    runId: null,
    viewState: null,
    connectionStatus: null,
    pendingCommandIds: [],
    retryableCommandIds: [],
    lastCommandReceipt: null,
    viewCount: 1,
    viewReady: true,
    failure: null,
  };
  const listeners = new Set<() => void>();
  const unsupported = async (): Promise<never> => {
    throw new Error('unexpected session command');
  };
  const session: DesignRunSessionV2 = {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    start: unsupported,
    restore: unsupported,
    commandAvailability: () => ({ enabled: true, reason: null }),
    dispatchCommand: unsupported,
    retryCommand: unsupported,
    acquireView: async () => {},
    disposeView: () => {},
    disposeApplication: async () => {},
  };
  const start = vi.fn(() => {
    state = {
      ...state,
      phase: 'ACTIVE',
      runId: 'run-1',
      viewState: createDesignRunViewState(
        snapshot({
          authoritativeCommit: {
            transactionId: 'transaction-1',
            commitId: 'commit-1',
            resultVersionId: 'version-1',
            canonicalDocumentVersion: 8,
            canonicalDocumentHash: digest('c'),
            persistenceReceiptId: 'receipt-1',
            authoritativeCommitEventId: 'event-commit-1',
            authoritativeCommitHash: digest('a'),
            receiptHash: digest('d'),
            patchHash: digest('e'),
            committedRevision: 'revision-8',
          },
        }),
      ),
    };
    for (const listener of listeners) listener();
    return true;
  });
  const source: DesignRunCanvasGenerationSourceV2 = {
    session,
    start,
    getSnapshot: () => ({
      startReadiness: { status: 'READY', message: null },
      startOptions: {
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
          autonomyOptions: ['DRAFT'],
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
      },
      evidence: {
        selected: [],
        available: [],
        onSelect: () => {},
        onRemove: () => {},
      },
    }),
  };
  return { source, start };
}

function RuntimeOwner({
  dependencies,
  source,
  opened,
}: {
  dependencies: CanvasGenerationDependencies;
  source: DesignRunCanvasGenerationSourceV2;
  opened: SpecializedWorkScopeOpenedEvent;
}) {
  const canvas = useCanvasWorkExecutor(dependencies, () =>
    createDesignRunCanvasGeneration(source),
  );
  return (
    <button
      type='button'
      onClick={() => {
        void canvas.connectScope(opened, new AbortController().signal);
      }}
    >
      Create Netflix design
    </button>
  );
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('React owner → specialized work → durable design run', () => {
  it.each([false, true])(
    'starts generation and returns the persistence receipt (StrictMode: %s)',
    async (reactStrictMode) => {
      const doc = await WorkspaceTesting.open({ workspaceId: 'workspace-1' });
      const page = doc.getPages()[0]!;
      const opened: SpecializedWorkScopeOpenedEvent = {
        kind: 'specialized-work.scope-opened',
        capability: SpecializedWorkExecutorCapabilitySchema.parse(
          'executor-capability-12345678901234567890',
        ),
        scope: {
          conversationId: 'conversation-1',
          workspaceId: doc.id,
          rootRunId: 'root-1',
          target: { kind: 'canvas', canvasTargetId: page.id },
        },
      };
      api.observe.mockImplementation(async () =>
        (async function* () {
          yield {
            kind: 'execute' as const,
            request: {
              invocationId: 'invocation-1',
              kind: 'canvas-generation' as const,
              prompt: 'create netflix-like design',
              model: 'frontier-model',
              scope: opened.scope,
            },
          };
        })(),
      );
      const dependencies: CanvasGenerationDependencies = {
        gateway: {
          async *generate() {
            yield { kind: 'failed' };
          },
        },
        projection: {
          show: async () => {
            throw new Error('unexpected client projection');
          },
          clear: () => {},
        },
        getCommitTarget: () => ({ doc, page }),
        getPlacement: () => ({ x: 0, y: 0, width: 960 }),
        applyCandidate: async () => [],
        select: () => {},
        focus: () => {},
      };
      const { source, start } = designSource();
      const view = render(
        <RuntimeOwner
          dependencies={dependencies}
          source={source}
          opened={opened}
        />,
        { reactStrictMode },
      );
      try {
        await userEvent.setup().click(
          screen.getByRole('button', {
            name: 'Create Netflix design',
          }),
        );
        await waitFor(() => expect(api.settle).toHaveBeenCalledOnce());
        expect(api.settle.mock.calls[0]?.[0]).toMatchObject({
          capability: opened.capability,
          result: {
            kind: 'committed',
            invocationId: 'invocation-1',
            runId: 'run-1',
            transactionId: 'transaction-1',
            committedRevision: 'revision-8',
          },
        });
        expect(start).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({
            prompt: 'create netflix-like design',
            requestedModel: 'frontier-model',
          }),
        );
      } finally {
        view.unmount();
        await doc.destroy();
      }
    },
  );
});
