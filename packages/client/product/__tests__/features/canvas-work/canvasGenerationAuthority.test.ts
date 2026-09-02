import { describe, expect, it, vi } from 'vitest';
import {
  createCandidateResourceManifest,
  prepareCandidateRevisionPayload,
  type CandidateResourceDigestV1,
} from '@repo/engine/serialization';
import { sha256Bytes } from '@repo/shared';
import { WorkspaceTesting } from '@repo/workspace/testing';
import {
  applyPreparedCanvasCandidate,
  prepareCanvasCandidate,
} from '@/features/canvas-work/applyCanvasCandidate';
import { createCandidateResourcePreparer } from '@/features/canvas-work/candidateResourcePreparer';
import type {
  CanvasCandidateCommitTarget,
  CanvasCandidateProjection,
} from '@/features/canvas-work/canvasCandidateProjection';
import type {
  CanvasCandidateRevision,
  CanvasGenerationEvent,
} from '@/features/canvas-work/canvasGenerationContract';
import {
  createCanvasGenerationRun,
  type CanvasGenerationDependencies,
} from '@/features/canvas-work/canvasGenerationRun';

const ROOT_ID = 'authority-race-root';
const FONT_ID = 'authority-race-font';
const FONT_BYTES = new Uint8Array([0x00, 0x01, 0x00, 0x00, 0x11, 0x22]);
const FONT_DIGEST = `sha256:${sha256Bytes(FONT_BYTES)}` as CandidateResourceDigestV1;
const RESOURCES = createCandidateResourceManifest({
  schemaVersion: 1,
  blobs: [
    {
      digest: FONT_DIGEST,
      byteLength: FONT_BYTES.byteLength,
      mediaType: 'font/ttf',
    },
  ],
  fonts: [
    {
      id: FONT_ID,
      family: 'Authority Race',
      weight: 400,
      style: 'normal',
      axes: {},
      blobDigest: FONT_DIGEST,
    },
  ],
  images: [],
  tokenSets: [],
  tokenSetOrder: [],
  tokenSetStatuses: {},
  themes: [],
  themeGroups: [],
  activeThemes: [],
});

const APPEARANCE = {
  opacity: 1,
  visible: true,
  locked: false,
  blendMode: 'normal' as const,
};

function candidateRevision(): CanvasCandidateRevision {
  const prepared = prepareCandidateRevisionPayload({
    rootIds: [ROOT_ID],
    operations: [
      {
        kind: 'insertNode',
        node: {
          id: ROOT_ID,
          type: 'frame',
          name: 'Authority race candidate',
          parentId: null,
          components: {
            transform: {
              x: 0,
              y: 0,
              width: 240,
              height: 160,
              rotation: 0,
            },
            appearance: APPEARANCE,
          },
        },
      },
    ],
    snapshot: { schemaVersion: 4, nodes: [], rootIds: [] },
    resources: RESOURCES,
  });
  return {
    kind: 'candidate-revision',
    runId: 'authority-race-run',
    seq: 0,
    itemId: 'authority-race-run:candidate',
    provenance: 'model',
    candidateId: 'authority-race-candidate',
    revision: 1,
    baseRevision: null,
    sourceHash: `sha256:${'a'.repeat(64)}`,
    revisionDigest: prepared.revisionDigest,
    plannedSectionCount: 1,
    sectionPreviews: [],
    ...prepared.payload,
    diagnostics: [],
  };
}

function ready(candidate: CanvasCandidateRevision): CanvasGenerationEvent {
  return {
    kind: 'candidate-ready',
    runId: candidate.runId,
    seq: 0,
    itemId: `${candidate.runId}:ready`,
    provenance: 'host',
    candidateId: candidate.candidateId,
    revision: candidate.revision,
    revisionDigest: candidate.revisionDigest,
  };
}

function eventChannel() {
  const events: CanvasGenerationEvent[] = [];
  let wake: (() => void) | null = null;
  let sequence = 0;
  return {
    push(event: CanvasGenerationEvent) {
      events.push({ ...event, seq: (sequence += 1) });
      wake?.();
      wake = null;
    },
    async *iterate(signal: AbortSignal) {
      const nudge = () => {
        wake?.();
        wake = null;
      };
      signal.addEventListener('abort', nudge);
      try {
        while (!signal.aborted) {
          const event = events.shift();
          if (event !== undefined) {
            yield event;
            continue;
          }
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

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

async function createAuthorityHarness() {
  const doc = await WorkspaceTesting.open({
    workspaceId: `canvas-authority-${crypto.randomUUID()}`,
  });
  const otherDoc = await WorkspaceTesting.open({
    workspaceId: `canvas-authority-other-${crypto.randomUUID()}`,
  });
  const page = doc.getPages()[0]!;
  const alternatePageId = doc.addPage('Alternate target');
  const alternatePage = doc.getPage(alternatePageId)!;
  const otherPage = otherDoc.getPages()[0]!;
  doc.undo.clear();
  otherDoc.undo.clear();

  const channel = eventChannel();
  const projected = deferred<void>();
  const applicationSettled = deferred<void>();
  const dryRunRelease = deferred<void>();
  const beforeTargetCommit = vi.fn(async () => dryRunRelease.promise);
  let currentTarget: CanvasCandidateCommitTarget = { doc, page };
  const resourcePreparer = createCandidateResourcePreparer({
    ensureResident: async () => {},
    findByDigest: (digest) =>
      digest === FONT_DIGEST
        ? { digest: FONT_DIGEST, buffer: FONT_BYTES.slice().buffer }
        : null,
    findCanonicalDigest: () => FONT_DIGEST,
    subscribeCanonicalRegistrations: () => () => {},
  });
  const projection: CanvasCandidateProjection = {
    show: vi.fn(async (input) => {
      const preparedResources = await resourcePreparer.prepare(
        input.revision.resources,
        { page, signal: input.signal },
      );
      const preparedCandidate = prepareCanvasCandidate({
        candidate: input.revision,
        placement: input.placement,
        preparedResources,
      });
      return {
        bounds: { x: 0, y: 0, width: 240, height: 160 },
        rootIds: input.revision.rootIds,
        target: { doc, page },
        lease: {
          isValid: () => true,
          subscribeInvalidated: () => {
            projected.resolve(undefined);
            return () => {};
          },
        },
        preparedResources,
        preparedCandidate,
        documentRevision: doc.getRevision(),
      };
    }),
    clear: vi.fn(),
  };
  const applyCandidate = vi.fn<CanvasGenerationDependencies['applyCandidate']>(
    async (input) => {
      const application = applyPreparedCanvasCandidate({
        ...input,
        executionTestSeam: { beforeTargetCommit },
      });
      try {
        return await application;
      } finally {
        applicationSettled.resolve(undefined);
      }
    },
  );
  const run = createCanvasGenerationRun({
    gateway: { generate: (_prompt, _model, signal) => channel.iterate(signal) },
    projection,
    getCommitTarget: () => currentTarget,
    getPlacement: () => ({ x: 700, y: 0, width: 960 }),
    applyCandidate,
    select: vi.fn(),
    focus: vi.fn(),
  });

  return {
    doc,
    otherDoc,
    page,
    alternatePage,
    otherPage,
    channel,
    projected: projected.promise,
    applicationSettled: applicationSettled.promise,
    beforeTargetCommit,
    run,
    waitForDryRun: async () => {
      await vi.waitFor(() => expect(beforeTargetCommit).toHaveBeenCalledOnce(), {
        timeout: 200,
        interval: 10,
      });
    },
    releaseDryRun: () => {
      dryRunRelease.resolve(undefined);
    },
    setTarget: (target: CanvasCandidateCommitTarget) => {
      currentTarget = target;
    },
    assertNoMutation: () => {
      expect(page.sceneGraph.getNode(ROOT_ID)).toBeUndefined();
      expect(doc.getFont(FONT_ID)).toBeNull();
      expect(doc.undo.undoStackLength).toBe(0);
    },
    destroy: async () => {
      await run.dispose();
      await doc.destroy();
      await otherDoc.destroy();
    },
  };
}

describe('canvas generation post-dry-run commit authority', () => {
  it.each(['page', 'workspace'] as const)(
    'refuses a commit after the %s target changes during dry-run',
    async (targetKind) => {
      const harness = await createAuthorityHarness();
      try {
        const candidate = candidateRevision();
        const outcome = harness.run.execute({ prompt: 'p', model: 'm' });
        harness.channel.push(candidate);
        harness.channel.push(ready(candidate));
        await harness.waitForDryRun();

        harness.setTarget(
          targetKind === 'page'
            ? { doc: harness.doc, page: harness.alternatePage }
            : { doc: harness.otherDoc, page: harness.otherPage },
        );
        harness.releaseDryRun();

        await expect(outcome).resolves.toEqual({ kind: 'failed' });
        await harness.applicationSettled;
        harness.assertNoMutation();
      } finally {
        await harness.destroy();
      }
    },
  );

  it.each(['failed', 'timed-out', 'disconnected'] as const)(
    'revokes a commit when the run becomes %s during dry-run',
    async (reason) => {
      const harness = await createAuthorityHarness();
      try {
        const candidate = candidateRevision();
        const outcome = harness.run.execute({ prompt: 'p', model: 'm' });
        harness.channel.push(candidate);
        harness.channel.push(ready(candidate));
        await harness.waitForDryRun();

        const terminated = harness.run.terminate(reason);
        harness.releaseDryRun();

        expect(terminated).toBe(true);
        await expect(outcome).resolves.toEqual({ kind: reason });
        await harness.applicationSettled;
        harness.assertNoMutation();
      } finally {
        await harness.destroy();
      }
    },
  );

  it('preserves an authoritative commit when explicitly cancelled during dry-run', async () => {
    const harness = await createAuthorityHarness();
    try {
      const candidate = candidateRevision();
      const outcome = harness.run.execute({ prompt: 'p', model: 'm' });
      harness.channel.push(candidate);
      harness.channel.push(ready(candidate));
      await harness.waitForDryRun();

      const terminated = harness.run.terminate('cancelled');
      harness.releaseDryRun();

      expect(terminated).toBe(false);
      await expect(outcome).resolves.toEqual(
        expect.objectContaining({ kind: 'applied' }),
      );
      await harness.applicationSettled;
      expect(harness.page.sceneGraph.getNode(ROOT_ID)).toBeDefined();
      expect(harness.doc.getFont(FONT_ID)?.bytes).toEqual(FONT_BYTES);
      expect(harness.doc.undo.undoStackLength).toBe(1);
    } finally {
      await harness.destroy();
    }
  });
});
