import { describe, expect, it, vi } from 'vitest';
import { createDesignRunViewState } from '../../../../src/features/design-agent/runtime/designRunReducer';
import { createDesignRunSessionRegistry } from '../../../../src/features/design-agent/runtime/designRunSession';
import { agentStepLabel } from '../../../../src/features/editor/core/workspace/agentStepLabels';
import { digest, fences, snapshot, statusEvent } from '../_eventFixtures';
import {
  accepted,
  dependencies,
  fakeStreamFactory,
  gateway,
  request,
} from '../_sessionFixtures';

const crystalSnapshot = () =>
  snapshot({
    authoring: 'crystal',
    ownedRootIds: ['hero'],
    status: 'GENERATING',
    fences: fences({ branchVersion: 2, leaseGeneration: 3 }),
  });

async function startedSession() {
  const transport = gateway({
    start: vi.fn(async () => accepted(crystalSnapshot())),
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
});
