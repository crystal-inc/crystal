import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { LocalScene } from '@repo/engine/scene';
import {
  BUNDLED_INTER_CANDIDATE_RESOURCE_MANIFEST,
  BUNDLED_INTER_ITALIC_DIGEST,
  BUNDLED_INTER_UPRIGHT_DIGEST,
  type CandidateResourceDigestV1,
} from '@repo/engine/serialization';
import { WorkspaceTesting } from '@repo/workspace/testing';
import {
  applyDraftCandidate,
  createCandidateResourcePreparer,
  createDraftGateway,
  createLiveDraftRun,
  createLocalSceneDraftProjection,
  type CandidateResourcePreparerV1,
  type DraftTransportV1,
  type PreparedCandidateResourcesV1,
} from '@/features/live-draft';

function loadFont(name: string): ArrayBuffer {
  const bytes = readFileSync(
    new URL(`../../../src/assets/fonts/${name}`, import.meta.url),
  );
  return bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  ) as ArrayBuffer;
}

const upright = loadFont('InterVariable.ttf');
const italic = loadFont('InterVariable-Italic.ttf');
const manifest = BUNDLED_INTER_CANDIDATE_RESOURCE_MANIFEST;
const operations = [
  {
    kind: 'insertNode',
    node: {
      id: 'draft:root',
      type: 'frame',
      name: 'One complete revision',
      parentId: null,
      components: {
        transform: { x: 10, y: 20, width: 320, height: 180, rotation: 0 },
        appearance: {
          opacity: 1,
          visible: true,
          locked: false,
          blendMode: 'normal',
        },
      },
    },
  },
];

async function waitFor(predicate: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  throw new Error('Timed out waiting for live draft state');
}

describe('descriptor-backed live draft vertical', () => {
  it('streams, projects and keeps one full revision using one two-body sidecar', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `descriptor-vertical-${crypto.randomUUID()}`,
    });
    try {
      const page = doc.getPages()[0]!;
      const localScene = new LocalScene(page.sceneGraph);
      const findByDigest = vi.fn((digest: CandidateResourceDigestV1) => {
        if (digest === BUNDLED_INTER_UPRIGHT_DIGEST)
          return { digest, buffer: upright };
        if (digest === BUNDLED_INTER_ITALIC_DIGEST)
          return { digest, buffer: italic };
        return null;
      });
      const basePreparer = createCandidateResourcePreparer({
        ensureResident: async () => {},
        findByDigest,
      });
      let prepared: PreparedCandidateResourcesV1 | null = null;
      let appliedPrepared: PreparedCandidateResourcesV1 | null = null;
      let dispose: ReturnType<typeof vi.fn> | null = null;
      const resourcePreparer: CandidateResourcePreparerV1 = {
        async prepare(value, options) {
          const valuePrepared = await basePreparer.prepare(value, options);
          const disposeSpy = vi.fn(() => valuePrepared.dispose());
          dispose = disposeSpy;
          prepared = { ...valuePrepared, dispose: disposeSpy };
          return prepared;
        },
      };
      const revision = {
        kind: 'candidate-revision',
        runId: 'run-1',
        candidateId: 'candidate-1',
        revision: 1,
        baseRevision: null,
        sourceHash: `sha256:${'5'.repeat(64)}`,
        rootIds: ['draft:root'],
        operations,
        snapshot: { schemaVersion: 4, nodes: [], rootIds: [] },
        resources: manifest,
        diagnostics: [],
      };
      const transport: DraftTransportV1 = {
        generate: async () =>
          (async function* () {
            yield {
              kind: 'planned',
              sections: [{ id: 'section-1', intent: 'One complete section' }],
            };
            yield revision;
            yield {
              kind: 'candidate',
              candidateId: 'candidate-1',
              rootIds: ['draft:root'],
              operations,
              snapshot: revision.snapshot,
              resources: manifest,
            };
          })(),
      };
      const projection = createLocalSceneDraftProjection({
        getTarget: () => ({ doc, localScene, sourcePage: page }),
        subscribeTarget: () => () => {},
        resourcePreparer,
      });
      const run = createLiveDraftRun({
        gateway: createDraftGateway(transport),
        projection,
        getLocalScene: () => localScene,
        getCommitTarget: () => ({ doc, page }),
        getSlotPlacement: () => ({ x: 700, y: 0, width: 960 }),
        applyCandidate: (input) => {
          appliedPrepared = input.preparedResources;
          return applyDraftCandidate(input);
        },
        select: () => {},
        focus: () => {},
        focusBounds: () => {},
      });

      expect(run.start('one section', 'gpt-5.6-terra')).toBe(true);
      await waitFor(() => run.getState().kind === 'ready');
      expect(page.sceneGraph.getNode('draft:root')).toBeUndefined();
      expect(localScene.getNode('draft:root')).toBeDefined();
      expect(findByDigest.mock.calls.map(([digest]) => digest)).toEqual([
        BUNDLED_INTER_UPRIGHT_DIGEST,
        BUNDLED_INTER_ITALIC_DIGEST,
      ]);
      expect(prepared).not.toBeNull();
      const retained = prepared as unknown as PreparedCandidateResourcesV1;
      expect(
        retained
          .materialize(revision.snapshot)
          .resources.manifest.fonts.map(({ axes }) => axes.wght),
      ).toEqual([400, 400, 700, 700]);

      run.finish();
      await waitFor(() => run.getState().kind === 'kept');
      expect(
        page.sceneGraph.getNode('draft:root')?.components.transform.x,
      ).toBe(700);
      expect(doc.getFonts()).toHaveLength(4);
      expect(appliedPrepared).toBe(prepared);
      expect(dispose).toHaveBeenCalledOnce();
      expect(localScene.size().ghosts).toBe(0);
      run.dispose();
    } finally {
      await doc.destroy();
    }
  });
});
