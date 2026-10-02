import { describe, expect, it } from 'vitest';
import {
  LocalAiAssignmentSchema,
  LocalAiDeviceFrameSchema,
  LocalAiPublicationSchema,
  LocalAiCommandSchema,
  LocalAiEnvelopeSchema,
  LocalAiEventSchema,
  LOCAL_AI_LIMITS,
} from './execution';

it('carries bounded text turns only', () => {
  const fence = { assignmentId: 'a1', connectionId: 'c1', generation: 1 };
  const base = { fence, principalId: 'u1', deviceId: 'd1', offeringId: 'device:codex-cli:gpt-5.6-sol' };
  const open = { kind: 'session.open', workspaceId: 'agent', continuity: { kind: 'ephemeral' }, interaction: 'bounded-turn' };
  expect(LocalAiAssignmentSchema.safeParse({ ...base, command: open }).success).toBe(true);
  for (const command of [
    { ...open, continuity: { kind: 'resume', reference: 'r1' } },
    { kind: 'session.delete', workspaceId: 'agent', continuationReference: 'r1' },
    { kind: 'inference.run', prompt: 'p', instruction: 'i', outputSchema: null, outputKind: 'json' },
  ]) expect(LocalAiAssignmentSchema.safeParse({ ...base, command }).success).toBe(false);
  expect(LocalAiDeviceFrameSchema.safeParse({ kind: 'media-chunk', chunk: {} }).success).toBe(false);
  expect(LocalAiPublicationSchema.safeParse({ fence, sequence: 1, event: { kind: 'json-result', document: {} } }).success).toBe(false);
});

const command = {
  kind: 'session.open',
  workspaceId: 'workspace-1',
  continuity: { kind: 'ephemeral' },
  interaction: 'bounded-turn',
};
describe('local AI execution boundary', () => {
  it('rejects arbitrary executable and credential fields', () => {
    expect(LocalAiCommandSchema.safeParse(command).success).toBe(true);
    for (const extra of [
      { executable: '/bin/sh' },
      { argv: ['-c', 'env'] },
      { accessToken: 'secret' },
      { workingDirectory: '/tmp' },
    ]) {
      expect(
        LocalAiCommandSchema.safeParse({ ...command, ...extra }).success,
      ).toBe(false);
    }
  });
  it('rejects unknown command and wrong protocol version', () => {
    expect(
      LocalAiCommandSchema.safeParse({ kind: 'shell', argv: ['env'] }).success,
    ).toBe(false);
    expect(
      LocalAiEnvelopeSchema.safeParse({
        version: 2,
        requestId: 'req',
        sequence: 0,
        payload: { kind: 'discover' },
      }).success,
    ).toBe(false);
  });
  it('rejects oversized UTF-8 envelope', () => {
    const frame = {
      version: 1,
      requestId: 'req',
      sequence: 0,
      payload: {
        kind: 'discovered',
        discovery: {
          models: [{
            id: 'device:codex-cli:gpt-5.6-sol',
            executionLocation: 'device',
            availability: 'available',
            displayName: '😀'.repeat(LOCAL_AI_LIMITS.envelopeBytes / 4),
          }],
          diagnostics: [],
        },
      },
    };
    expect(LocalAiEnvelopeSchema.safeParse(frame).success).toBe(false);
  });
  it('rejects conversation events and commands while retaining bounded turns', () => {
    expect(LocalAiEventSchema.safeParse({
      kind: 'semantic-event',
      event: { kind: 'run.opened', runId: 'run-1', rootNodeId: 'root-1' },
    }).success).toBe(false);
    expect(LocalAiCommandSchema.safeParse({ ...command, interaction: 'live-run' }).success).toBe(false);
    expect(LocalAiCommandSchema.safeParse({ kind: 'session.open-run' }).success).toBe(false);
    expect(LocalAiCommandSchema.safeParse({ kind: 'node.stop' }).success).toBe(false);
    expect(LocalAiCommandSchema.safeParse({ kind: 'node.send-message' }).success).toBe(false);
    expect(
      LocalAiEventSchema.safeParse({
        kind: 'bounded-event',
        event: {
          kind: 'message.delta',
          delta: 'hello',
          correlation: { threadId: 'secret' },
        },
      }).success,
    ).toBe(false);
  });
  it('bounds emitted turn deltas by bytes rather than JavaScript string length', () => {
    expect(LocalAiEventSchema.safeParse({
      kind: 'bounded-event', event: { kind: 'message.delta', delta: '😀'.repeat(16_384) },
    }).success).toBe(true);
    expect(LocalAiEventSchema.safeParse({
      kind: 'bounded-event', event: { kind: 'message.delta', delta: '😀'.repeat(16_385) },
    }).success).toBe(false);
  });
  it('keeps supported turn settings while excluding AbortSignal', () => {
    const turn = {
      requestId: 'r',
      messages: [{ role: 'tool', content: '', toolCallId: 't', name: 'test' }],
      params: { maxTokens: 42, temperature: 1.5, topP: 0.8, stop: ['END'] },
      tools: [
        { name: 'test', description: 'test', parameters: { type: 'object' } },
      ],
      executionProfile: { timeoutMs: 1000, reasoningEffort: 'max' },
      output: { kind: 'object', schema: { type: 'object' } },
    };
    expect(
      LocalAiCommandSchema.parse({
        kind: 'session.run-turn',
        sessionHandle: 's',
        turn,
      }),
    ).toEqual({ kind: 'session.run-turn', sessionHandle: 's', turn });
    expect(
      LocalAiCommandSchema.safeParse({
        kind: 'session.run-turn',
        sessionHandle: 's',
        turn: { ...turn, signal: {} },
      }).success,
    ).toBe(false);
  });
});

it('preserves the absence of a durable continuation before the first provider turn', () => {
  expect(
    LocalAiEventSchema.safeParse({
      kind: 'opened',
      sessionHandle: 's',
      continuationReference: null,
    }).success,
  ).toBe(true);
});

it('rejects canvas relay frames', () => {
  const frame = { version: 1, requestId: 'canvas', sequence: 0 } as const;
  expect(LocalAiEnvelopeSchema.safeParse({ ...frame, payload: { kind: 'canvas-request', request: {} } }).success).toBe(false);
  expect(
    LocalAiEnvelopeSchema.safeParse({
      ...frame,
      payload: { kind: 'canvas-response' },
    }).success,
  ).toBe(false);
});
