import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { buildTextDocFragment, scanDocFonts } from '@repo/engine/nodes';
import { LocalScene } from '@repo/engine/scene';
import { createTestNode } from '@repo/engine/testing';
import {
  BUNDLED_INTER_CANDIDATE_RESOURCE_MANIFEST,
  BUNDLED_INTER_ITALIC_DIGEST,
  BUNDLED_INTER_UPRIGHT_DIGEST,
  type CandidateResourceDigestV1,
} from '@repo/engine/serialization';
import { nodeForestToCandidateOperations } from '@repo/workspace';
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
import { collectPreviewResources } from '@/features/workspace-preview/generation/collectPreviewResources';
import { sha256Bytes } from '@repo/shared';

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
const operationFor = (
  id: string,
  name: string,
  y: number,
  weight: 400 | 700,
  italic: boolean,
) => {
  const node = createTestNode('text');
  node.id = id;
  node.name = name;
  node.parentId = null;
  node.components.transform = {
    x: 10,
    y,
    width: 320,
    height: 80,
    rotation: 0,
  };
  node.components.text!.doc = buildTextDocFragment([
    {
      runs: [
        {
          text: name,
          marks: [
            {
              type: 'fontFamily',
              attrs: { value: 'Inter', tokenRef: null },
            },
            {
              type: 'fontWeight',
              attrs: { value: weight, tokenRef: null },
            },
            {
              type: 'fontStyle',
              attrs: { value: italic ? 'italic' : 'normal', tokenRef: null },
            },
          ],
        },
      ],
    },
  ]);
  return nodeForestToCandidateOperations([node]);
};

async function waitFor(predicate: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  throw new Error('Timed out waiting for live draft state');
}

describe('descriptor-backed live draft vertical', () => {
  it('streams cumulative revisions and keeps the final one through one two-body run context', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `descriptor-vertical-${crypto.randomUUID()}`,
    });
    try {
      const page = doc.getPages()[0]!;
      const localScene = new LocalScene(page.sceneGraph);
      const residentUpright = upright.slice(0);
      const residentItalic = italic.slice(0);
      const findByDigest = vi.fn((digest: CandidateResourceDigestV1) => {
        if (digest === BUNDLED_INTER_UPRIGHT_DIGEST)
          return { digest, buffer: residentUpright };
        if (digest === BUNDLED_INTER_ITALIC_DIGEST)
          return { digest, buffer: residentItalic };
        return null;
      });
      const basePreparer = createCandidateResourcePreparer({
        ensureResident: async () => {},
        findByDigest,
      });
      let prepared: PreparedCandidateResourcesV1 | null = null;
      let appliedPrepared: PreparedCandidateResourcesV1 | null = null;
      let dispose: ReturnType<typeof vi.fn> | null = null;
      const materializations: ReturnType<typeof vi.fn>[] = [];
      const preparationMetrics: ReturnType<
        PreparedCandidateResourcesV1['metrics']
      >[] = [];
      const resourcePreparer: CandidateResourcePreparerV1 = {
        async prepare(value, options) {
          const valuePrepared = await basePreparer.prepare(value, options);
          preparationMetrics.push(valuePrepared.metrics());
          const disposeSpy = vi.fn(() => valuePrepared.dispose());
          const materializeSpy = vi.fn((snapshot: unknown) =>
            valuePrepared.materialize(snapshot),
          );
          dispose = disposeSpy;
          materializations.push(materializeSpy);
          prepared = {
            ...valuePrepared,
            materialize: materializeSpy,
            dispose: disposeSpy,
          };
          return prepared;
        },
      };
      const revisionOperations = [
        [
          ...operationFor('draft:header', 'Header regular', 20, 400, false),
          ...operationFor('draft:body', 'Body bold italic', 120, 700, true),
        ],
        [
          ...operationFor('draft:header', 'Header bold', 20, 700, false),
          ...operationFor('draft:body', 'Body regular italic', 120, 400, true),
          ...operationFor('draft:footer', 'Footer regular', 220, 400, false),
        ],
        [
          ...operationFor(
            'draft:header',
            'Header regular italic',
            20,
            400,
            true,
          ),
          ...operationFor('draft:body', 'Body bold', 120, 700, false),
          ...operationFor('draft:footer', 'Footer bold italic', 220, 700, true),
        ],
      ];
      const revisions = revisionOperations.map((operations, index) => ({
        kind: 'candidate-revision' as const,
        runId: 'run-1',
        candidateId: 'candidate-1',
        revision: index + 1,
        baseRevision: index === 0 ? null : index,
        sourceHash: `sha256:${String(index + 5).repeat(64)}`,
        rootIds: operations.flatMap((operation) =>
          operation.kind === 'insertNode' ? [operation.node.id] : [],
        ),
        operations,
        snapshot: { schemaVersion: 4 as const, nodes: [], rootIds: [] },
        resources: manifest,
        diagnostics: [],
      }));
      const finalRevision = revisions.at(-1)!;
      const revisionContinues = revisions.map(() => {
        let release!: () => void;
        const promise = new Promise<void>((resolve) => {
          release = resolve;
        });
        return { promise, release };
      });
      const transport: DraftTransportV1 = {
        generate: async () =>
          (async function* () {
            yield {
              kind: 'planned',
              sections: [{ id: 'section-1', intent: 'One complete section' }],
            };
            for (const [index, revision] of revisions.entries()) {
              yield revision;
              await revisionContinues[index]!.promise;
            }
            yield {
              kind: 'candidate',
              candidateId: 'candidate-1',
              rootIds: finalRevision.rootIds,
              operations: finalRevision.operations,
              snapshot: finalRevision.snapshot,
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
      const expectedProgressiveTuples = [
        [
          { family: 'Inter', weight: 400, italic: false },
          { family: 'Inter', weight: 700, italic: true },
        ],
        [
          { family: 'Inter', weight: 700, italic: false },
          { family: 'Inter', weight: 400, italic: true },
          { family: 'Inter', weight: 400, italic: false },
        ],
        [
          { family: 'Inter', weight: 400, italic: true },
          { family: 'Inter', weight: 700, italic: false },
          { family: 'Inter', weight: 700, italic: true },
        ],
      ];
      for (const [index, expected] of expectedProgressiveTuples.entries()) {
        await waitFor(() => {
          const projected = new Map(
            revisions[index]!.rootIds.flatMap((id) => {
              const node = localScene.getNode(id);
              return node === undefined ? [] : [[id, node] as const];
            }),
          );
          return (
            JSON.stringify(
              scanDocFonts({ getAllNodes: () => projected } as never),
            ) === JSON.stringify(expected)
          );
        });
        revisionContinues[index]!.release();
      }
      await waitFor(() => run.getState().kind === 'ready');
      // The resident registry remains mutable; Keep must consume the run's verified ownership
      // copy rather than a late alias to either physical Inter face.
      new Uint8Array(residentUpright)[0] ^= 0xff;
      new Uint8Array(residentItalic)[0] ^= 0xff;
      expect(page.sceneGraph.getNode('draft:footer')).toBeUndefined();
      expect(localScene.getNode('draft:header')).toBeDefined();
      expect(localScene.getNode('draft:body')).toBeDefined();
      expect(localScene.getNode('draft:footer')).toBeDefined();
      expect(findByDigest.mock.calls.map(([digest]) => digest)).toEqual([
        BUNDLED_INTER_UPRIGHT_DIGEST,
        BUNDLED_INTER_ITALIC_DIGEST,
      ]);
      expect(preparationMetrics).toEqual(
        Array.from({ length: 3 }, () => ({
          residencyLoads: 1,
          resolutions: 2,
          hashes: 2,
          ownershipCopies: 2,
          uniqueDigests: 2,
        })),
      );
      expect(materializations).toHaveLength(3);
      expect(
        materializations.map((materialize) => materialize.mock.calls.length),
      ).toEqual([1, 1, 1]);
      const projectedNodes = new Map(
        finalRevision.rootIds.map((id) => [id, localScene.getNode(id)!]),
      );
      expect(
        scanDocFonts({ getAllNodes: () => projectedNodes } as never),
      ).toEqual([
        { family: 'Inter', weight: 400, italic: true },
        { family: 'Inter', weight: 700, italic: false },
        { family: 'Inter', weight: 700, italic: true },
      ]);
      expect(prepared).not.toBeNull();
      const retained = prepared as unknown as PreparedCandidateResourcesV1;
      expect(
        retained
          .materialize(finalRevision.snapshot)
          .resources.manifest.fonts.map(({ axes }) => axes.wght),
      ).toEqual([400, 400, 700, 700]);

      run.finish();
      await waitFor(() => run.getState().kind === 'kept');
      expect(
        page.sceneGraph.getNode('draft:footer')?.components.transform.x,
      ).toBe(700);
      expect(doc.getFonts()).toHaveLength(4);
      const fallback = {
        ensureResident: vi.fn(async () => {}),
        findAll: vi.fn(() => []),
      };
      const preview = await collectPreviewResources(doc, page, fallback);
      expect(fallback.ensureResident).not.toHaveBeenCalled();
      expect(
        preview.fonts.map(({ family, weight, italic, bytes }) => ({
          family,
          weight,
          italic,
          digest: `sha256:${sha256Bytes(bytes)}`,
        })),
      ).toEqual([
        {
          family: 'Inter',
          weight: 400,
          italic: true,
          digest: BUNDLED_INTER_ITALIC_DIGEST,
        },
        {
          family: 'Inter',
          weight: 700,
          italic: false,
          digest: BUNDLED_INTER_UPRIGHT_DIGEST,
        },
        {
          family: 'Inter',
          weight: 700,
          italic: true,
          digest: BUNDLED_INTER_ITALIC_DIGEST,
        },
      ]);
      const persistedBodies = doc.ydoc.getMap<Uint8Array>('fontBodies');
      const persistedFonts = doc.ydoc.getMap<{
        bodyKey: string;
        bytes?: Uint8Array;
      }>('fonts');
      expect(persistedBodies.size).toBe(2);
      expect(
        new Set([...persistedFonts.values()].map(({ bodyKey }) => bodyKey)),
      ).toEqual(
        new Set([BUNDLED_INTER_UPRIGHT_DIGEST, BUNDLED_INTER_ITALIC_DIGEST]),
      );
      expect([...persistedFonts.values()]).toHaveLength(4);
      expect(
        [...persistedFonts.values()].every(({ bytes }) => bytes === undefined),
      ).toBe(true);
      expect(appliedPrepared).toBe(prepared);
      expect(dispose).toHaveBeenCalledOnce();
      expect(localScene.size().ghosts).toBe(0);
      run.dispose();
    } finally {
      await doc.destroy();
    }
  });
});
