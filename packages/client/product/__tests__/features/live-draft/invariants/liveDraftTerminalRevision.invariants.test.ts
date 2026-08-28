import { fc, it } from '@fast-check/vitest';
import { describe, expect, vi } from 'vitest';
import { LocalScene } from '@repo/engine/scene';
import {
  createCandidateResourceManifest,
  prepareCandidateRevisionPayload,
} from '@repo/engine/serialization';
import {
  createPreparedCandidateImmutableResourceContext,
  createPreparedCandidateResourceStore,
  disposePreparedCandidateResourceStore,
} from '@repo/workspace';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type {
  CandidateRevisionV1,
  CandidateReadyV1,
  DraftProjectionV1,
  DraftViewEventV1,
  PreparedCandidateResourcesV1,
} from '@/features/live-draft';
import { prepareDraftCandidate } from '@/features/live-draft/applyDraftCandidate';
import { createLiveDraftRun } from '@/features/live-draft/liveDraftRun';

const PLACEMENT = { x: 0, y: 0, width: 960 } as const;

const EMPTY_RESOURCE_BUNDLE = createCandidateResourceManifest({
  schemaVersion: 1,
  blobs: [],
  fonts: [],
  images: [],
  tokenSets: [],
  tokenSetOrder: [],
  tokenSetStatuses: {},
  themes: [],
  themeGroups: [],
  activeThemes: [],
});

function disposablePreparedResources(): PreparedCandidateResourcesV1 {
  const store = createPreparedCandidateResourceStore();
  return {
    manifestHash: 'sha256:test',
    materialize: (snapshot) =>
      createPreparedCandidateImmutableResourceContext({
        snapshot,
        manifest: EMPTY_RESOURCE_BUNDLE,
        store,
      }),
    metrics: () => ({
      residencyLoads: 0,
      resolutions: 0,
      hashes: 0,
      ownershipCopies: 0,
      uniqueDigests: 0,
      disposals: 0,
      releasedBodies: 0,
      disposed: false,
    }),
    subscribeInvalidated: () => () => {},
    dispose: vi.fn(() => disposePreparedCandidateResourceStore(store)),
  };
}

function createEventChannel() {
  const queue: DraftViewEventV1[] = [];
  let seq = 0;
  let closed = false;
  let wake: (() => void) | null = null;
  const nudge = () => {
    wake?.();
    wake = null;
  };
  return {
    push(event: DraftViewEventV1) {
      if ('runId' in event) {
        Object.assign(event, { seq: (seq += 1) });
      }
      queue.push(event);
      nudge();
    },
    close() {
      closed = true;
      nudge();
    },
    async *iterate(signal: AbortSignal): AsyncIterable<DraftViewEventV1> {
      signal.addEventListener('abort', nudge);
      try {
        while (!signal.aborted) {
          const next = queue.shift();
          if (next !== undefined) {
            yield next;
            continue;
          }
          if (closed) return;
          await new Promise<void>((resolve) => {
            wake = resolve;
          });
        }
      } finally {
        signal.removeEventListener('abort', nudge);
      }
    },
  };
}

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function revision(number: number): CandidateRevisionV1 {
  const prepared = prepareCandidateRevisionPayload({
    rootIds: [],
    operations: [],
    snapshot: { schemaVersion: 4, nodes: [], rootIds: [] },
    resources: EMPTY_RESOURCE_BUNDLE,
  });
  return {
    kind: 'candidate-revision',
    runId: 'run-1',
    seq: 0,
    itemId: 'run-1:artifact:candidate-1',
    provenance: 'model',
    candidateId: 'candidate-1',
    revision: number,
    baseRevision: number === 1 ? null : number - 1,
    sourceHash: `sha256:${String(number).repeat(64)}`,
    revisionDigest: prepared.revisionDigest,
    plannedSectionCount: 1,
    sectionPreviews: [
      {
        sectionId: 'section-1',
        ordinal: 0,
        attemptId: 'attempt-section-1',
        fragmentHash: `sha256:${String(number).repeat(64)}`,
        rootNodeId: 'draft:section-1',
        sectionComplete: true,
      },
    ],
    ...prepared.payload,
    diagnostics: [],
  };
}

function terminalFrom(revision: CandidateRevisionV1): CandidateReadyV1 {
  return {
    kind: 'candidate-ready',
    runId: revision.runId,
    seq: 0,
    itemId: `${revision.runId}:terminal`,
    provenance: 'host',
    candidateId: revision.candidateId,
    revision: revision.revision,
    revisionDigest: revision.revisionDigest,
  };
}

describe('live draft terminal revision invariants', () => {
  it.prop(
    [
      fc.array(fc.boolean(), { minLength: 1, maxLength: 6 }),
      fc.nat({ max: 5 }),
    ],
    { numRuns: 40 },
  )(
    'never authorizes an earlier revision after a later revision was received',
    async (projectionOutcomes, terminalOffset) => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const doc = await WorkspaceTesting.open({
        workspaceId: `live-draft-property-${crypto.randomUUID()}`,
      });
      const page = doc.getPages()[0]!;
      const localScene = new LocalScene(page.sceneGraph);
      const channel = createEventChannel();
      const applyCandidate = vi.fn(async () => [] as readonly string[]);
      const projection: DraftProjectionV1 = {
        show: async ({ revision: next, placement }) => {
          if (!projectionOutcomes[next.revision - 1]) {
            throw new Error(`projection ${next.revision} failed`);
          }
          const preparedResources = disposablePreparedResources();
          return {
            bounds: { x: 0, y: 0, width: 1, height: 1 },
            rootIds: next.rootIds,
            target: { doc, page },
            lease: {
              isValid: () => true,
              subscribeInvalidated: () => () => {},
            },
            preparedResources,
            preparedCandidate: prepareDraftCandidate({
              candidate: next,
              placement,
              preparedResources,
            }),
            documentRevision: doc.getRevision(),
          };
        },
        clear: () => {},
      };
      const run = createLiveDraftRun({
        gateway: {
          generate: (_prompt, _model, signal) => channel.iterate(signal),
        },
        projection,
        getLocalScene: () => localScene,
        getCommitTarget: () => ({ doc, page }),
        getSlotPlacement: () => PLACEMENT,
        applyCandidate,
        select: () => {},
        focus: () => {},
        focusBounds: () => {},
      });

      try {
        const revisions = projectionOutcomes.map((_outcome, index) =>
          revision(index + 1),
        );
        run.start('sequence property', 'claude-sonnet');
        for (const next of revisions) {
          channel.push(next);
          await settle();
        }
        const terminalIndex = Math.min(terminalOffset, revisions.length - 1);
        channel.push(terminalFrom(revisions[terminalIndex]!));
        await settle();

        const exactLatestProjected =
          terminalIndex === revisions.length - 1 &&
          projectionOutcomes[projectionOutcomes.length - 1] === true;
        expect(run.getState().kind === 'ready').toBe(exactLatestProjected);
        expect(applyCandidate).not.toHaveBeenCalled();
      } finally {
        run.dispose();
        channel.close();
        await doc.destroy();
      }
    },
  );
});
