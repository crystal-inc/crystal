import { describe, expect, it } from 'vitest';
import {
  SpecializedWorkExecutionRequestSchema,
  SpecializedWorkExecutorEventSchema,
  SpecializedWorkInvocationRequestSchema,
  SpecializedWorkSettlementStatusSchema,
  SpecializedWorkTerminalResultSchema,
} from './contract';

describe('specialized work public request and terminal contract', () => {
  it('keeps generic ownership outside the sole V1 canvas-generation payload', () => {
    expect(
      SpecializedWorkInvocationRequestSchema.parse({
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
        SpecializedWorkInvocationRequestSchema.safeParse({
          invocationId: 'invocation-1',
          kind: 'canvas-generation',
          prompt: 'Design a launch page',
          ...claimedIdentity,
        }).success,
      ).toBe(false);
    }

    expect(
      SpecializedWorkExecutionRequestSchema.parse({
        invocationId: 'invocation-1',
        kind: 'canvas-generation',
        prompt: 'Design a launch page',
        model: 'server-bound-model',
        scope: {
          conversationId: 'conversation-1',
          workspaceId: 'workspace-1',
          rootRunId: 'run-1',
          target: { kind: 'canvas', canvasTargetId: 'page-1' },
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
        rootRunId: 'run-1',
        target: { kind: 'canvas', canvasTargetId: 'page-1' },
      },
    });
  });

  it('carries only dispatch and correlated forced-terminal executor controls', () => {
    expect(
      SpecializedWorkExecutorEventSchema.parse({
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
      SpecializedWorkExecutorEventSchema.safeParse({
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
    expect(SpecializedWorkTerminalResultSchema.parse(result)).toEqual(result);
  });

  it('bounds every retained candidate proof field', () => {
    for (const field of ['runId', 'candidateId', 'revisionDigest'] as const) {
      expect(
        SpecializedWorkTerminalResultSchema.safeParse({
          kind: 'candidate-ready',
          invocationId: 'invocation-1',
          candidate: {
            runId: 'run-1',
            candidateId: 'candidate-1',
            revision: 1,
            revisionDigest: 'digest-1',
            [field]: 'x'.repeat(513),
          },
        }).success,
      ).toBe(false);
    }
  });

  it('exposes only explicit settlement truth states for reconciliation', () => {
    expect(SpecializedWorkSettlementStatusSchema.options).toEqual([
      'accepted',
      'rejected',
      'pending',
      'unknown',
    ]);
    expect(
      SpecializedWorkSettlementStatusSchema.safeParse('response-lost').success,
    ).toBe(false);
  });
});
