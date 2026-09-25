import { describe, expect, it, vi } from 'vitest';
import {
  SpecializedWorkExecutorCapabilitySchema,
  type SpecializedWorkExecutorEvent,
  type SpecializedWorkExecutionRequest,
  type SpecializedWorkScopeOpenedEvent,
  type SpecializedWorkTerminalResult,
} from '@repo/api-contracts/specialized-work';
import { WorkspaceDoc } from '@repo/workspace';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { createDesignRunCanvasGeneration } from '@/features/design-agent/canvas-work/designRunCanvasGeneration';
import { designSource } from './_designSource';
import { createCanvasWorkExecutor } from '@/features/canvas-work/canvasWorkExecutor';
import { canvasWorkScopeOwnsTarget } from '@/features/canvas-work/canvasWorkTargetOwnership';
import {
  runSpecializedWorkClient,
  type SpecializedWorkClientTransport,
} from '@/features/canvas-work/specializedWorkClient';
import { createAgentRunProjector } from '@/features/ai-agent/agentRunProjection';
import {
  createConversationApplication,
  InMemoryConversationRepository,
} from '@/features/conversations';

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

describe('descriptor-backed native canvas work vertical', () => {
  it.each(nativeCanvasReleaseContractFixtures)(
    '$provider dispatches a scoped canvas child and forwards durable commit evidence',
    async ({ rootNodeId, childNodeId, continuationReference }) => {
      if (process.env.NODE_ENV === 'production') {
        expect(import.meta.env.PROD).toBe(true);
        expect(import.meta.env.DEV).toBe(false);
      }

      const workspaceId = `canvas-work-vertical-${crypto.randomUUID()}`;
      const doc = await WorkspaceTesting.open({ workspaceId });
      try {
        const page = doc.getPages()[0]!;
        const lifecycle: string[] = [];
        const { source, start } = designSource();
        const run = createDesignRunCanvasGeneration(source);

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
        expect(start).not.toHaveBeenCalled();
        expect(doc.getRevision()).toBe(revisionBeforeMismatch);
        expect([...page.sceneGraph.getAllNodes().keys()]).toEqual([]);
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
                  kind: 'committed',
                  invocationId: request.invocationId,
                  runId: 'run-1',
                  transactionId: 'transaction-1',
                  committedRevision: 'revision-8',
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
                      text: 'The design was committed; coverage of the full brief remains unverified.',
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
          'completed terminal',
        ]);
        expect(start).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({
            prompt: request.prompt,
            requestedModel: request.model,
            canvasInvocation: expect.objectContaining({
              conversationId: scope.conversationId,
            }),
          }),
        );
        // The client reports server persistence; it does not apply candidates locally.
        expect(doc.getRevision()).toBe(revisionBeforeMismatch);
        expect([...page.sceneGraph.getAllNodes().keys()]).toEqual([]);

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
                text: 'The design was committed; coverage of the full brief remains unverified.',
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
          ).toEqual([]);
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
