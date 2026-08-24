import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  getLiveDraftE2EEvidence,
  liveDraftE2EObserver,
  resetLiveDraftE2EEvidence,
} from '@/features/e2e-fixtures/liveDraftEvidence';

const resources = Object.freeze({
  residencyLoads: 0,
  resolutions: 0,
  hashes: 0,
  ownershipCopies: 0,
  uniqueDigests: 0,
  disposals: 0,
  releasedBodies: 0,
  disposed: false,
});

function projection(revision: number) {
  return Object.freeze({
    runId: 'run',
    candidateId: 'candidate',
    revision,
    revisionDigest: `sha256:${revision.toString(16).padStart(64, '0')}`,
  });
}

afterEach(() => {
  resetLiveDraftE2EEvidence();
  vi.restoreAllMocks();
});

describe('live draft E2E evidence', () => {
  it('evicts an unmatched receipt when the bounded revision window fills', () => {
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => ++now);

    for (let revision = 1; revision <= 33; revision += 1) {
      liveDraftE2EObserver.revisionReceived(projection(revision));
    }
    liveDraftE2EObserver.revisionProjected({
      projection: projection(1),
      resources,
    });

    expect(getLiveDraftE2EEvidence().revisions.at(-1)?.latencyMs).toBe(0);
  });
});
