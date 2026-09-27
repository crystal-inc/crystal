import {
  CRYSTAL_RESUME_CHECKPOINT_BINDING,
  type RunSnapshotV1,
} from '@repo/api-contracts';
import { describe, expect, it, vi } from 'vitest';
import {
  DesignRunCommandBindingError,
  createDesignRunSessionRegistry,
} from '../../../../src/features/design-agent/runtime/designRunSession';
import { digest, fences, snapshot } from '../_eventFixtures';
import {
  accepted,
  dependencies,
  fakeStreamFactory,
  gateway,
  request,
} from '../_sessionFixtures';

const pausedFences = fences({ branchVersion: 2, leaseGeneration: 3 });

const expectedFence = {
  schemaVersion: 1,
  commandId: 'command-1',
  runId: 'run-1',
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
};

const pausedCrystal = () =>
  snapshot({
    authoring: 'crystal',
    ownedRootIds: ['hero'],
    status: 'PAUSED',
    allowedCommands: ['RESUME', 'CANCEL'],
    fences: pausedFences,
  });

const pausedCandidate = (override: Partial<RunSnapshotV1> = {}) =>
  snapshot({
    status: 'PAUSED',
    allowedCommands: ['RESUME', 'CANCEL'],
    fences: pausedFences,
    ...override,
  });

async function startedSession(initial: RunSnapshotV1) {
  const transport = gateway({
    start: vi.fn(async () => accepted(initial)),
  });
  const deps = dependencies(transport, fakeStreamFactory());
  const session = createDesignRunSessionRegistry(deps).forDocument({
    workspaceId: 'workspace-1',
    documentId: 'document-1',
  });
  await session.start(request());
  return { session, transport };
}

describe('DesignRunSessionV2 · RESUME', () => {
  it('resumes a paused crystal run, which has no checkpoint, with the shared no-checkpoint binding', async () => {
    const { session, transport } = await startedSession(pausedCrystal());
    try {
      expect(session.commandAvailability({ kind: 'RESUME' })).toEqual({
        enabled: true,
        reason: null,
      });
      await session.dispatchCommand({ kind: 'RESUME' });
      const [input] = vi.mocked(transport.command).mock.calls[0]!;
      expect(input.command).toEqual({
        ...expectedFence,
        kind: 'RESUME',
        ...CRYSTAL_RESUME_CHECKPOINT_BINDING,
      });
    } finally {
      await session.disposeApplication();
    }
  });

  it('still refuses to resume a paused candidate run that has no checkpoint', async () => {
    const { session, transport } = await startedSession(pausedCandidate());
    try {
      expect(session.commandAvailability({ kind: 'RESUME' })).toEqual({
        enabled: false,
        reason: 'CHECKPOINT_BINDING_UNAVAILABLE',
      });
      await expect(
        session.dispatchCommand({ kind: 'RESUME' }),
      ).rejects.toBeInstanceOf(DesignRunCommandBindingError);
      expect(transport.command).not.toHaveBeenCalled();
    } finally {
      await session.disposeApplication();
    }
  });

  it('still resumes a paused candidate run from the checkpoint it names', async () => {
    const { session, transport } = await startedSession(
      pausedCandidate({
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
        snapshotSequence: 2,
        durableEventHeadSequence: 2,
        durableEventHeadHash: digest('2'),
        acknowledgedSequence: 2,
        lastCheckpointSequence: 2,
        candidateIds: ['candidate-1'],
        fences: {
          ...pausedFences,
          checkpointHash: digest('5'),
          candidateId: 'candidate-1',
          candidateHash: digest('6'),
        },
      }),
    );
    try {
      await session.dispatchCommand({ kind: 'RESUME' });
      const [input] = vi.mocked(transport.command).mock.calls[0]!;
      expect(input.command).toEqual({
        ...expectedFence,
        kind: 'RESUME',
        checkpointId: 'checkpoint-1',
        checkpointHash: digest('5'),
      });
    } finally {
      await session.disposeApplication();
    }
  });
});
