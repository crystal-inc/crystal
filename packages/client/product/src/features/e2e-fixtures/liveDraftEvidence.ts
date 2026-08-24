import type {
  LiveDraftObserverV1,
  LiveDraftProjectedRevisionV1,
} from '@/features/live-draft/liveDraftRun';

const MAX_REVISIONS = 32;

interface RevisionEvidence {
  readonly projection: LiveDraftProjectedRevisionV1;
  readonly latencyMs: number;
  readonly resources: Parameters<
    LiveDraftObserverV1['revisionProjected']
  >[0]['resources'];
}

interface DisposalEvidence {
  readonly projection: LiveDraftProjectedRevisionV1;
  readonly resources: Parameters<
    LiveDraftObserverV1['resourcesDisposed']
  >[0]['resources'];
}

export interface LiveDraftE2EEvidence {
  readonly generation: number;
  readonly revisions: readonly RevisionEvidence[];
  readonly disposals: readonly DisposalEvidence[];
}

const listeners = new Set<() => void>();
const receivedAt = new Map<string, number>();
let snapshot: LiveDraftE2EEvidence = Object.freeze({
  generation: 0,
  revisions: Object.freeze([]),
  disposals: Object.freeze([]),
});

function revisionKey(revision: LiveDraftProjectedRevisionV1): string {
  return `${revision.runId}:${revision.candidateId}:${revision.revision}:${revision.revisionDigest}`;
}

function publish(next: LiveDraftE2EEvidence): void {
  snapshot = Object.freeze(next);
  for (const listener of listeners) listener();
}

export const liveDraftE2EObserver: LiveDraftObserverV1 = Object.freeze({
  revisionReceived(revision: LiveDraftProjectedRevisionV1) {
    const key = revisionKey(revision);
    receivedAt.delete(key);
    receivedAt.set(key, performance.now());
    while (receivedAt.size > MAX_REVISIONS) {
      const oldest = receivedAt.keys().next().value;
      if (oldest === undefined) break;
      receivedAt.delete(oldest);
    }
  },
  revisionProjected(
    evidence: Parameters<LiveDraftObserverV1['revisionProjected']>[0],
  ) {
    const key = revisionKey(evidence.projection);
    const startedAt = receivedAt.get(key);
    receivedAt.delete(key);
    publish({
      ...snapshot,
      revisions: Object.freeze(
        [
          ...snapshot.revisions,
          Object.freeze({
            ...evidence,
            latencyMs:
              startedAt === undefined
                ? 0
                : Math.max(0, performance.now() - startedAt),
          }),
        ].slice(-MAX_REVISIONS),
      ),
    });
  },
  resourcesDisposed(
    evidence: Parameters<LiveDraftObserverV1['resourcesDisposed']>[0],
  ) {
    publish({
      ...snapshot,
      disposals: Object.freeze(
        [...snapshot.disposals, Object.freeze(evidence)].slice(-MAX_REVISIONS),
      ),
    });
  },
});

export function resetLiveDraftE2EEvidence(): void {
  receivedAt.clear();
  publish({
    generation: snapshot.generation + 1,
    revisions: Object.freeze([]),
    disposals: Object.freeze([]),
  });
}

export function subscribeLiveDraftE2EEvidence(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getLiveDraftE2EEvidence(): LiveDraftE2EEvidence {
  return snapshot;
}
