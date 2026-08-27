import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import {
  buildTextDocFragment,
  scanDocFonts,
  textFragmentToPmJson,
} from '@repo/engine/nodes';
import { LocalScene } from '@repo/engine/scene';
import { createTestNode } from '@repo/engine/testing';
import {
  BUNDLED_INTER_CANDIDATE_RESOURCE_MANIFEST,
  BUNDLED_INTER_ITALIC_DIGEST,
  BUNDLED_INTER_UPRIGHT_DIGEST,
  createCandidateResourceManifest,
  prepareCandidateRevisionPayload,
  type CandidateResourceDigestV1,
} from '@repo/engine/serialization';
import { DeltaSerializerV2 } from '@repo/renderer/render-core/delta/DeltaSerializerV2';
import { WorkspaceDoc, nodeForestToCandidateOperations } from '@repo/workspace';
import { WorkspaceTesting } from '@repo/workspace/testing';
import {
  applyPreparedDraftCandidate,
  createCandidateResourcePreparer,
  createDraftGateway,
  createLiveDraftRun,
  createLocalSceneDraftProjection,
  type CandidateResourcePreparerV1,
  type DraftTransportV1,
  type PreparedCandidateResourcesV1,
} from '@/features/live-draft';
import { createCanvasWorkHost } from '@/features/live-draft/canvasWorkHost';
import type { PreparedDraftCandidateV1 } from '@/features/live-draft/applyDraftCandidate';
import { collectPreviewResources } from '@/features/workspace-preview/generation/collectPreviewResources';
import { renderWorkspacePreviewJob } from '@/features/workspace-preview/generation/renderWorkspacePreviewJob';
import { sha256Bytes } from '@repo/shared';
import { createAgentRunProjector } from '@/features/ai-agent/agentRunProjection';
import {
  createConversationApplication,
  InMemoryConversationRepository,
} from '@/features/conversations';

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
const manifestForRevision = (
  revision: number,
  tuples: readonly (readonly [400 | 700, 'normal' | 'italic'])[],
) =>
  createCandidateResourceManifest({
    ...manifest,
    fonts: tuples.map(([weight, style], index) => ({
      id: `revision-${revision}-logical-${index}-${weight}-${style}`,
      family: 'Inter',
      weight,
      style,
      axes: { wght: weight },
      blobDigest:
        style === 'italic'
          ? BUNDLED_INTER_ITALIC_DIGEST
          : BUNDLED_INTER_UPRIGHT_DIGEST,
    })),
  });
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

interface TextJsonNode {
  readonly text?: string;
  readonly content?: readonly TextJsonNode[];
}

function textContent(node: TextJsonNode): string {
  return (
    node.text ?? node.content?.map((child) => textContent(child)).join('') ?? ''
  );
}

const nativeCanvasReleaseContractFixtures = [
  {
    provider: 'Claude Code',
    rootNodeId: 'claude-root',
    childNodeId: 'claude-canvas-child',
    continuationReference: 'claude-session',
  },
  {
    provider: 'Codex',
    rootNodeId: 'codex-root',
    childNodeId: 'codex-canvas-child',
    continuationReference: 'codex-thread',
  },
] as const;

describe('descriptor-backed live draft vertical', () => {
  it.each(nativeCanvasReleaseContractFixtures)(
    '$provider satisfies the native canvas release contract through a child-triggered bridge',
    async ({ rootNodeId, childNodeId, continuationReference }) => {
      if (process.env.NODE_ENV === 'production') {
        expect(import.meta.env.PROD).toBe(true);
        expect(import.meta.env.DEV).toBe(false);
      }

      const workspaceId = `descriptor-vertical-${crypto.randomUUID()}`;
      const doc = await WorkspaceTesting.open({ workspaceId });
      try {
        const page = doc.getPages()[0]!;
        const localScene = new LocalScene(page.sceneGraph);
        const residentUpright = upright.slice(0);
        const residentItalic = italic.slice(0);
        const storageRead = vi.fn();
        const networkRequest = vi.fn();
        const rawTauriInvoke = vi.fn();
        const ensureResident = vi.fn(async () => {
          if (residentUpright.byteLength > 0 && residentItalic.byteLength > 0) {
            return;
          }
          storageRead();
          networkRequest();
          rawTauriInvoke();
        });
        const findByDigest = vi.fn((digest: CandidateResourceDigestV1) => {
          if (digest === BUNDLED_INTER_UPRIGHT_DIGEST)
            return { digest, buffer: residentUpright };
          if (digest === BUNDLED_INTER_ITALIC_DIGEST)
            return { digest, buffer: residentItalic };
          return null;
        });
        const basePreparer = createCandidateResourcePreparer({
          ensureResident,
          findByDigest,
          findCanonicalDigest: (_family, _weight, italic) =>
            italic ? BUNDLED_INTER_ITALIC_DIGEST : BUNDLED_INTER_UPRIGHT_DIGEST,
          subscribeCanonicalRegistrations: () => () => {},
        });
        let prepared: PreparedCandidateResourcesV1 | null = null;
        let appliedPreparedCandidate: PreparedDraftCandidateV1 | null = null;
        const disposals: ReturnType<typeof vi.fn>[] = [];
        const materializations: ReturnType<typeof vi.fn>[] = [];
        const materializedManifestIds: string[][] = [];
        const materializedManifestAxes: number[][] = [];
        const preparationMetrics: ReturnType<
          PreparedCandidateResourcesV1['metrics']
        >[] = [];
        const resourcePreparer: CandidateResourcePreparerV1 = {
          async prepare(value, options) {
            const valuePrepared = await basePreparer.prepare(value, options);
            preparationMetrics.push(valuePrepared.metrics());
            const disposeSpy = vi.fn(() => valuePrepared.dispose());
            const materializeSpy = vi.fn((snapshot: unknown) => {
              const context = valuePrepared.materialize(snapshot);
              materializedManifestIds.push(
                context.resources.manifest.fonts.map(({ id }) => id),
              );
              materializedManifestAxes.push(
                context.resources.manifest.fonts.map(({ axes }) => axes.wght!),
              );
              return context;
            });
            disposals.push(disposeSpy);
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
            ...operationFor(
              'draft:body',
              'Body regular italic',
              120,
              400,
              true,
            ),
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
            ...operationFor(
              'draft:footer',
              'Footer bold italic',
              220,
              700,
              true,
            ),
          ],
        ];
        const revisionManifests = [
          manifestForRevision(1, [
            [400, 'normal'],
            [400, 'normal'],
            [700, 'italic'],
            [700, 'italic'],
          ]),
          manifestForRevision(2, [
            [400, 'normal'],
            [400, 'italic'],
            [400, 'italic'],
            [700, 'normal'],
          ]),
          manifestForRevision(3, [
            [400, 'normal'],
            [400, 'italic'],
            [700, 'normal'],
            [700, 'italic'],
          ]),
        ];
        const revisions = revisionOperations.map((operations, index) => {
          const preparedPayload = prepareCandidateRevisionPayload({
            rootIds: operations.flatMap((operation) =>
              operation.kind === 'insertNode' ? [operation.node.id] : [],
            ),
            operations,
            snapshot: { schemaVersion: 4 as const, nodes: [], rootIds: [] },
            resources: revisionManifests[index]!,
          });
          return {
            kind: 'candidate-revision' as const,
            runId: 'run-1',
            seq: index + 2,
            itemId: `run-1:candidate-1:revision:${index + 1}`,
            provenance: 'model' as const,
            candidateId: 'candidate-1',
            revision: index + 1,
            baseRevision: index === 0 ? null : index,
            sourceHash: `sha256:${String(index + 5).repeat(64)}`,
            revisionDigest: preparedPayload.revisionDigest,
            plannedSectionCount: 1,
            sectionPreviews: [
              {
                sectionId: 'section-1',
                ordinal: 0,
                attemptId: 'attempt-section-1',
                fragmentHash: `sha256:${String(index + 5).repeat(64)}`,
                rootNodeId: preparedPayload.payload.rootIds[0]!,
                sectionComplete: true,
              },
            ],
            ...preparedPayload.payload,
            diagnostics: [],
          };
        });
        expect(
          new Set(revisions.map(({ revisionDigest }) => revisionDigest)).size,
        ).toBe(3);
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
                runId: 'run-1',
                seq: 1,
                itemId: 'run-1:plan',
                provenance: 'host',
                sections: [{ id: 'section-1', intent: 'One complete section' }],
              };
              yield {
                kind: 'model-message',
                contentKind: 'assistant-text',
                runId: 'run-1',
                seq: 2,
                itemId: 'run-1:attempt-section-1',
                provenance: 'model',
                messageId: 'attempt-section-1',
                sectionId: 'section-1',
                attemptId: 'attempt-section-1',
                phase: 'delta',
                text: 'Building the canvas progressively.',
              };
              yield {
                kind: 'activity',
                runId: 'run-1',
                seq: 3,
                itemId: 'run-1:activity:validation',
                provenance: 'host',
                activityId: 'validation',
                phase: 'started',
                label: 'Validating the draft',
              };
              for (const [index, revision] of revisions.entries()) {
                yield { ...revision, seq: index + 4 };
                await revisionContinues[index]!.promise;
              }
              yield {
                kind: 'model-message',
                contentKind: 'assistant-text',
                runId: 'run-1',
                seq: 7,
                itemId: 'run-1:attempt-section-1',
                provenance: 'model',
                messageId: 'attempt-section-1',
                sectionId: 'section-1',
                attemptId: 'attempt-section-1',
                phase: 'complete',
                text: '',
              };
              yield {
                kind: 'activity',
                runId: 'run-1',
                seq: 8,
                itemId: 'run-1:activity:validation',
                provenance: 'host',
                activityId: 'validation',
                phase: 'completed',
                label: 'Validated the draft',
              };
              yield {
                kind: 'candidate-ready',
                runId: finalRevision.runId,
                seq: 9,
                itemId: 'run-1:terminal',
                provenance: 'host',
                candidateId: 'candidate-1',
                revision: finalRevision.revision,
                revisionDigest: finalRevision.revisionDigest,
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
            appliedPreparedCandidate = input.preparedCandidate;
            return applyPreparedDraftCandidate(input);
          },
          select: () => {},
          focus: () => {},
          focusBounds: () => {},
        });
        const bridgeRequest = {
          invocationId: 'canvas-release-invocation',
          kind: 'canvas-generation' as const,
          prompt: 'one section',
          model: 'gpt-5.6-terra',
          scope: {
            conversationId: 'conversation-integrated',
            workspaceId,
            rootRunId: 'native-run-1',
            target: {
              kind: 'canvas' as const,
              canvasTargetId: 'page-integrated',
            },
          },
        };
        const canvasWorkHost = createCanvasWorkHost({
          run,
          ownsTarget: (scope) =>
            scope.conversationId === bridgeRequest.scope.conversationId &&
            scope.workspaceId === bridgeRequest.scope.workspaceId &&
            scope.rootRunId === bridgeRequest.scope.rootRunId &&
            scope.target.canvasTargetId ===
              bridgeRequest.scope.target.canvasTargetId,
        });
        let bridgeTerminal:
          | ReturnType<typeof canvasWorkHost.invoke>
          | undefined;
        let duplicateBridgeTerminal:
          | ReturnType<typeof canvasWorkHost.invoke>
          | undefined;

        const prompt = 'one section';
        const model = 'gpt-5.6-terra';
        const conversationRepository = new InMemoryConversationRepository();
        const agentRun = createAgentRunProjector();
        let releaseConversation!: () => void;
        const conversationMayComplete = new Promise<void>((resolve) => {
          releaseConversation = resolve;
        });
        type PersistedConversation = Awaited<
          ReturnType<InMemoryConversationRepository['read']>
        >;
        let publishPersistedAtProviderStart!: (
          value: PersistedConversation,
        ) => void;
        const persistedAtProviderStart = new Promise<PersistedConversation>(
          (resolve) => {
            publishPersistedAtProviderStart = resolve;
          },
        );
        const ids = ['turn-durable', 'message-user', 'message-assistant'];
        const conversationApplication = createConversationApplication(
          conversationRepository,
          {
            generateId: () => ids.shift() ?? 'unexpected-id',
            now: () => 100,
            runtime: {
              async completeTurn(input) {
                publishPersistedAtProviderStart(
                  await conversationRepository.read('conversation-integrated'),
                );
                const publish = input.onAgentRunEvent;
                publish?.({
                  kind: 'run.opened',
                  runId: 'native-run-1',
                  rootNodeId,
                });
                publish?.({
                  kind: 'agent.discovered',
                  runId: 'native-run-1',
                  node: {
                    id: rootNodeId,
                    parentId: null,
                    label: 'Root',
                    status: 'running',
                    capabilities: { directInput: false, targetedStop: false },
                  },
                });
                publish?.({
                  kind: 'transcript.upserted',
                  runId: 'native-run-1',
                  nodeId: rootNodeId,
                  turnId: input.turnId,
                  phase: 'final',
                  item: {
                    kind: 'message',
                    id: 'native-prompt-echo',
                    role: 'user',
                    content: input.text,
                  },
                });
                publish?.({
                  kind: 'transcript.upserted',
                  runId: 'native-run-1',
                  nodeId: rootNodeId,
                  turnId: input.turnId,
                  phase: 'optimistic',
                  item: {
                    kind: 'message',
                    id: 'native-root-text',
                    role: 'assistant',
                    content: 'Delegating the canvas work.',
                  },
                });
                publish?.({
                  kind: 'agent.discovered',
                  runId: 'native-run-1',
                  node: {
                    id: childNodeId,
                    parentId: rootNodeId,
                    label: 'Canvas child',
                    status: 'running',
                    capabilities: { directInput: false, targetedStop: true },
                  },
                });
                bridgeTerminal = canvasWorkHost.invoke(bridgeRequest);
                duplicateBridgeTerminal = canvasWorkHost.invoke(bridgeRequest);
                expect(duplicateBridgeTerminal).toBe(bridgeTerminal);
                await conversationMayComplete;
                publish?.({
                  kind: 'node.status.changed',
                  runId: 'native-run-1',
                  nodeId: childNodeId,
                  status: 'completed',
                });
                publish?.({
                  kind: 'turn.terminal',
                  runId: 'native-run-1',
                  nodeId: childNodeId,
                  turnId: 'native-child-turn',
                  outcome: 'completed',
                });
                publish?.({
                  kind: 'turn.terminal',
                  runId: 'native-run-1',
                  nodeId: rootNodeId,
                  turnId: input.turnId,
                  outcome: 'completed',
                });
                publish?.({
                  kind: 'run.terminal',
                  runId: 'native-run-1',
                  outcome: 'completed',
                });
                return {
                  kind: 'completed',
                  continuationReference,
                  parts: [
                    {
                      kind: 'text',
                      phase: 'final',
                      text: 'The canvas work is ready.',
                    },
                  ],
                };
              },
            },
          },
        );

        const conversation = conversationApplication.sendMessage(
          {
            conversationId: 'conversation-integrated',
            workspaceId,
            canvasTargetId: 'page-integrated',
            selectedModel: model,
            text: prompt,
          },
          {
            onAccepted: () => expect(bridgeTerminal).toBeUndefined(),
            onAgentRunEvent: (event) => agentRun.apply(event),
          },
        );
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
        await expect(bridgeTerminal).resolves.toEqual({
          kind: 'candidate-ready',
          invocationId: bridgeRequest.invocationId,
          candidate: {
            runId: finalRevision.runId,
            candidateId: finalRevision.candidateId,
            revision: finalRevision.revision,
            revisionDigest: finalRevision.revisionDigest,
          },
        });
        await expect(duplicateBridgeTerminal).resolves.toEqual(
          await bridgeTerminal,
        );
        expect((await persistedAtProviderStart)?.turns).toEqual([
          expect.objectContaining({
            id: 'turn-durable',
            status: 'pending',
            entries: [
              expect.objectContaining({
                kind: 'user-message',
                id: 'message-user',
                text: prompt,
              }),
            ],
          }),
        ]);
        const nativeProjection = agentRun.getProjection();
        expect(nativeProjection?.nodes[childNodeId]).toMatchObject({
          parentId: rootNodeId,
          status: 'running',
        });
        expect(
          nativeProjection?.nodes[rootNodeId]?.transcriptTurnIdByItemId,
        ).toEqual({
          'native-prompt-echo': 'turn-durable',
          'native-root-text': 'turn-durable',
        });
        const readyState = run.getState();
        expect(readyState.kind).toBe('ready');
        if (readyState.kind !== 'ready') return;
        expect(readyState.timeline).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              itemId: 'run-1:attempt-section-1',
              kind: 'message',
              status: 'complete',
              text: 'Building the canvas progressively.',
            }),
            expect.objectContaining({
              itemId: 'run-1:activity:validation',
              kind: 'activity',
              status: 'complete',
              text: 'Validated the draft',
            }),
          ]),
        );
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
        expect(ensureResident).toHaveBeenCalledOnce();
        expect(storageRead).not.toHaveBeenCalled();
        expect(networkRequest).not.toHaveBeenCalled();
        expect(rawTauriInvoke).not.toHaveBeenCalled();
        expect(preparationMetrics).toEqual(
          Array.from({ length: 3 }, () => ({
            residencyLoads: 1,
            resolutions: 2,
            hashes: 2,
            ownershipCopies: 2,
            uniqueDigests: 2,
            disposals: 0,
            releasedBodies: 0,
            disposed: false,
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
        expect(materializedManifestIds.slice(0, 3)).toEqual(
          revisionManifests.map((revisionManifest) =>
            revisionManifest.fonts.map(({ id }) => id),
          ),
        );
        expect(materializedManifestAxes.slice(0, 3)).toEqual([
          [400, 400, 700, 700],
          [400, 400, 400, 700],
          [400, 400, 700, 700],
        ]);

        releaseConversation();
        const durableConversation = await conversation;
        expect(
          durableConversation.turns.flatMap(({ entries }) => entries),
        ).toEqual([
          expect.objectContaining({
            kind: 'user-message',
            id: 'message-user',
            text: prompt,
          }),
          expect.objectContaining({
            kind: 'assistant-message',
            id: 'message-assistant',
            parts: [
              {
                kind: 'text',
                phase: 'final',
                text: 'The canvas work is ready.',
              },
            ],
          }),
        ]);
        expect(
          durableConversation.turns
            .flatMap(({ entries }) => entries)
            .filter(
              (entry) => entry.kind === 'user-message' && entry.text === prompt,
            ),
        ).toHaveLength(1);
        expect(agentRun.isRecursivelyTerminal()).toBe(true);

        run.finish();
        await waitFor(() => run.getState().kind === 'kept');
        expect([...page.sceneGraph.getAllNodes().keys()].sort()).toEqual([
          'draft:body',
          'draft:footer',
          'draft:header',
        ]);
        expect(
          finalRevision.rootIds.map((id) => {
            const node = page.sceneGraph.getNode(id)!;
            return {
              id,
              name: node.name,
              text: textContent(
                textFragmentToPmJson(node.components.text!.doc),
              ),
            };
          }),
        ).toEqual([
          {
            id: 'draft:header',
            name: 'Header regular italic',
            text: 'Header regular italic',
          },
          {
            id: 'draft:body',
            name: 'Body bold',
            text: 'Body bold',
          },
          {
            id: 'draft:footer',
            name: 'Footer bold italic',
            text: 'Footer bold italic',
          },
        ]);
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
          [...persistedFonts.values()].every(
            ({ bytes }) => bytes === undefined,
          ),
        ).toBe(true);
        expect(appliedPreparedCandidate).not.toBeNull();
        expect(appliedPreparedCandidate!.resources).toBe(
          materializations.at(-1)!.mock.results[0]!.value,
        );
        expect(disposals).toHaveLength(3);
        expect(disposals.map((dispose) => dispose.mock.calls.length)).toEqual([
          1, 1, 1,
        ]);
        expect(localScene.size().ghosts).toBe(0);

        const reopened = await WorkspaceDoc.createEphemeralFromSnapshot(
          doc.captureSnapshot(),
        );
        try {
          const reopenedPage = reopened.getPages()[0]!;
          expect(
            [...reopenedPage.sceneGraph.getAllNodes().keys()].sort(),
          ).toEqual(['draft:body', 'draft:footer', 'draft:header']);
          expect(scanDocFonts(reopenedPage.sceneGraph)).toEqual([
            { family: 'Inter', weight: 400, italic: true },
            { family: 'Inter', weight: 700, italic: false },
            { family: 'Inter', weight: 700, italic: true },
          ]);
          expect(
            reopened.getFonts().map(({ family, weight, italic, bytes }) => ({
              family,
              weight,
              italic,
              digest: `sha256:${sha256Bytes(bytes)}`,
            })),
          ).toEqual([
            {
              family: 'Inter',
              weight: 400,
              italic: false,
              digest: BUNDLED_INTER_UPRIGHT_DIGEST,
            },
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
          await collectPreviewResources(reopened, reopenedPage, fallback);
          expect(fallback.ensureResident).not.toHaveBeenCalled();
        } finally {
          await reopened.destroy();
        }

        const registerFont = vi.fn();
        const applyDeltas = vi.fn((_delta: ArrayBuffer) => 0);
        const exportRegion = vi.fn(async () => ({
          ok: true as const,
          bytes: new Uint8Array([0xff, 0xd8, 0xff]),
        }));
        let serializerDisposeCalls = () => 0;
        const rendered = await renderWorkspacePreviewJob({
          input: {
            snapshot: doc.captureSnapshot(),
            width: 320,
            height: 180,
            fillRatio: 0.88,
            maxScale: 2,
            background: '#ffffff',
          },
          dependencies: {
            createEphemeralFromSnapshot:
              WorkspaceDoc.createEphemeralFromSnapshot,
            createLocalScene: (graph) => new LocalScene(graph),
            createSerializer: (graph, previewScene) => {
              const serializer = new DeltaSerializerV2(graph, previewScene);
              const dispose = vi.spyOn(serializer, 'dispose');
              serializerDisposeCalls = () => dispose.mock.calls.length;
              return serializer;
            },
            collectResources: (clone, clonePage) =>
              collectPreviewResources(clone, clonePage, fallback),
            resolveViewport: () => ({ x: 0, y: 0, scale: 1 }),
          },
          hostLease: {
            acquire: async () => ({
              host: {
                applyDeltas,
                isContextLost: () => false,
                registerAsset: vi.fn(),
                registerFont,
                rasterExport: {} as never,
                teardown: vi.fn(),
              },
              channel: { exportRegion, dispose: vi.fn() } as never,
            }),
            releaseWhenIdle: vi.fn(),
            destroy: vi.fn(),
          },
          signal: new AbortController().signal,
        });
        expect(rendered.bytes).toEqual(new Uint8Array([0xff, 0xd8, 0xff]));
        expect(applyDeltas).toHaveBeenCalledOnce();
        const serialized = applyDeltas.mock.calls[0]![0] as ArrayBuffer;
        expect(serialized).toBeInstanceOf(ArrayBuffer);
        expect(serialized.byteLength).toBeGreaterThan(0);
        expect(
          registerFont.mock.calls.map(([, , bytes, options]) => ({
            digest: `sha256:${sha256Bytes(bytes as Uint8Array)}`,
            ...(options as { weight: number; italic: boolean }),
          })),
        ).toEqual([
          { digest: BUNDLED_INTER_ITALIC_DIGEST, weight: 400, italic: true },
          { digest: BUNDLED_INTER_UPRIGHT_DIGEST, weight: 700, italic: false },
          { digest: BUNDLED_INTER_ITALIC_DIGEST, weight: 700, italic: true },
        ]);
        expect(exportRegion).toHaveBeenCalledOnce();
        expect(serializerDisposeCalls()).toBe(1);
        run.dispose();
      } finally {
        await doc.destroy();
      }
    },
  );
});
