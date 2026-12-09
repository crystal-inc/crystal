import { describe, expect, it } from 'vitest';
import {
  boundCanvasWorkReport,
  CanvasWorkReportSchema,
  SpecializedWorkExecutionRequestSchema,
  SpecializedWorkExecutorEventSchema,
  SpecializedWorkInvocationRequestSchema,
  SpecializedWorkTerminalResultSchema,
  specializedWorkContract,
} from './contract';
import { CANVAS_WORK_MAX_RESULT_BYTES } from './transport.js';

describe('specialized work public request and terminal contract', () => {
  it('bounds multilingual reference bytes while preserving persistence and partial outcome evidence', () => {
    const report = CanvasWorkReportSchema.parse({
      completion: 'partial',
      stopReason: 'cancelled',
      requirementCoverage: 'unavailable',
      missingRequirements: null,
      visualVerification: 'unavailable',
      resultIds: Array.from(
        { length: 1000 },
        (_, index) => `${index}:${'界'.repeat(100)}`,
      ),
      diagnosticIds: ['CANCELLED'],
      humanReviewRequirementIds: [],
    });
    const terminal = {
      kind: 'committed',
      invocationId: 'invocation-1',
      runId: 'run-1',
      transactionId: 'application-23',
      committedRevision: '23',
      report,
    };
    expect(
      SpecializedWorkTerminalResultSchema.safeParse(terminal).success,
    ).toBe(false);
    const bounded = { ...terminal, report: boundCanvasWorkReport(report) };
    expect(SpecializedWorkTerminalResultSchema.parse(bounded)).toEqual(bounded);
    expect(bounded.report).toMatchObject({
      completion: 'partial',
      stopReason: 'cancelled',
      referencesTruncated: true,
    });
    expect(
      new TextEncoder().encode(JSON.stringify({ json: bounded })).byteLength,
    ).toBeLessThan(CANVAS_WORK_MAX_RESULT_BYTES);
    expect(boundCanvasWorkReport(bounded.report)).toEqual(bounded.report);
  });

  it('keeps generic ownership outside both scoped canvas invocation payloads', () => {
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
    expect(
      SpecializedWorkInvocationRequestSchema.parse({
        invocationId: 'invocation-2',
        kind: 'canvas-root-authoring',
        prompt: 'Design the current page directly',
      }),
    ).toEqual({
      invocationId: 'invocation-2',
      kind: 'canvas-root-authoring',
      prompt: 'Design the current page directly',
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

  it('requires truthful coverage evidence on explicit design outcomes', () => {
    const report = {
      completion: 'unverified',
      requirementCoverage: 'unavailable',
      missingRequirements: null,
      visualVerification: 'unavailable',
      resultIds: ['result-1'],
      diagnosticIds: [],
      humanReviewRequirementIds: [],
    };
    const preview = {
      kind: 'preview-ready',
      invocationId: 'invocation-1',
      runId: 'run-1',
      report,
    };
    expect(SpecializedWorkTerminalResultSchema.parse(preview)).toEqual(preview);
    expect(
      SpecializedWorkTerminalResultSchema.safeParse({
        ...preview,
        transactionId: 'not-applied',
      }).success,
    ).toBe(false);
    expect(
      SpecializedWorkTerminalResultSchema.safeParse({
        ...preview,
        report: { ...report, completion: 'complete' },
      }).success,
    ).toBe(false);
    expect(
      SpecializedWorkTerminalResultSchema.safeParse({
        ...preview,
        kind: 'partial-valid',
      }).success,
    ).toBe(false);
    const partial = {
      ...preview,
      kind: 'partial-valid',
      report: { ...report, completion: 'partial' },
    };
    expect(SpecializedWorkTerminalResultSchema.parse(partial)).toEqual(partial);
  });

  it.each(['run-1', null])(
    'preserves failure evidence for run %s without allowing a success claim',
    (runId) => {
      const terminal = {
        kind: 'failed',
        invocationId: 'invocation-1',
        failure: {
          runId,
          code: 'FAILED_NO_COMMIT',
          canonicalChange: 'none',
          report: {
            completion: 'unverified',
            requirementCoverage: 'unavailable',
            missingRequirements: null,
            visualVerification: 'unavailable',
            resultIds: ['candidate-set-1'],
            diagnosticIds: ['BUTTON_LABEL_REQUIRES_EXPLICIT_TEXT_CHILD'],
            humanReviewRequirementIds: [],
          },
        },
      };
      expect(SpecializedWorkTerminalResultSchema.parse(terminal)).toEqual(
        terminal,
      );
      expect(
        SpecializedWorkTerminalResultSchema.safeParse({
          ...terminal,
          failure: { ...terminal.failure, canonicalChange: 'committed' },
        }).success,
      ).toBe(false);
      expect(
        SpecializedWorkTerminalResultSchema.safeParse({
          ...terminal,
          failure: {
            ...terminal.failure,
            report: { ...terminal.failure.report, completion: 'complete' },
          },
        }).success,
      ).toBe(false);
    },
  );

  it('rejects retired client-side completion and candidate proof formats', () => {
    for (const retiredResult of [
      { kind: 'completed', invocationId: 'canvas-invocation-1' },
      {
        kind: 'applied',
        invocationId: 'canvas-invocation-1',
        runId: 'run-1',
        rootIds: ['root-1'],
        report: {
          completion: 'unverified',
          requirementCoverage: 'unavailable',
          missingRequirements: null,
          visualVerification: 'unavailable',
          resultIds: ['root-1'],
          diagnosticIds: [],
          humanReviewRequirementIds: [],
        },
      },
    ]) {
      expect(
        SpecializedWorkTerminalResultSchema.safeParse(retiredResult).success,
      ).toBe(false);
    }
    expect(
      SpecializedWorkTerminalResultSchema.safeParse({
        kind: 'candidate-ready',
        invocationId: 'canvas-invocation-1',
        candidate: {
          runId: 'run-1',
          candidateId: 'candidate-1',
          revision: 1,
          revisionDigest: 'digest-1',
        },
      }).success,
    ).toBe(false);
    expect(Object.keys(specializedWorkContract).sort()).toEqual([
      'beginRootAuthoring',
      'invoke',
      'nextRootAuthoringTurn',
      'observe',
      'rootAuthoringImage',
      'settle',
      'submitRootAuthoringDecision',
    ]);
  });
});
