import { vi } from 'vitest';
import type { DesignRunCanvasGenerationSourceV2 } from '@/features/design-agent/canvas-work/designRunCanvasGeneration';
import { createDesignRunViewState } from '@/features/design-agent/runtime/designRunReducer';
import type {
  DesignRunSessionStateV2,
  DesignRunSessionV2,
} from '@/features/design-agent/runtime/designRunSession';
import { digest, snapshot } from '../design-agent/_eventFixtures';

export function designSource() {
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
