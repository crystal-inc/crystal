import type { RunSnapshotV1 } from '@repo/api-contracts';
import { describe, expect, it, vi } from 'vitest';
import { createDesignRunViewState } from '../../../../src/features/design-agent/runtime/designRunReducer';
import {
  DesignRunCommandBindingError,
  createDesignRunSessionRegistry,
} from '../../../../src/features/design-agent/runtime/designRunSession';
import { agentStepLabel } from '../../../../src/features/editor/core/workspace/agentStepLabels';
import {
  digest,
  fences,
  snapshot,
  statusEvent,
  terminalEvent,
} from '../_eventFixtures';
import {
  accepted,
  dependencies,
  fakeStreamFactory,
  gateway,
  request,
} from '../_sessionFixtures';

const crystalSnapshot = (override: Partial<RunSnapshotV1> = {}) =>
  snapshot({
    authoring: 'crystal',
    ownedRootIds: ['hero'],
    status: 'GENERATING',
    fences: fences({ branchVersion: 2, leaseGeneration: 3 }),
    ...override,
  });

function endedCrystalSnapshot(): RunSnapshotV1 {
  const ended = terminalEvent(1);
  if (ended.payload.kind !== 'RUN_TERMINATED')
    throw new Error('terminal fixture required');
  return crystalSnapshot({
    outcome: ended.payload.outcome,
    terminalSequence: 1,
    snapshotSequence: 1,
    durableEventHeadSequence: 1,
    durableEventHeadHash: ended.eventHash,
    fences: ended.fences,
  });
}

async function startedSession(initial: RunSnapshotV1 = crystalSnapshot()) {
  const transport = gateway({
    start: vi.fn(async () => accepted(initial)),
  });
  const streams = fakeStreamFactory();
  const deps = dependencies(transport, streams);
  const session = createDesignRunSessionRegistry(deps).forDocument({
    workspaceId: 'workspace-1',
    documentId: 'document-1',
  });
  await session.start(request());
  return { session, transport, streams, deps };
}

describe('DesignRunSessionV2 · crystal runs', () => {
  it('sends GRANT_OWNERSHIP with the view fences and the granted roots', async () => {
    const { session, transport } = await startedSession();
    try {
      await session.dispatchCommand({
        kind: 'GRANT_OWNERSHIP',
        rootIds: ['other'],
      });
      const [input] = vi.mocked(transport.command).mock.calls[0]!;
      expect(input.command).toEqual({
        schemaVersion: 1,
        commandId: 'command-1',
        runId: 'run-1',
        kind: 'GRANT_OWNERSHIP',
        rootIds: ['other'],
        expectedRunEpoch: 1,
        expectedIntentRevision: 1,
        expectedIntentRevisionId: 'intent-1',
        expectedIntentHash: digest('1'),
        expectedCancelEpoch: 0,
        expectedBaseDocumentVersion: 7,
        expectedBaseDocumentHash: digest('2'),
        expectedContextProfileHash: digest('3'),
        expectedPolicyVersion: 1,
        expectedPolicyHash: digest('4'),
        expectedBranchVersion: 2,
        expectedLeaseGeneration: 3,
      });
    } finally {
      await session.disposeApplication();
    }
  });

  it('publishes a PATCH_APPLIED step label under its canonical row before projecting the event', async () => {
    const { session, streams, deps } = await startedSession();
    try {
      const event = statusEvent(1, 'GENERATING', {
        payload: {
          kind: 'PATCH_APPLIED',
          stepId: 'step-1',
          toolCallId: 'tool-call-1',
          tool: 'insert',
          label: 'Agent: insert Footer',
          affectedIds: ['footer'],
          createdRootIds: ['footer'],
          serverSequence: 41,
          stateHash: digest('a'),
          overriddenByUser: [],
        },
      });
      expect(agentStepLabel('document-1', 41)).toBe('Agent');
      const view = createDesignRunViewState(crystalSnapshot());
      const signal = new AbortController().signal;

      await streams.options[0]!.onReplayableEvent!(event, view, signal);

      expect(agentStepLabel('document-1', 41)).toBe('Agent: insert Footer');
      expect(agentStepLabel('document-2', 41)).toBe('Agent');
      expect(deps.projection.applyReplayableEvent).toHaveBeenCalledWith(
        event,
        view,
        signal,
      );
    } finally {
      await session.disposeApplication();
    }
  });

  it('refuses a grant that would take the run past 256 owned frames, counting each frame once', async () => {
    const owned = Array.from({ length: 250 }, (_, index) => `owned-${index}`);
    const { session, transport } = await startedSession(
      crystalSnapshot({ ownedRootIds: owned }),
    );
    try {
      const atBound = {
        kind: 'GRANT_OWNERSHIP',
        rootIds: [
          ...owned.slice(0, 10),
          ...Array.from({ length: 6 }, (_, index) => `new-${index}`),
        ],
      } as const;
      expect(session.commandAvailability(atBound)).toEqual({
        enabled: true,
        reason: null,
      });
      const over = {
        kind: 'GRANT_OWNERSHIP',
        rootIds: Array.from({ length: 7 }, (_, index) => `new-${index}`),
      } as const;
      expect(session.commandAvailability(over)).toEqual({
        enabled: false,
        reason: 'OWNERSHIP_LIMIT_REACHED',
      });
      await expect(session.dispatchCommand(over)).rejects.toBeInstanceOf(
        DesignRunCommandBindingError,
      );
      expect(transport.command).not.toHaveBeenCalled();
    } finally {
      await session.disposeApplication();
    }
  });

  it.each([
    ['a candidate run', snapshot(), 'CRYSTAL_AUTHORING_UNAVAILABLE'],
    [
      'a committing crystal run',
      crystalSnapshot({ status: 'COMMITTING' }),
      'RUN_NOT_WRITING',
    ],
    [
      'a reconciling crystal run',
      crystalSnapshot({ status: 'RECONCILING' }),
      'RUN_NOT_WRITING',
    ],
    ['an ended crystal run', endedCrystalSnapshot(), 'RUN_NOT_WRITING'],
  ] as const)(
    'refuses to grant ownership to %s without sending a command',
    async (_label, initial, reason) => {
      const { session, transport } = await startedSession(initial);
      try {
        const intent = { kind: 'GRANT_OWNERSHIP', rootIds: ['other'] } as const;
        expect(session.commandAvailability(intent)).toEqual({
          enabled: false,
          reason,
        });
        await expect(session.dispatchCommand(intent)).rejects.toBeInstanceOf(
          DesignRunCommandBindingError,
        );
        expect(transport.command).not.toHaveBeenCalled();
      } finally {
        await session.disposeApplication();
      }
    },
  );
});
