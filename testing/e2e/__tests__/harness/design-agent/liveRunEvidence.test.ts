import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assertLiveCompletion,
  assertPersistedLiveLayers,
} from '../../../harness/design-agent/liveRunEvidence.ts';

function completed(completion = 'unverified', stopReason = 'completed') {
  const application = {
    applicationId: 'saved-1',
    runId: 'run-1',
    documentId: 'doc-1',
    checkpointId: 'checkpoint-1',
    checkpointHash: 'sha256:checkpoint',
    serverSequence: 4,
    rootIds: ['ai-live:root'],
  };
  return {
    runId: 'run-1',
    workspaceId: 'doc-1',
    documentId: 'doc-1',
    applicationMode: 'LIVE',
    fences: { checkpointHash: application.checkpointHash },
    activeCheckpoint: { ...application, liveApplication: application },
    outcome: {
      code: 'LIVE_APPLIED',
      runId: 'run-1',
      payload: { completion, stopReason },
      canonicalVersionTruth: { kind: 'LIVE_APPLIED', application },
    },
  };
}

test('successful LIVE evidence requires completed generation, never partial saved work', () => {
  for (const completion of ['unverified', 'complete']) {
    assert.equal(
      assertLiveCompletion(completed(completion), 'doc-1').completion,
      completion,
    );
  }
  assert.throws(
    () => assertLiveCompletion(completed('partial'), 'doc-1'),
    /partial/,
  );
  assert.throws(
    () => assertLiveCompletion(completed('unverified', 'failed'), 'doc-1'),
    /completed/,
  );
  assert.throws(
    () => assertLiveCompletion(completed('unverified', 'cancelled'), 'doc-1'),
    /completed/,
  );
});

test('saved receipt must bind the actual document and current checkpoint', () => {
  assert.throws(
    () => assertLiveCompletion(completed(), 'other-doc'),
    /document/,
  );
  const stale = completed();
  stale.activeCheckpoint.checkpointId = 'other-checkpoint';
  assert.throws(() => assertLiveCompletion(stale, 'doc-1'), /checkpoint/);
});

test('persisted canvas evidence requires every saved root with real geometry, including after reload', () => {
  const receipt = assertLiveCompletion(completed(), 'doc-1');
  const layers = [
    { id: 'ai-live:root', name: 'Rectangle', width: 100, height: 100 },
  ];
  assertPersistedLiveLayers(receipt, layers);
  assert.throws(() => assertPersistedLiveLayers(receipt, []), /saved root/);
  assert.throws(
    () => assertPersistedLiveLayers(receipt, [{ ...layers[0]!, width: 0 }]),
    /geometry/,
  );
});
