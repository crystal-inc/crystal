import { describe, expect, it, vi } from 'vitest';
import { LocalScene } from '@repo/engine/scene';
import {
  prepareCandidateRevisionPayload,
  type CandidateResourceManifestV1,
} from '@repo/engine/serialization';
import {
  SpecializedWorkExecutorCapabilitySchema,
  type SpecializedWorkExecutorEvent,
  type SpecializedWorkExecutionRequest,
  type SpecializedWorkScopeOpenedEvent,
  type SpecializedWorkTerminalResult,
} from '@repo/api-contracts/specialized-work';
import { WorkspaceDoc } from '@repo/workspace';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { applyPreparedCanvasCandidate } from '@/features/canvas-work/applyCanvasCandidate';
import { createCandidateResourcePreparer } from '@/features/canvas-work/candidateResourcePreparer';
import type { CanvasCandidateProjection } from '@/features/canvas-work/canvasCandidateProjection';
import type {
  CanvasCandidateRevision,
  CanvasGenerationTransport,
} from '@/features/canvas-work/canvasGenerationContract';
import { createCanvasGenerationGateway } from '@/features/canvas-work/canvasGenerationGateway';
import {
  createCanvasGenerationRun,
  type CanvasGenerationDependencies,
} from '@/features/canvas-work/canvasGenerationRun';
import { createCanvasWorkExecutor } from '@/features/canvas-work/canvasWorkExecutor';
import { canvasWorkScopeOwnsTarget } from '@/features/canvas-work/canvasWorkTargetOwnership';
import { createLocalSceneCanvasProjection } from '@/features/canvas-work/localSceneCanvasProjection';
import {
  runSpecializedWorkClient,
  type SpecializedWorkClientTransport,
} from '@/features/canvas-work/specializedWorkClient';
import { createAgentRunProjector } from '@/features/ai-agent/agentRunProjection';
import {
  createConversationApplication,
  InMemoryConversationRepository,
} from '@/features/conversations';

const EMPTY_RESOURCES: CandidateResourceManifestV1 = {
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
};

const APPEARANCE = {
  opacity: 1,
  visible: true,
  locked: false,
  blendMode: 'normal' as const,
};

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

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

async function* specializedEvents(
  events: readonly SpecializedWorkExecutorEvent[],
) {
  yield* events;
}

function generatedRevision(): CanvasCandidateRevision {
  const operations = [
    {
      kind: 'insertNode' as const,
      node: {
        id: 'generated:root',
        type: 'frame' as const,
        name: 'Generated canvas',
        parentId: null,
        components: {
          transform: {
            x: 10,
            y: 20,
            width: 360,
            height: 240,
            rotation: 0,
          },
          appearance: { ...APPEARANCE },
        },
      },
    },
    {
      kind: 'insertNode' as const,
      node: {
        id: 'generated:card',
        type: 'rect' as const,
        name: 'Generated card',
        parentId: 'generated:root',
        components: {
          transform: {
            x: 24,
            y: 32,
            width: 180,
            height: 96,
            rotation: 0,
          },
          appearance: { ...APPEARANCE },
        },
      },
    },
  ];
  const prepared = prepareCandidateRevisionPayload({
    rootIds: ['generated:root'],
    operations,
    snapshot: { schemaVersion: 4, nodes: [], rootIds: [] },
    resources: EMPTY_RESOURCES,
  });
  return {
    kind: 'candidate-revision',
    runId: 'generation-run-1',
    seq: 2,
    itemId: 'generation-run-1:candidate-1:revision:1',
    provenance: 'model',
    candidateId: 'candidate-1',
    revision: 1,
    baseRevision: null,
    sourceHash: `sha256:${'5'.repeat(64)}`,
    revisionDigest: prepared.revisionDigest,
    plannedSectionCount: 1,
    sectionPreviews: [
      {
        sectionId: 'section-1',
        ordinal: 0,
        attemptId: 'attempt-section-1',
        fragmentHash: `sha256:${'6'.repeat(64)}`,
        rootNodeId: 'generated:root',
        sectionComplete: true,
      },
    ],
    ...prepared.payload,
    diagnostics: [],
  };
}

function generationTransport(
  revision: CanvasCandidateRevision,
): CanvasGenerationTransport {
  return {
    async generate() {
      return (async function* () {
        yield {
          kind: 'planned',
          runId: revision.runId,
          seq: 1,
          itemId: `${revision.runId}:plan`,
          provenance: 'host',
          sections: [{ id: 'section-1', intent: 'Build the canvas' }],
        };
        yield revision;
        yield {
          kind: 'candidate-ready',
          runId: revision.runId,
          seq: 3,
          itemId: `${revision.runId}:terminal`,
          provenance: 'host',
          candidateId: revision.candidateId,
          revision: revision.revision,
          revisionDigest: revision.revisionDigest,
        };
      })();
    },
  };
}

describe('descriptor-backed native canvas work vertical', () => {
  it.each(nativeCanvasReleaseContractFixtures)(
    '$provider dispatches a scoped canvas child that projects and applies before completion',
    async ({ rootNodeId, childNodeId, continuationReference }) => {
      if (process.env.NODE_ENV === 'production') {
        expect(import.meta.env.PROD).toBe(true);
        expect(import.meta.env.DEV).toBe(false);
      }

      const workspaceId = `canvas-work-vertical-${crypto.randomUUID()}`;
      const doc = await WorkspaceTesting.open({ workspaceId });
      try {
        const page = doc.getPages()[0]!;
        const localScene = new LocalScene(page.sceneGraph);
        const lifecycle: string[] = [];
        const revision = generatedRevision();
        const resourcePreparer = createCandidateResourcePreparer({
          ensureResident: async () => {},
          findByDigest: () => null,
          findCanonicalDigest: () => null,
          subscribeCanonicalRegistrations: () => () => {},
        });
        const realProjection = createLocalSceneCanvasProjection({
          getTarget: () => ({ doc, localScene, sourcePage: page }),
          subscribeTarget: () => () => {},
          resourcePreparer,
        });
        const showProjection = vi.fn<CanvasCandidateProjection['show']>(
          async (input) => {
            const projected = await realProjection.show(input);
            lifecycle.push('candidate projected');
            return projected;
          },
        );
        const clearProjection = vi.fn(() => realProjection.clear());
        const projection: CanvasCandidateProjection = {
          show: showProjection,
          clear: clearProjection,
        };
        const frontierTransport = generationTransport(revision);
        const generate = vi.fn(frontierTransport.generate);
        const applyCandidate = vi.fn<
          CanvasGenerationDependencies['applyCandidate']
        >(async (input) => {
          const roots = await applyPreparedCanvasCandidate(input);
          lifecycle.push('candidate applied');
          return roots;
        });
        const run = createCanvasGenerationRun({
          gateway: createCanvasGenerationGateway({ generate }),
          projection,
          getCommitTarget: () => ({ doc, page }),
          getPlacement: () => ({ x: 700, y: 0, width: 960 }),
          applyCandidate,
          select: vi.fn(),
          focus: vi.fn(),
        });

        const scope = {
          conversationId: 'conversation-integrated',
          workspaceId: doc.id,
          rootRunId: 'native-run-1',
          target: {
            kind: 'canvas' as const,
            canvasTargetId: page.id,
          },
        };
        expect(scope.workspaceId).toBe(doc.id);
        expect(scope.target.canvasTargetId).toBe(page.id);
        const executor = createCanvasWorkExecutor({
          run,
          ownsTarget: (candidate) =>
            canvasWorkScopeOwnsTarget({ doc, page }, candidate),
        });
        const revisionBeforeMismatch = doc.getRevision();
        await expect(
          executor.execute({
            invocationId: 'mismatched-canvas-invocation',
            kind: 'canvas-generation',
            prompt: 'Must not reach the wrong canvas',
            model: 'gpt-5.6-terra',
            scope: {
              ...scope,
              target: {
                kind: 'canvas',
                canvasTargetId: `${page.id}-other`,
              },
            },
          }),
        ).resolves.toEqual({
          kind: 'failed',
          invocationId: 'mismatched-canvas-invocation',
        });
        expect(generate).not.toHaveBeenCalled();
        expect(showProjection).not.toHaveBeenCalled();
        expect(clearProjection).not.toHaveBeenCalled();
        expect(applyCandidate).not.toHaveBeenCalled();
        expect(doc.getRevision()).toBe(revisionBeforeMismatch);
        expect([...page.sceneGraph.getAllNodes().keys()]).toEqual([]);
        expect(localScene.size().ghosts).toBe(0);
        const capability = SpecializedWorkExecutorCapabilitySchema.parse(
          'executor-capability-canvas-work-production',
        );
        const request: SpecializedWorkExecutionRequest = {
          invocationId: 'canvas-release-invocation',
          kind: 'canvas-generation',
          prompt: 'Build one canvas',
          model: 'gpt-5.6-terra',
          scope,
        };
        const settled = deferred<SpecializedWorkTerminalResult>();
        let scopeClosed = false;
        const specializedTransport: SpecializedWorkClientTransport = {
          observe: vi.fn(async (observedCapability) => {
            expect(observedCapability).toBe(capability);
            if (scopeClosed) {
              throw Object.assign(new Error('Scope revoked'), {
                code: 'CANVAS_WORK_ACCESS_DENIED',
              });
            }
            return specializedEvents([{ kind: 'execute', request }]);
          }),
          settle: vi.fn(async (settledCapability, terminal) => {
            expect(settledCapability).toBe(capability);
            lifecycle.push('completed terminal');
            scopeClosed = true;
            settled.resolve(terminal);
            return true;
          }),
        };
        const trackedExecutor = {
          execute: (
            execution: SpecializedWorkExecutionRequest,
            signal?: AbortSignal,
          ) => {
            lifecycle.push('execute');
            return executor.execute(execution, signal);
          },
          terminate: executor.terminate,
        };

        const conversationRepository = new InMemoryConversationRepository();
        const agentRun = createAgentRunProjector();
        let specializedClient: Promise<void> | null = null;
        const ids = ['turn-durable', 'message-user', 'message-assistant'];
        const conversationApplication = createConversationApplication(
          conversationRepository,
          {
            generateId: () => ids.shift() ?? 'unexpected-id',
            now: () => 100,
            runtime: {
              async completeTurn(input) {
                expect(input.workspaceId).toBe(doc.id);
                expect(input.canvasTargetId).toBe(page.id);
                const opened: SpecializedWorkScopeOpenedEvent = {
                  kind: 'specialized-work.scope-opened',
                  capability,
                  scope: {
                    conversationId: input.conversationId,
                    workspaceId: input.workspaceId,
                    rootRunId: scope.rootRunId,
                    target: {
                      kind: 'canvas',
                      canvasTargetId: input.canvasTargetId,
                    },
                  },
                };
                expect(opened.scope).toEqual(scope);
                const publish = input.onAgentRunEvent;
                publish?.({
                  kind: 'run.opened',
                  runId: scope.rootRunId,
                  rootNodeId,
                });
                publish?.({
                  kind: 'agent.discovered',
                  runId: scope.rootRunId,
                  node: {
                    id: rootNodeId,
                    parentId: null,
                    label: 'Root',
                    status: 'running',
                    capabilities: {
                      directInput: false,
                      targetedStop: false,
                    },
                  },
                });
                publish?.({
                  kind: 'agent.discovered',
                  runId: scope.rootRunId,
                  node: {
                    id: childNodeId,
                    parentId: rootNodeId,
                    label: 'Canvas child',
                    status: 'running',
                    capabilities: {
                      directInput: false,
                      targetedStop: true,
                    },
                  },
                });
                publish?.({
                  kind: 'transcript.upserted',
                  runId: scope.rootRunId,
                  nodeId: rootNodeId,
                  turnId: input.turnId,
                  phase: 'optimistic',
                  item: {
                    kind: 'delegation',
                    id: 'canvas-delegation',
                    childNodeIds: [childNodeId],
                    label: 'Canvas work',
                    status: 'in-progress',
                  },
                });
                publish?.({
                  kind: 'transcript.upserted',
                  runId: scope.rootRunId,
                  nodeId: childNodeId,
                  turnId: 'native-child-turn',
                  phase: 'optimistic',
                  item: {
                    kind: 'activity',
                    id: 'canvas-progress',
                    label: 'Working on the canvas',
                    status: 'in-progress',
                    rootProgress: true,
                  },
                });
                input.onSpecializedWorkScopeOpened?.(opened);
                const terminal = await settled.promise;
                expect(terminal).toMatchObject({
                  kind: 'applied',
                  invocationId: request.invocationId,
                  runId: 'generation-run-1',
                  rootIds: ['generated:root'],
                  report: {
                    completion: 'unverified',
                    missingRequirements: null,
                  },
                });
                publish?.({
                  kind: 'transcript.upserted',
                  runId: scope.rootRunId,
                  nodeId: rootNodeId,
                  turnId: input.turnId,
                  phase: 'final',
                  item: {
                    kind: 'delegation',
                    id: 'canvas-delegation',
                    childNodeIds: [childNodeId],
                    label: 'Canvas work',
                    status: 'completed',
                  },
                });
                publish?.({
                  kind: 'transcript.upserted',
                  runId: scope.rootRunId,
                  nodeId: childNodeId,
                  turnId: 'native-child-turn',
                  phase: 'final',
                  item: {
                    kind: 'activity',
                    id: 'canvas-progress',
                    label: 'Working on the canvas',
                    status: 'completed',
                    rootProgress: true,
                  },
                });
                publish?.({
                  kind: 'node.status.changed',
                  runId: scope.rootRunId,
                  nodeId: childNodeId,
                  status: 'completed',
                });
                publish?.({
                  kind: 'turn.terminal',
                  runId: scope.rootRunId,
                  nodeId: childNodeId,
                  turnId: 'native-child-turn',
                  outcome: 'completed',
                });
                publish?.({
                  kind: 'turn.terminal',
                  runId: scope.rootRunId,
                  nodeId: rootNodeId,
                  turnId: input.turnId,
                  outcome: 'completed',
                });
                publish?.({
                  kind: 'run.terminal',
                  runId: scope.rootRunId,
                  outcome: 'completed',
                });
                return {
                  kind: 'completed',
                  continuationReference,
                  parts: [
                    {
                      kind: 'text',
                      phase: 'final',
                      text: 'The design was applied; coverage of the full brief remains unverified.',
                    },
                  ],
                };
              },
            },
          },
        );

        const conversation = await conversationApplication.sendMessage(
          {
            conversationId: scope.conversationId,
            workspaceId: doc.id,
            canvasTargetId: scope.target.canvasTargetId,
            selectedModel: request.model,
            text: request.prompt,
          },
          {
            onAgentRunEvent: (event) => agentRun.apply(event),
            onSpecializedWorkScopeOpened: (scopeOpened) => {
              lifecycle.push('scope opened');
              expect(scopeOpened).toEqual({
                kind: 'specialized-work.scope-opened',
                capability,
                scope,
              });
              specializedClient = runSpecializedWorkClient(
                scopeOpened,
                trackedExecutor,
                new AbortController().signal,
                { transport: specializedTransport },
              );
            },
          },
        );
        await specializedClient;

        expect(lifecycle).toEqual([
          'scope opened',
          'execute',
          'candidate projected',
          'candidate applied',
          'completed terminal',
        ]);
        expect([...page.sceneGraph.getAllNodes().keys()].sort()).toEqual([
          'generated:card',
          'generated:root',
        ]);
        expect(
          page.sceneGraph.getNode('generated:root')?.components.transform.x,
        ).toBe(700);
        expect(localScene.size().ghosts).toBe(0);

        const projectionState = agentRun.getProjection();
        expect(projectionState?.nodes[childNodeId]).toMatchObject({
          parentId: rootNodeId,
          status: 'completed',
          transcript: [
            expect.objectContaining({
              kind: 'activity',
              id: 'canvas-progress',
              status: 'completed',
            }),
          ],
        });
        expect(projectionState?.nodes[rootNodeId]?.transcript).toEqual([
          expect.objectContaining({
            kind: 'delegation',
            id: 'canvas-delegation',
            childNodeIds: [childNodeId],
            status: 'completed',
          }),
        ]);
        expect(agentRun.isRecursivelyTerminal()).toBe(true);

        expect(conversation.turns.flatMap(({ entries }) => entries)).toEqual([
          expect.objectContaining({
            kind: 'user-message',
            text: request.prompt,
          }),
          expect.objectContaining({
            kind: 'assistant-message',
            parts: [
              {
                kind: 'text',
                phase: 'final',
                text: 'The design was applied; coverage of the full brief remains unverified.',
              },
            ],
          }),
        ]);

        const renderedTranscript = JSON.stringify({
          projection: projectionState,
          turns: conversation.turns,
        });
        const retiredUiTerms = [
          ['Live', 'Draft', 'Status'].join(''),
          ['Keep', 'draft'].join(' '),
          ['Cancel', 'draft'].join(' '),
        ];
        for (const term of retiredUiTerms) {
          expect(renderedTranscript).not.toContain(term);
        }

        const reopened = await WorkspaceDoc.createEphemeralFromSnapshot(
          doc.captureSnapshot(),
        );
        try {
          expect(
            [...reopened.getPages()[0]!.sceneGraph.getAllNodes().keys()].sort(),
          ).toEqual(['generated:card', 'generated:root']);
        } finally {
          await reopened.destroy();
        }
        await executor.dispose();
      } finally {
        await doc.destroy();
      }
    },
    20_000,
  );
});
