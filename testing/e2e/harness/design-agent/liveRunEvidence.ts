import assert from 'node:assert/strict';

export function evidenceObject(value: unknown): Record<string, unknown> {
  assert.ok(
    typeof value === 'object' && value !== null && !Array.isArray(value),
    'Expected an evidence object',
  );
  return value as Record<string, unknown>;
}

export interface LiveCompletionReceipt {
  readonly runId: string;
  readonly documentId: string;
  readonly applicationId: string;
  readonly checkpointId: string;
  readonly checkpointHash: string;
  readonly serverSequence: number;
  readonly rootIds: readonly string[];
  readonly completion: 'complete' | 'unverified';
}

function nonempty(value: unknown): string {
  assert.ok(
    typeof value === 'string' && value.length > 0,
    'Expected an evidence identity',
  );
  return value;
}

/** A saved partial document is useful evidence, but never a passing success case. */
export function assertLiveCompletion(
  raw: unknown,
  documentId: string,
): LiveCompletionReceipt {
  const snapshot = evidenceObject(raw);
  assert.equal(
    snapshot.documentId,
    documentId,
    'The document must match the UI workspace',
  );
  assert.equal(
    snapshot.workspaceId,
    documentId,
    'The workspace must match the document',
  );
  assert.equal(
    snapshot.applicationMode,
    'LIVE',
    'Full mode must produce a LIVE run',
  );
  const outcome = evidenceObject(snapshot.outcome);
  assert.equal(
    outcome.code,
    'LIVE_APPLIED',
    'The run must durably apply its design',
  );
  assert.equal(
    outcome.runId,
    snapshot.runId,
    'The outcome must belong to this run',
  );
  const payload = evidenceObject(outcome.payload);
  assert.equal(payload.stopReason, 'completed', 'Generation must be completed');
  assert.ok(
    payload.completion === 'complete' || payload.completion === 'unverified',
    'Saved partial work does not pass the live gate',
  );
  const truth = evidenceObject(outcome.canonicalVersionTruth);
  assert.equal(truth.kind, 'LIVE_APPLIED');
  const application = evidenceObject(truth.application);
  assert.equal(
    application.documentId,
    documentId,
    'The receipt must bind this document',
  );
  assert.equal(
    application.runId,
    snapshot.runId,
    'The receipt must bind this run',
  );
  const checkpoint = evidenceObject(snapshot.activeCheckpoint);
  assert.equal(
    checkpoint.checkpointId,
    application.checkpointId,
    'The receipt must bind the current checkpoint',
  );
  assert.equal(
    checkpoint.checkpointHash,
    application.checkpointHash,
    'The receipt must bind the current checkpoint hash',
  );
  assert.equal(
    evidenceObject(snapshot.fences).checkpointHash,
    application.checkpointHash,
  );
  assert.deepEqual(
    checkpoint.liveApplication,
    application,
    'Checkpoint and outcome must identify the same durable write',
  );
  assert.ok(
    typeof application.serverSequence === 'number' &&
      Number.isSafeInteger(application.serverSequence) &&
      application.serverSequence > 0,
  );
  assert.ok(
    Array.isArray(application.rootIds) && application.rootIds.length > 0,
  );
  return {
    runId: nonempty(snapshot.runId),
    documentId,
    applicationId: nonempty(application.applicationId),
    checkpointId: nonempty(application.checkpointId),
    checkpointHash: nonempty(application.checkpointHash),
    serverSequence: application.serverSequence,
    rootIds: application.rootIds.map(nonempty),
    completion: payload.completion,
  };
}

export interface ObservedLiveLayer {
  readonly id: string;
  readonly name: string;
  readonly width: number;
  readonly height: number;
}

export function assertPersistedLiveLayers(
  receipt: LiveCompletionReceipt,
  layers: readonly ObservedLiveLayer[],
): void {
  for (const rootId of receipt.rootIds) {
    const root = layers.find((layer) => layer.id === rootId);
    assert.ok(
      root,
      `The saved root ${rootId} must exist in the canonical canvas`,
    );
    assert.ok(
      Number.isFinite(root.width) &&
        root.width > 0 &&
        Number.isFinite(root.height) &&
        root.height > 0,
      `The saved root ${rootId} must have visible geometry`,
    );
  }
}
