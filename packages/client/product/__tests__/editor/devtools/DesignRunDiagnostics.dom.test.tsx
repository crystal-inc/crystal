import { RunOutcomeSchema } from '@repo/api-contracts';
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { DesignRunDiagnostics } from '@/features/editor/devtools/tabs/design-run/DesignRunDiagnostics';
import type { DesignRunSessionStateV2 } from '@/features/design-agent/runtime/designRunSession';
import { createDesignRunViewState } from '@/features/design-agent/runtime/designRunReducer';
import {
  snapshot,
  terminalEvent,
} from '../../features/design-agent/_eventFixtures';

function sessionFixture(live?: {
  completion: 'partial' | 'unverified';
  stopReason: 'failed' | 'cancelled' | 'completed';
}) {
  const payload = terminalEvent(1).payload;
  if (payload.kind !== 'RUN_TERMINATED')
    throw new Error('Terminal fixture expected');
  let state: DesignRunSessionStateV2 = {
    scope: { workspaceId: 'workspace-1', documentId: 'document-1' },
    phase: 'TERMINAL',
    requestId: 'request-1',
    runId: 'run-1',
    viewState: createDesignRunViewState(
      snapshot({
        outcome: {
          ...(live
            ? RunOutcomeSchema.parse({
                ...payload.outcome,
                code: 'LIVE_APPLIED',
                canonicalVersionTruth: {
                  kind: 'LIVE_APPLIED',
                  application: {
                    applicationId: 'application-1',
                    runId: 'run-1',
                    checkpointId: 'checkpoint-1',
                    checkpointHash: `sha256:${'a'.repeat(64)}`,
                    branchId: 'branch-1',
                    documentId: 'document-1',
                    logicalPageId: 'page-1',
                    serverSequence: 1,
                    stateHash: `sha256:${'b'.repeat(64)}`,
                    rootIds: ['root-1'],
                  },
                },
                derivedCanonicalVersionChanged: true,
                payload: { kind: 'LIVE_APPLICATION', ...live },
              })
            : payload.outcome),
          diagnosticIds: ['INVALID_PROVIDER_RESPONSE'],
        },
      }),
    ),
    connectionStatus: null,
    pendingCommandIds: [],
    retryableCommandIds: [],
    lastCommandReceipt: null,
    viewCount: 1,
    viewReady: true,
    failure: 'arbitrary provider response and credentials must not be copied',
  };
  const listeners = new Set<() => void>();
  return {
    getState: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    reset() {
      state = { ...state, runId: null, viewState: null, phase: 'IDLE' };
      for (const listener of listeners) listener();
    },
  };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('copies current run evidence and a server lookup command, excluding arbitrary failure text', async () => {
  const user = userEvent.setup();
  const write = vi
    .spyOn(navigator.clipboard, 'writeText')
    .mockResolvedValue(undefined);
  const session = sessionFixture();
  render(<DesignRunDiagnostics session={session} />);
  await user.click(
    screen.getByRole('button', { name: 'Copy diagnostic JSON' }),
  );
  const report = JSON.parse(write.mock.calls[0]![0]);
  expect(report).toMatchObject({
    runId: 'run-1',
    phase: 'TERMINAL',
    outcome: 'CANCELLED_NO_COMMIT',
    canonicalVersionChanged: false,
    diagnosticIds: ['INVALID_PROVIDER_RESPONSE'],
    serverCommand:
      "pnpm --filter server design-agent:diagnose -- --run-id 'run-1' --env-file .env.example",
  });
  expect(write.mock.calls[0]![0]).not.toContain('credentials');
  expect(screen.getByRole('status').textContent).toContain('copied');

  act(() => session.reset());
  expect(screen.queryByRole('status')).toBeNull();
  await user.click(
    screen.getByRole('button', { name: 'Copy diagnostic JSON' }),
  );
  expect(JSON.parse(write.mock.calls[1]![0])).toMatchObject({
    runId: null,
    phase: 'IDLE',
    diagnosticIds: [],
    serverCommand: null,
  });
});

it('exposes a selectable report when the clipboard is denied', async () => {
  const user = userEvent.setup();
  vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(
    new Error('denied'),
  );
  render(<DesignRunDiagnostics session={sessionFixture()} />);
  await user.click(
    screen.getByRole('button', { name: 'Copy diagnostic JSON' }),
  );
  expect(screen.getByRole('status').textContent).toContain(
    'Clipboard unavailable',
  );
  expect(screen.getByText('Diagnostic JSON').closest('details')?.open).toBe(
    true,
  );
});

it('includes admission and document connectivity evidence even when no run was created', async () => {
  const user = userEvent.setup();
  const write = vi
    .spyOn(navigator.clipboard, 'writeText')
    .mockResolvedValue(undefined);
  const session = sessionFixture();
  session.reset();
  render(
    <DesignRunDiagnostics
      session={session}
      startReadiness={{
        status: 'DOCUMENT_UNAVAILABLE',
        message: 'Waiting for this document to sync.',
      }}
      documentHead={{
        documentId: 'document-1',
        connectivity: 'offline',
        syncFailure: null,
        generation: null,
        serverSequence: null,
        stateHash: null,
        lastDesignAgentReceipt: null,
      }}
    />,
  );
  await user.click(
    screen.getByRole('button', { name: 'Copy diagnostic JSON' }),
  );
  expect(JSON.parse(write.mock.calls[0]![0])).toMatchObject({
    runId: null,
    startReadiness: 'DOCUMENT_UNAVAILABLE',
    documentHead: {
      connectivity: 'offline',
      generation: null,
      serverSequence: null,
      stateHash: null,
    },
  });
  expect(write.mock.calls[0]![0]).not.toContain('credentials');
});

// These outcomes share LIVE_APPLIED and a durable write, but have different terminal truth.
it.each([
  { completion: 'unverified', stopReason: 'completed' },
  { completion: 'partial', stopReason: 'failed' },
  { completion: 'partial', stopReason: 'cancelled' },
] as const)(
  'copies LIVE completion and stop reason: $completion/$stopReason',
  async (live) => {
    const user = userEvent.setup();
    const write = vi
      .spyOn(navigator.clipboard, 'writeText')
      .mockResolvedValue(undefined);
    render(<DesignRunDiagnostics session={sessionFixture(live)} />);
    await user.click(
      screen.getByRole('button', { name: 'Copy diagnostic JSON' }),
    );
    expect(JSON.parse(write.mock.calls[0]![0])).toMatchObject({
      outcome: 'LIVE_APPLIED',
      canonicalVersionChanged: true,
      ...live,
    });
  },
);
