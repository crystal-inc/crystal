import { describe, expect, it } from 'vitest';
import {
  CanvasWorkExecutionRequestSchema,
  CanvasWorkExecutorEventSchema,
  CanvasWorkInvocationRequestSchema,
  CanvasWorkTerminalResultSchema,
} from './contract';

describe('canvas work public request and terminal contract', () => {
  it('accepts the one real V1 work kind without provider or ownership identities', () => {
    expect(
      CanvasWorkInvocationRequestSchema.parse({
        invocationId: 'invocation-1',
        kind: 'canvas-generation',
        prompt: 'Design a launch page',
      }),
    ).toEqual({
      invocationId: 'invocation-1',
      kind: 'canvas-generation',
      prompt: 'Design a launch page',
    });

    for (const claimedIdentity of [
      { conversationId: 'someone-else' },
      { workspaceId: 'someone-else' },
      { canvasTargetId: 'someone-else' },
      { providerThreadId: 'provider-thread' },
      { providerTaskId: 'provider-task' },
      { model: 'child-selected-model' },
    ]) {
      expect(
        CanvasWorkInvocationRequestSchema.safeParse({
          invocationId: 'invocation-1',
          kind: 'canvas-generation',
          prompt: 'Design a launch page',
          ...claimedIdentity,
        }).success,
      ).toBe(false);
    }

    expect(
      CanvasWorkExecutionRequestSchema.parse({
        invocationId: 'invocation-1',
        kind: 'canvas-generation',
        prompt: 'Design a launch page',
        model: 'server-bound-model',
        scope: {
          conversationId: 'conversation-1',
          workspaceId: 'workspace-1',
          canvasTargetId: 'page-1',
          rootRunId: 'run-1',
        },
      }),
    ).toEqual({
      invocationId: 'invocation-1',
      kind: 'canvas-generation',
      prompt: 'Design a launch page',
      model: 'server-bound-model',
      scope: {
        conversationId: 'conversation-1',
        workspaceId: 'workspace-1',
        canvasTargetId: 'page-1',
        rootRunId: 'run-1',
      },
    });
  });

  it('carries only dispatch and correlated forced-terminal executor controls', () => {
    expect(
      CanvasWorkExecutorEventSchema.parse({
        kind: 'terminate',
        invocationId: 'invocation-1',
        terminal: 'timed-out',
      }),
    ).toEqual({
      kind: 'terminate',
      invocationId: 'invocation-1',
      terminal: 'timed-out',
    });
    expect(
      CanvasWorkExecutorEventSchema.safeParse({
        kind: 'terminate',
        invocationId: 'invocation-1',
        terminal: 'candidate-ready',
      }).success,
    ).toBe(false);
  });

  it.each([
    {
      kind: 'candidate-ready',
      invocationId: 'invocation-1',
      candidate: {
        runId: 'run-1',
        candidateId: 'candidate-1',
        revision: 2,
        revisionDigest: 'digest-2',
      },
    },
    { kind: 'failed', invocationId: 'invocation-1' },
    { kind: 'cancelled', invocationId: 'invocation-1' },
    { kind: 'timed-out', invocationId: 'invocation-1' },
    { kind: 'disconnected', invocationId: 'invocation-1' },
    {
      kind: 'refused',
      invocationId: 'invocation-1',
      reason: 'active-conflict',
    },
  ])('accepts the explicit $kind result', (result) => {
    expect(CanvasWorkTerminalResultSchema.parse(result)).toEqual(result);
  });
});
