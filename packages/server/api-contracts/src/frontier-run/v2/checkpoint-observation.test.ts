import { describe, expect, it } from 'vitest';
import {
  CheckpointObservationRequestSchema,
  CheckpointObservationSchema,
  CompleteCheckpointObservationInputSchema,
} from './checkpoint-observation';
const request = {
  runId: 'run',
  checkpointHash: `sha256:${'a'.repeat(64)}`,
  documentId: 'doc',
  logicalPageId: 'page',
  artifactId: 'observation:one',
  scopeId: 'root',
  intentRevision: 0,
  cancelEpoch: 0,
  deadlineAtMs: 1000,
};
describe('checkpoint observations', () => {
  it('bounds a host-owned capture request and rejects extra authority', () => {
    expect(CheckpointObservationRequestSchema.parse(request)).toEqual(request);
    expect(
      CheckpointObservationRequestSchema.safeParse({
        ...request,
        url: 'file:///secret',
      }).success,
    ).toBe(false);
  });
  it('keeps binary out of immutable metadata and rejects oversized pixels', () => {
    const available = {
      status: 'AVAILABLE',
      artifactId: request.artifactId,
      checkpointHash: request.checkpointHash,
      scopeId: 'root',
      observationHash: request.checkpointHash,
      mediaType: 'image/png',
      width: 2000,
      height: 2000,
      byteLength: 2097152,
    };
    expect(CheckpointObservationSchema.safeParse(available).success).toBe(true);
    for (const fields of [
      { width: 2001 },
      { byteLength: 2097153 },
      { bytes: 'payload' },
    ])
      expect(
        CheckpointObservationSchema.safeParse({ ...available, ...fields })
          .success,
      ).toBe(false);
    expect(
      CompleteCheckpointObservationInputSchema.safeParse({
        runId: 'run',
        artifactId: 'one',
        result: { status: 'UNAVAILABLE', reason: 'STALE_CHECKPOINT' },
      }).success,
    ).toBe(true);
  });
});
