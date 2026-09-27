import type {
  ReplayableRunEventPayloadV1,
  ReplayableRunEventV1,
  RunSnapshotV1,
} from '@repo/api-contracts';
import { describe, expect, it } from 'vitest';
import {
  createDesignRunViewState,
  reduceDesignRunEvent,
} from '../../../../src/features/design-agent/runtime/designRunReducer';
import {
  checkpointEvent,
  digest,
  snapshot,
  statusEvent,
} from '../_eventFixtures';

const reduce = reduceDesignRunEvent;

function initialView(override: Partial<RunSnapshotV1> = {}) {
  return createDesignRunViewState(snapshot(override));
}

function event(
  sequence: number,
  payload: ReplayableRunEventPayloadV1,
): ReplayableRunEventV1 {
  return statusEvent(sequence, 'GENERATING', { payload });
}

describe('designRunReducer · crystal authoring', () => {
  it('reads authoring and owned roots from the snapshot, defaulting historical runs to candidate', () => {
    expect(
      initialView({ authoring: 'crystal', ownedRootIds: ['hero'] }),
    ).toMatchObject({
      authoring: 'crystal',
      ownedRootIds: ['hero'],
      steps: [],
    });
    expect(initialView()).toMatchObject({
      authoring: 'candidate',
      ownedRootIds: [],
      steps: [],
    });
  });

  it('accumulates PATCH_APPLIED steps and follows OWNERSHIP_CHANGED', () => {
    let view = initialView({ authoring: 'crystal', ownedRootIds: ['hero'] });
    view = reduce(
      view,
      event(1, {
        kind: 'OWNERSHIP_CHANGED',
        ownedRootIds: ['hero', 'footer'],
        cause: 'CREATED',
      }),
    );
    expect(view.ownedRootIds).toEqual(['hero', 'footer']);
    view = reduce(
      view,
      event(2, {
        kind: 'PATCH_APPLIED',
        stepId: 's1',
        toolCallId: 't1',
        tool: 'insert',
        label: 'Agent: insert Footer',
        affectedIds: ['footer'],
        createdRootIds: ['footer'],
        serverSequence: 7,
        stateHash: 'sha256:' + 'a'.repeat(64),
        overriddenByUser: [],
      }),
    );
    expect(view.steps).toHaveLength(1);
    expect(view.steps[0]).toMatchObject({
      sequence: 2,
      stepId: 's1',
      tool: 'insert',
      label: 'Agent: insert Footer',
      affectedIds: ['footer'],
      createdRootIds: ['footer'],
      serverSequence: 7,
      overriddenByUser: [],
    });
  });

  it('never gives a crystal view an active checkpoint, so no ghost or canonical handoff can bind to one', () => {
    const fromSnapshot = initialView({
      authoring: 'crystal',
      ownedRootIds: ['hero'],
      lastCheckpointSequence: 0,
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
    });
    expect(fromSnapshot.activeCheckpoint).toBeNull();
    expect(fromSnapshot.checkpoints).toEqual([]);

    const afterEvent = reduce(
      initialView({ authoring: 'crystal' }),
      checkpointEvent(1),
    );
    expect(afterEvent.activeCheckpoint).toBeNull();
    expect(afterEvent.checkpoints).toEqual([]);
    expect(
      reduce(initialView(), checkpointEvent(1)).activeCheckpoint,
    ).not.toBeNull();
  });
});
